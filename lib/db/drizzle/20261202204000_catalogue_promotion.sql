-- Carry an already released corpus into the original production rehearsal database.
-- Source approvals, protected file bytes and their bindings are evidence, never new staff assignments.
CREATE SCHEMA valo_catalogue_promotion;
--> statement-breakpoint
CREATE TABLE valo_catalogue_promotion.authorizations (
  package_sha256 text NOT NULL CHECK (package_sha256 ~ '^[a-f0-9]{64}$'),
  inventory_sha256 text NOT NULL CHECK (inventory_sha256 ~ '^[a-f0-9]{64}$'),
  evidence_sha256 text NOT NULL CHECK (evidence_sha256 ~ '^[a-f0-9]{64}$'),
  instance_id uuid NOT NULL,
  storage_sha256 text NOT NULL CHECK (storage_sha256 ~ '^[a-f0-9]{64}$'),
  assets_verified_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > assets_verified_at),
  PRIMARY KEY (package_sha256,evidence_sha256,instance_id)
);
--> statement-breakpoint
CREATE TABLE valo_catalogue_promotion.editions (
  id uuid PRIMARY KEY,
  package_sha256 text NOT NULL,
  evidence_sha256 text NOT NULL,
  instance_id uuid NOT NULL,
  canonical_row_sha256 text NOT NULL CHECK (canonical_row_sha256 ~ '^[a-f0-9]{64}$'),
  file_sha256 text CHECK (file_sha256 ~ '^[a-f0-9]{64}$'),
  source_editor_sha256 text NOT NULL,
  source_publisher_sha256 text NOT NULL,
  latest_source_review timestamptz,
  lineage jsonb NOT NULL,
  destination_state text NOT NULL CHECK (destination_state IN ('draft','published')),
  source_signed_check jsonb,
  current_source_check jsonb,
  hold_codes jsonb NOT NULL CHECK (jsonb_typeof(hold_codes)='array' AND
    ((destination_state='draft')=(jsonb_array_length(hold_codes)>0))),
  FOREIGN KEY (package_sha256,evidence_sha256,instance_id)
    REFERENCES valo_catalogue_promotion.authorizations(package_sha256,evidence_sha256,instance_id)
);
--> statement-breakpoint
CREATE TABLE valo_catalogue_promotion.receipts (
  package_sha256 text PRIMARY KEY,
  evidence_sha256 text NOT NULL,
  instance_id uuid NOT NULL,
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  article_count integer NOT NULL,
  template_count integer NOT NULL,
  held_regulatory jsonb NOT NULL CHECK (jsonb_typeof(held_regulatory)='array'),
  FOREIGN KEY (package_sha256,evidence_sha256,instance_id)
    REFERENCES valo_catalogue_promotion.authorizations(package_sha256,evidence_sha256,instance_id)
);
--> statement-breakpoint
CREATE FUNCTION public.valo_catalogue_import_target()
RETURNS TABLE(instance_id uuid,environment text,storage_fingerprint text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
 SELECT t.instance_id,t.environment,t.storage_fingerprint FROM public.valo_runtime_identity t
 WHERE t.singleton AND session_user IN ('valo_drafter_login','valo_publisher_login')
$$;
REVOKE ALL ON FUNCTION public.valo_catalogue_import_target() FROM PUBLIC, valo_service;
GRANT EXECUTE ON FUNCTION public.valo_catalogue_import_target() TO valo_publisher_login, valo_drafter_login;
--> statement-breakpoint
CREATE FUNCTION valo_catalogue_promotion.sha(text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE SET search_path = pg_catalog, pg_temp
AS $$ SELECT encode(sha256(convert_to($1,'UTF8')),'hex') $$;
--> statement-breakpoint
-- An unresolved official-source freshness issue can only make an originally released regulatory
-- article private. Every other hold blocks the entire transaction, including either reviewed guide.
CREATE FUNCTION valo_catalogue_promotion.held_regulatory(inv jsonb,ev jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF jsonb_typeof(ev->'holds') IS DISTINCT FROM 'array' OR EXISTS (
    SELECT FROM jsonb_array_elements(ev->'holds') h(issue)
     WHERE NOT (coalesce(issue->>'code','') IN ('LATEST_REGULATORY_DATABASE_EVIDENCE_HELD_OR_CHANGED',
        'CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED','REGULATORY_CHECK_OVER_24H_OR_INVALID','REGULATORY_REFERENCE_EXPIRED'))
       OR NOT EXISTS (SELECT FROM jsonb_array_elements(ev->'manual') m(edition)
                    JOIN jsonb_array_elements(inv->'articles') a(article) ON article->>'slug'=edition->>'slug'
           WHERE edition->>'id'=issue->>'edition' AND edition->>'kind'='regulatory_article'
             AND article->>'kind'='regulatory_guidance' AND article->>'sourceId' ~ '^GUD-(0[1-9]|[12][0-9]|30)$')
  ) THEN RAISE EXCEPTION 'Only regulatory freshness holds may enter the catalogue as private drafts'; END IF;
  SELECT coalesce(jsonb_agg(entry ORDER BY entry->>'sourceId'),'[]'::jsonb) INTO result FROM (
    SELECT jsonb_build_object('edition',edition->>'id','sourceId',article->>'sourceId',
             'codes',jsonb_agg(DISTINCT issue->>'code' ORDER BY issue->>'code')) AS entry
      FROM jsonb_array_elements(ev->'holds') h(issue)
      JOIN jsonb_array_elements(ev->'manual') m(edition) ON edition->>'id'=issue->>'edition'
      JOIN jsonb_array_elements(inv->'articles') a(article) ON article->>'slug'=edition->>'slug'
     GROUP BY edition->>'id',article->>'sourceId') grouped;
  RETURN result;
END $$;
--> statement-breakpoint
-- There are no INSERT or UPDATE privileges on authorizations for either service login. The operator pins
-- the exact private source bytes after independently checking the reviewed files on this target.
CREATE FUNCTION valo_catalogue_promotion.check_envelope(release jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  target public.valo_runtime_identity%ROWTYPE;
  inv jsonb := (release->>'inventoryText')::jsonb;
  ev jsonb := (release->>'sourceEvidenceText')::jsonb;
  files jsonb := release->'files';
  member jsonb;
  bytes bytea;
  path text;
  expected text;
  read_at timestamptz := (ev->>'readAt')::timestamptz;
  private_drafts jsonb;
BEGIN
  SELECT * INTO STRICT target FROM public.valo_runtime_identity WHERE singleton FOR SHARE;
  -- Legacy price audit triggers resolve their relations in public. None of the app's logins, nor
  -- PUBLIC, may create there when the narrowly authorized publisher invokes them as the schema owner.
  IF EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
       WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE')
    OR EXISTS (SELECT FROM pg_roles r WHERE r.rolname IN ('valo_service_login','valo_workspace_login',
      'valo_workspace_scope','valo_service','valo_drafter_login','valo_publisher_login','valo_content_reviewer_dev')
      AND has_schema_privilege(r.oid,'public','CREATE'))
  THEN RAISE EXCEPTION 'The application schema is writable by an application login' USING ERRCODE='42501'; END IF;
  IF target.environment IS DISTINCT FROM 'production-rehearsal'
    OR target.instance_id IS DISTINCT FROM (release->>'expectedInstanceId')::uuid
    OR target.storage_fingerprint IS DISTINCT FROM release->>'expectedStorageSha256'
    OR release->'schemaVersion' IS DISTINCT FROM '1'::jsonb
    OR release->>'inventorySha256' IS DISTINCT FROM valo_catalogue_promotion.sha(release->>'inventoryText')
    OR release->>'sourceEvidenceSha256' IS DISTINCT FROM valo_catalogue_promotion.sha(release->>'sourceEvidenceText')
    OR NOT EXISTS (SELECT FROM valo_catalogue_promotion.authorizations a WHERE a.instance_id=target.instance_id
      AND a.storage_sha256=target.storage_fingerprint AND a.package_sha256=release->>'packageSha256'
      AND a.inventory_sha256=release->>'inventorySha256' AND a.evidence_sha256=release->>'sourceEvidenceSha256'
      AND a.assets_verified_at<=clock_timestamp() AND a.expires_at>clock_timestamp())
  THEN RAISE EXCEPTION 'The operator has not approved these exact bytes, assets and destination' USING ERRCODE='42501'; END IF;
  private_drafts:=valo_catalogue_promotion.held_regulatory(inv,ev);
  IF ev->>'format' IS DISTINCT FROM 'valo-production-source-evidence-v1'
    OR ev->>'sourceProject' IS DISTINCT FROM inv->>'sourceRuntimeProject'
    OR ev->>'projectionSha256' IS DISTINCT FROM inv->>'sourceProjectionSnapshotSha256'
    OR ev->'promotionReady' IS DISTINCT FROM to_jsonb(private_drafts='[]'::jsonb)
    OR release->'heldRegulatory' IS DISTINCT FROM private_drafts
    OR read_at IS NULL OR read_at > clock_timestamp() OR read_at < clock_timestamp() - interval '24 hours'
    OR jsonb_array_length(inv->'articles') IS DISTINCT FROM 82 OR jsonb_array_length(inv->'templates') IS DISTINCT FROM 40
    OR jsonb_array_length(ev->'manual') IS DISTINCT FROM 120 OR jsonb_array_length(ev->'reviewed') IS DISTINCT FROM 2
    OR jsonb_array_length(ev->'offers') IS DISTINCT FROM 40 OR jsonb_typeof(files) IS DISTINCT FROM 'object'
    OR (SELECT count(*) FROM jsonb_object_keys(files)) <> 123
    OR (SELECT count(DISTINCT entry->>'slug') FROM jsonb_array_elements((inv->'articles')||(inv->'templates')) e(entry))<>122
    OR (SELECT count(DISTINCT entry->>'id') FROM jsonb_array_elements((ev->'manual')||(ev->'reviewed')) e(entry))<>122
  THEN RAISE EXCEPTION 'The package is incomplete, changed or under a source hold'; END IF;
  FOR member IN SELECT * FROM jsonb_array_elements((inv->'articles')||(inv->'templates')) LOOP
    path := coalesce(member->>'textFile',member->>'file');
    expected := coalesce(member->>'bodySha256',member->>'sha256');
    bytes := decode(files->>path,'base64');
    IF bytes IS NULL OR expected IS NULL OR encode(sha256(bytes),'hex') IS DISTINCT FROM expected
       OR (member ? 'bytes' AND octet_length(bytes) IS DISTINCT FROM (member->>'bytes')::integer)
    THEN RAISE EXCEPTION 'An article or file does not match its inventory digest'; END IF;
  END LOOP;
  bytes := decode(files->>'commercial/licence-v1.txt','base64');
  IF bytes IS NULL OR encode(sha256(bytes),'hex') IS DISTINCT FROM inv#>>'{commercial,licenceSha256}'
  THEN RAISE EXCEPTION 'The licence does not match its inventory digest'; END IF;
  IF jsonb_typeof(ev->'artifacts') IS DISTINCT FROM 'array' OR jsonb_array_length(ev->'artifacts')=0
  THEN RAISE EXCEPTION 'Private review artifacts are incomplete'; END IF;
  FOR member IN SELECT * FROM jsonb_array_elements(ev->'artifacts') LOOP
    IF member->>'hash' IS NULL OR decode(member->>'bytesBase64','base64') IS NULL
       OR encode(sha256(decode(member->>'bytesBase64','base64')),'hex') IS DISTINCT FROM member->>'hash'
    THEN RAISE EXCEPTION 'Private review artifact does not match its digest'; END IF;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION valo_catalogue_promotion.check_reviewed(r jsonb, inv jsonb, ev jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  i jsonb;
  rights jsonb;
BEGIN
  SELECT entry INTO STRICT i FROM jsonb_array_elements(inv->'articles') a(entry) WHERE entry->>'sourceVersionId'=r->>'id';
  SELECT convert_from(decode(entry->>'bytesBase64','base64'),'UTF8')::jsonb INTO STRICT rights
    FROM jsonb_array_elements(ev->'artifacts') a(entry)
    WHERE entry->>'id'=r#>>'{attestations,rights,id}' AND entry->>'hash'=r#>>'{attestations,rights,hash}';
  IF r->>'template_id' NOT IN ('GUIDE-C01','GUIDE-C02') OR i->>'sourceId' IS DISTINCT FROM r->>'template_id'
    OR i->>'slug' IS DISTINCT FROM r->>'slug' OR i->>'version' IS DISTINCT FROM r->>'version'
    OR r->>'projected_body_sha256' IS DISTINCT FROM i->>'bodySha256' OR r->>'projected_title' IS DISTINCT FROM i->>'title'
    OR r->>'status' IS DISTINCT FROM 'published' OR r->>'version' IS DISTINCT FROM r->>'latest_release_version'
    OR (r->>'review_by')::timestamptz IS NULL OR (r->>'review_by')::timestamptz<=clock_timestamp()
    OR (rights->>'validUntil')::timestamptz IS NULL OR (rights->>'validUntil')::timestamptz<=clock_timestamp()
    OR r#>'{source_rights_applicability,verified}' IS DISTINCT FROM 'true'::jsonb
    OR r#>>'{source_rights_applicability,hash}' IS DISTINCT FROM r#>>'{attestations,rightsApplicabilityHash}'
    OR valo_catalogue_promotion.sha((r->'bundle')::text) IS DISTINCT FROM r->>'source_bundle_db_sha256'
    OR valo_catalogue_promotion.sha((r->'attestations')::text) IS DISTINCT FROM r->>'source_attestations_db_sha256'
    OR r#>>'{bundle,candidate,id}' IS DISTINCT FROM r->>'template_id'
    OR r#>>'{bundle,candidate,hash}' IS DISTINCT FROM r->>'candidate_hash'
    OR jsonb_array_length(r#>'{attestations,reviews}') IS DISTINCT FROM 2
  THEN RAISE EXCEPTION 'Reviewed edition or permission no longer matches'; END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.valo_stage_catalogue_candidates(release jsonb) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ev jsonb := (release->>'sourceEvidenceText')::jsonb;
  inv jsonb := (release->>'inventoryText')::jsonb;
  r jsonb;
  target_id uuid;
BEGIN
  IF session_user<>'valo_drafter_login' THEN RAISE EXCEPTION 'An authenticated drafter session is required' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('valo/catalogue-promotion', 1));
  PERFORM valo_catalogue_promotion.check_envelope(release);
  FOR r IN SELECT * FROM jsonb_array_elements(ev->'reviewed') LOOP
    PERFORM valo_catalogue_promotion.check_reviewed(r,inv,ev);
    target_id:=(r->>'id')::uuid;
    INSERT INTO public.valo_publication_policies(id,hash,policy,authority)
    VALUES (r->>'policy_id',r->>'policy_sha256',r->'policy',r->'authority') ON CONFLICT(id) DO NOTHING;
    IF NOT EXISTS (SELECT FROM public.valo_publication_policies p WHERE p.id=r->>'policy_id' AND p.hash=r->>'policy_sha256'
      AND p.policy=r->'policy' AND p.authority=r->'authority') THEN RAISE EXCEPTION 'Existing policy conflicts with approved source'; END IF;
    IF NOT EXISTS (SELECT FROM public.valo_content_versions v WHERE v.id=target_id) THEN
      INSERT INTO public.valo_content_versions(id,template_id,version,slug,policy_id,candidate_hash,bundle,attestations,
                                                review_by,created_at)
      VALUES(target_id,r->>'template_id',(r->>'version')::integer,r->>'slug',r->>'policy_id',r->>'candidate_hash',
             r->'bundle',r->'attestations',(r->>'review_by')::timestamptz,(r->>'created_at')::timestamptz);
    END IF;
    IF NOT EXISTS(SELECT FROM public.valo_content_versions v WHERE v.id=target_id AND v.status IN ('candidate','published')
      AND v.template_id=r->>'template_id' AND v.version=(r->>'version')::integer AND v.slug=r->>'slug'
      AND v.policy_id=r->>'policy_id' AND v.candidate_hash=r->>'candidate_hash'
      AND v.review_by=(r->>'review_by')::timestamptz AND v.created_at=(r->>'created_at')::timestamptz
      AND v.bundle=r->'bundle' AND v.attestations=r->'attestations') THEN RAISE EXCEPTION 'Conflicting candidate on destination'; END IF;
  END LOOP;
  RETURN 2;
END $$;
REVOKE ALL ON FUNCTION public.valo_stage_catalogue_candidates(jsonb) FROM PUBLIC, valo_service;
GRANT EXECUTE ON FUNCTION public.valo_stage_catalogue_candidates(jsonb) TO valo_drafter_login;
--> statement-breakpoint
-- This helper is callable only by the migration owner inside the pinned import routine. It accepts
-- a carried row only when the canonical columns, protected bytes and the real target all match.
CREATE FUNCTION valo_catalogue_promotion.check_manual_row(row_to_import public.valo_manual_library)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF session_user <> 'valo_publisher_login' OR NOT EXISTS (
    SELECT FROM valo_catalogue_promotion.editions e
    JOIN valo_catalogue_promotion.authorizations a
      USING (package_sha256,evidence_sha256,instance_id)
    JOIN public.valo_runtime_identity t ON t.instance_id=e.instance_id
    WHERE e.id=row_to_import.id AND e.destination_state=row_to_import.state AND t.singleton AND t.environment='production-rehearsal'
      AND t.storage_fingerprint=a.storage_sha256 AND a.expires_at>clock_timestamp()
      AND e.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(row_to_import)-'file_bytes')::text)
      AND e.file_sha256 IS NOT DISTINCT FROM encode(sha256(row_to_import.file_bytes),'hex')
  ) THEN RAISE EXCEPTION 'Carried release differs from its authorized source edition' USING ERRCODE='42501'; END IF;
END $$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION valo_guard_manual_revision() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE latest valo_manual_library%ROWTYPE;
DECLARE proof valo_manual_regulatory_checks%ROWTYPE;
DECLARE actor text;
BEGIN
  -- An imported historical release must match the independently validated canonical row and both
  -- source principals. Ordinary drafts and edits still pass the existing developmental role checks.
  IF TG_OP = 'INSERT' AND NEW.created_by LIKE 'source-development-sha256:%' AND session_user = 'valo_publisher_login' THEN
    PERFORM valo_catalogue_promotion.check_manual_row(NEW);
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Editorial history is immutable'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(NEW.item_id::text, 811));
  SELECT * INTO latest FROM valo_manual_library WHERE item_id = NEW.item_id ORDER BY version DESC LIMIT 1;
  IF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'draft' OR NEW.version <> COALESCE(latest.version, 0) + 1
       OR (latest.id IS NOT NULL AND latest.kind <> NEW.kind) THEN
      RAISE EXCEPTION 'Save a new draft of the same content type';
    END IF;
    actor := NEW.created_by;
  ELSE
    IF ROW(NEW.id, NEW.item_id, NEW.version, NEW.slug, NEW.kind, NEW.industry, NEW.title, NEW.body,
           NEW.digest, NEW.file_format, NEW.file_bytes, NEW.created_by, NEW.created_at, NEW.form_text,
           NEW.purpose, NEW.needs, NEW.limits, NEW.related_items, NEW.ai_drafted,
           NEW.applies_to, NEW.action_evidence, NEW.related_templates)
       IS DISTINCT FROM
       ROW(OLD.id, OLD.item_id, OLD.version, OLD.slug, OLD.kind, OLD.industry, OLD.title, OLD.body,
           OLD.digest, OLD.file_format, OLD.file_bytes, OLD.created_by, OLD.created_at, OLD.form_text,
           OLD.purpose, OLD.needs, OLD.limits, OLD.related_items, OLD.ai_drafted,
           OLD.applies_to, OLD.action_evidence, OLD.related_templates) THEN
      RAISE EXCEPTION 'Save corrections as a new revision';
    END IF;
    IF OLD.state = 'draft' AND NEW.state = 'published' AND latest.id = NEW.id THEN
      actor := NEW.published_by;
      IF NEW.kind IN ('template','premium_template')
         AND (NEW.purpose IS NULL OR NEW.limits IS NULL OR NEW.ai_drafted IS NULL) THEN
        RAISE EXCEPTION 'A template is released with what it is for, its limits and how it was written';
      END IF;
      IF NEW.kind = 'regulatory_article' AND NEW.applies_to IS NULL THEN
        RAISE EXCEPTION 'A regulatory guide is released with whom it applies to';
      END IF;
      IF NEW.kind = 'regulatory_article' THEN
        SELECT * INTO proof FROM valo_manual_regulatory_checks WHERE id = NEW.regulatory_check_id;
        IF NOT FOUND OR actor = NEW.created_by OR proof.title <> NEW.title
           OR proof.body_sha256 <> encode(sha256(convert_to(NEW.body, 'UTF8')), 'hex')
           OR cardinality(proof.holds) <> 0 OR jsonb_array_length(proof.sources) = 0
           OR EXISTS (SELECT FROM jsonb_array_elements(proof.sources) ref WHERE coalesce((ref->>'validThrough')::timestamptz,'-infinity') <= clock_timestamp())
           OR proof.checked_at > clock_timestamp() OR proof.checked_at < clock_timestamp() - interval '1 day' THEN
          RAISE EXCEPTION 'A current source check of this exact draft and a separate owner are required';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtextextended(proof.candidate_id, 812));
        IF EXISTS (SELECT FROM valo_manual_regulatory_checks c WHERE c.candidate_id = proof.candidate_id
                   AND (c.checked_at,c.id) > (proof.checked_at,proof.id)) THEN
          RAISE EXCEPTION 'Reopen the most recent regulatory source check';
        END IF;
        IF EXISTS (SELECT FROM valo_manual_library other
                   JOIN valo_manual_regulatory_checks c ON c.id = other.regulatory_check_id
                   WHERE c.candidate_id = proof.candidate_id AND other.state = 'published'
                   AND other.item_id <> NEW.item_id) THEN
          RAISE EXCEPTION 'Use the existing published article history';
        END IF;
      END IF;
    ELSIF OLD.state = 'published' AND NEW.state IN ('withdrawn','replaced') AND
          ROW(NEW.published_at, NEW.published_by, NEW.regulatory_check_id) IS NOT DISTINCT FROM
          ROW(OLD.published_at, OLD.published_by, OLD.regulatory_check_id) THEN
      actor := NEW.closed_by;
    ELSE
      RAISE EXCEPTION 'Invalid editorial transition';
    END IF;
    IF NEW.kind = 'regulatory_article' THEN
      IF NOT valo_manual_regulatory_owner(actor) THEN RAISE EXCEPTION 'The permanent development owner is required'; END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NOT EXISTS (SELECT FROM valo_staff_assignments WHERE identity_id = actor AND role = 'content'
                 AND active AND (expires_at IS NULL OR expires_at > clock_timestamp())) THEN
    RAISE EXCEPTION 'An active content editor is required';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION valo_catalogue_promotion.insert_manual(release jsonb,inv jsonb,ev jsonb,r jsonb)
-- The existing price-change trigger addresses its audit table by name. Resolve application relations
-- in public, after PostgreSQL built-ins and before the caller's temporary schema.
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i jsonb;
  price jsonb;
  archived jsonb := r->'signed_source_check';
  observed jsonb := r->'current_regulatory_check';
  latest jsonb := r->'latest_regulatory_check';
  words_same boolean;
  check_row public.valo_manual_regulatory_checks%ROWTYPE;
  canonical public.valo_manual_library%ROWTYPE;
  blob bytea;
  body_text text;
  expected_kind text;
  template boolean := (r->>'kind') IN ('template','premium_template');
  paid boolean := r->>'kind'='premium_template';
  imported_licence text;
  observation timestamptz;
  hold_codes jsonb;
BEGIN
  SELECT item INTO STRICT i FROM jsonb_array_elements((inv->'articles')||(inv->'templates')) a(item)
    WHERE item->>'slug'=r->>'slug';
  SELECT coalesce((SELECT entry->'codes' FROM jsonb_array_elements(release->'heldRegulatory') h(entry)
                    WHERE entry->>'edition'=r->>'id'),'[]'::jsonb) INTO hold_codes;
  expected_kind := CASE WHEN i ? 'access' THEN CASE i->>'access' WHEN 'free' THEN 'template' WHEN 'premium' THEN 'premium_template' END
                       -- The longer industry guides in this release were published as practical guides
                       -- with an industry assignment. Preserve their native kind and exact industry.
                       WHEN i->>'kind'='industry_guide' THEN 'practical_guide'
                       WHEN i->>'kind'='regulatory_guidance' THEN 'regulatory_article' ELSE i->>'kind' END;
  IF r->>'kind' IS DISTINCT FROM expected_kind OR r->>'title' IS DISTINCT FROM i->>'title'
    OR r->>'state' IS DISTINCT FROM 'published' OR r->>'closed_at' IS NOT NULL OR r->>'version' IS DISTINCT FROM r->>'latest_release_version'
    OR (i ? 'version' AND i->>'version' IS DISTINCT FROM r->>'version')
    OR (i ? 'sourceEditionDigest' AND i->>'sourceEditionDigest' IS DISTINCT FROM r->>'digest')
    OR (i ? 'industry' AND i->>'industry' IS DISTINCT FROM r->>'industry')
    OR r->'active_holds' IS DISTINCT FROM '0'::jsonb OR r->'attribution_recorded' IS DISTINCT FROM 'true'::jsonb
    OR coalesce(r->>'source_editor_sha256','') !~ '^[a-f0-9]{64}$' OR coalesce(r->>'source_publisher_sha256','') !~ '^[a-f0-9]{64}$'
    OR (r->>'published_at')::timestamptz IS NULL OR (r->>'published_at')::timestamptz > clock_timestamp()
    OR (r->>'created_at')::timestamptz IS NULL OR (r->>'created_at')::timestamptz > (r->>'published_at')::timestamptz
    OR NOT EXISTS (SELECT FROM jsonb_array_elements(r->'source_release_lineage') l(entry) WHERE entry->>'id'=r->>'id'
         AND entry->>'version'=r->>'version' AND entry->>'state'='published' AND entry->>'digest'=r->>'digest')
    OR EXISTS (SELECT FROM public.valo_manual_library m WHERE m.item_id=(r->>'item_id')::uuid OR m.slug=r->>'slug' OR m.id=(r->>'id')::uuid)
  THEN RAISE EXCEPTION 'Manual edition does not match its current release and source attribution' ; END IF;
  IF template THEN
    IF i->>'sourceEditionId' IS DISTINCT FROM r->>'id' OR r->>'file_sha256' IS DISTINCT FROM i->>'sha256'
      OR r->>'file_format' IS DISTINCT FROM i->>'format' THEN RAISE EXCEPTION 'Template bytes are bound to another edition'; END IF;
    blob:=decode(release->'files'->>(i->>'file'),'base64');
    body_text:=r->>'template_body';
    SELECT offer INTO STRICT price FROM jsonb_array_elements(ev->'offers') a(offer)
      WHERE offer->>'edition'=r->>'id' AND offer->>'slug'=r->>'slug';
    IF price->>'access' IS DISTINCT FROM i->>'access' OR price->>'title' IS DISTINCT FROM i->>'title'
      OR price->>'version' IS DISTINCT FROM i->>'version' OR price->>'sha256' IS DISTINCT FROM i->>'sha256'
      OR price->>'format' IS DISTINCT FROM i->>'format' OR price->>'bytes' IS DISTINCT FROM i->>'bytes'
      OR (NOT paid AND (price->>'price' IS NOT NULL OR coalesce((price->>'current_count')::integer,0) <> 0))
    THEN RAISE EXCEPTION 'Source offer does not match this edition'; END IF;
  ELSE
    body_text:=convert_from(decode(release->'files'->>(i->>'textFile'),'base64'),'UTF8');
    IF i->>'bodySha256' IS DISTINCT FROM r->>'body_sha256' OR r->>'file_sha256' IS NOT NULL
    THEN RAISE EXCEPTION 'Article bytes differ from original text'; END IF;
  END IF;
  IF body_text IS NULL OR valo_catalogue_promotion.sha(body_text) IS DISTINCT FROM r->>'body_sha256'
  THEN RAISE EXCEPTION 'Source preview or article text changed'; END IF;

  IF r->>'kind'='regulatory_article' THEN
    observation := (observed->>'checked_at')::timestamptz;
    words_same := coalesce(archived->>'words_sha256','') ~ '^[a-f0-9]{64}$' AND archived->>'words_sha256'=observed->>'words_sha256';
    IF r->'distinct_editor_and_publisher' IS DISTINCT FROM 'true'::jsonb OR r->>'source_editor_sha256'=r->>'source_publisher_sha256'
      OR archived->>'candidate_id' IS DISTINCT FROM i->>'sourceId' OR archived->>'title' IS DISTINCT FROM r->>'title'
      OR archived->>'body_sha256' IS DISTINCT FROM r->>'body_sha256' OR archived->>'evidence_sha256' IS DISTINCT FROM i->>'evidenceSha256'
      OR archived->'holds' IS DISTINCT FROM '[]'::jsonb
      OR jsonb_array_length(archived->'sources') IS DISTINCT FROM (i->>'sourceCount')::integer
      OR (archived->>'checked_at')::timestamptz IS NULL OR (archived->>'checked_at')::timestamptz > (r->>'published_at')::timestamptz
      OR (archived->>'checked_at')::timestamptz < (r->>'published_at')::timestamptz - interval '24 hours'
    THEN RAISE EXCEPTION 'Original regulatory sign-off is missing or unbound'; END IF;
    IF hold_codes='[]'::jsonb THEN
      IF observed->'holds' IS DISTINCT FROM '[]'::jsonb OR latest->'holds' IS DISTINCT FROM '[]'::jsonb
        OR jsonb_typeof(observed->'sources') IS DISTINCT FROM 'array' OR jsonb_array_length(observed->'sources')=0
        OR observation IS NULL OR observation > clock_timestamp() OR observation < clock_timestamp()-interval '24 hours'
        OR observed->>'body_sha256' IS DISTINCT FROM r->>'body_sha256' OR observed->>'candidate_id' IS DISTINCT FROM archived->>'candidate_id'
        OR observed->>'title' IS DISTINCT FROM r->>'title' OR latest->>'title' IS DISTINCT FROM r->>'title'
        OR latest->>'body_sha256' IS DISTINCT FROM r->>'body_sha256' OR latest->>'candidate_id' IS DISTINCT FROM archived->>'candidate_id'
        OR (observed->>'evidence_sha256' IS DISTINCT FROM archived->>'evidence_sha256' AND words_same IS NOT TRUE)
        OR (latest->>'evidence_sha256' IS DISTINCT FROM archived->>'evidence_sha256'
            AND (archived->>'words_sha256' IS NULL OR latest->>'words_sha256' IS DISTINCT FROM archived->>'words_sha256'))
        OR EXISTS(SELECT FROM jsonb_array_elements(observed->'sources') s(ref)
            WHERE (ref->>'validThrough')::timestamptz IS NULL OR (ref->>'validThrough')::timestamptz<=clock_timestamp())
      THEN RAISE EXCEPTION 'Regulatory release requires a current matching official-source check'; END IF;
      check_row:=jsonb_populate_record(NULL::public.valo_manual_regulatory_checks,archived||jsonb_build_object('id',r->>'regulatory_check_id'));
      INSERT INTO public.valo_manual_regulatory_checks SELECT (check_row).*;
      -- Public discovery asks for the most recent source observation. Keep the original signed check
      -- as the edition's foreign key, and record a later verified observation as a separate fact.
      IF observation>(archived->>'checked_at')::timestamptz THEN
        check_row:=jsonb_populate_record(NULL::public.valo_manual_regulatory_checks,
                                         observed||jsonb_build_object('id',gen_random_uuid()));
        INSERT INTO public.valo_manual_regulatory_checks SELECT (check_row).*;
      ELSIF observation IS DISTINCT FROM (archived->>'checked_at')::timestamptz
         OR observed->>'evidence_sha256' IS DISTINCT FROM archived->>'evidence_sha256' THEN
        RAISE EXCEPTION 'Latest observation cannot precede the original check or replace it at the same time';
      END IF;
    END IF;
  ELSIF greatest((r->>'latest_editor_review')::timestamptz,(r->>'published_at')::timestamptz)+interval '90 days'<=clock_timestamp()
     OR (r->>'latest_editor_review')::timestamptz>clock_timestamp() THEN
    RAISE EXCEPTION 'Manual edition is due for review';
  END IF;

  -- A source actor hash has no destination identity or staff role. Record both source actors under
  -- a namespace explicitly denoting historical attribution. Preserve the oldest/newest source dates.
  canonical:=jsonb_populate_record(NULL::public.valo_manual_library,r||jsonb_build_object(
      'body',body_text,'created_by','source-development-sha256:'||(r->>'source_editor_sha256'),
      'published_by','source-development-sha256:'||(r->>'source_publisher_sha256'),
      'closed_at',NULL,'closed_by',NULL,'file_bytes',NULL));
  canonical.file_bytes:=blob;
  IF hold_codes<>'[]'::jsonb THEN
    canonical.state:='draft'; canonical.regulatory_check_id:=NULL;
    canonical.published_by:=NULL; canonical.published_at:=NULL;
  END IF;
  INSERT INTO valo_catalogue_promotion.editions(id,package_sha256,evidence_sha256,instance_id,canonical_row_sha256,file_sha256,
                              source_editor_sha256,source_publisher_sha256,latest_source_review,lineage,destination_state,
                              source_signed_check,current_source_check,hold_codes)
  VALUES(canonical.id,release->>'packageSha256',release->>'sourceEvidenceSha256',(release->>'expectedInstanceId')::uuid,
         valo_catalogue_promotion.sha((to_jsonb(canonical)-'file_bytes')::text),encode(sha256(blob),'hex'),
         r->>'source_editor_sha256',r->>'source_publisher_sha256',(r->>'latest_editor_review')::timestamptz,r->'source_release_lineage',
         canonical.state,archived,observed,hold_codes);
  INSERT INTO public.valo_manual_library SELECT (canonical).*;

  IF paid THEN
    imported_licence:=convert_from(decode(release->'files'->>'commercial/licence-v1.txt','base64'),'UTF8');
    IF (price->>'current_count')::integer IS DISTINCT FROM 1 OR price->>'price' IS DISTINCT FROM i->>'sourcePriceId'
      OR price->>'amount' IS DISTINCT FROM i->>'amountKobo' OR price->>'currency' IS DISTINCT FROM i->>'currency'
      OR price->>'licence' IS DISTINCT FROM i->>'licenceVersion' OR price->>'licencehash' IS DISTINCT FROM i->>'licenceSha256'
      OR price->>'licence_text' IS DISTINCT FROM imported_licence OR price->>'approval' IS DISTINCT FROM i->>'sourceApprovalReference'
      OR price->>'tax' IS DISTINCT FROM inv#>>'{commercial,taxTreatment}' OR price->>'price_title' IS DISTINCT FROM r->>'title'
      OR (price->>'effective_from')::timestamptz IS NULL OR (price->>'effective_from')::timestamptz>clock_timestamp()
      OR (price->>'effective_to')::timestamptz<=clock_timestamp() OR price->>'carried_from' IS NOT NULL
      OR jsonb_typeof(price->'carries_to_later_editions') IS DISTINCT FROM 'boolean'
      OR (price->>'vat_basis_points')::integer IS NULL
    THEN RAISE EXCEPTION 'Premium terms differ from the exact approval'; END IF;
    INSERT INTO public.valo_prices(id,content_version_id,title,amount_kobo,currency,licence_version,licence_text,tax_treatment,
                                   approval_reference,effective_from,effective_to,carries_to_later_editions,vat_basis_points)
    VALUES((price->>'price')::uuid,canonical.id,canonical.title,(price->>'amount')::integer,price->>'currency',
           price->>'licence',imported_licence,price->>'tax',price->>'approval',(price->>'effective_from')::timestamptz,
           (price->>'effective_to')::timestamptz,(price->>'carries_to_later_editions')::boolean,(price->>'vat_basis_points')::integer);
  END IF;
END $$;
--> statement-breakpoint
CREATE FUNCTION valo_catalogue_promotion.verify_destination(release jsonb,inv jsonb,ev jsonb) RETURNS void
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  r jsonb;
  offer jsonb;
  proof valo_catalogue_promotion.editions%ROWTYPE;
  native public.valo_manual_library%ROWTYPE;
BEGIN
  FOR r IN SELECT * FROM jsonb_array_elements(ev->'manual') LOOP
    SELECT * INTO STRICT proof FROM valo_catalogue_promotion.editions e WHERE e.id=(r->>'id')::uuid;
    SELECT * INTO STRICT native FROM public.valo_manual_library m WHERE m.id=proof.id;
    IF proof.package_sha256 IS DISTINCT FROM release->>'packageSha256' OR proof.evidence_sha256 IS DISTINCT FROM release->>'sourceEvidenceSha256'
       OR proof.canonical_row_sha256 IS DISTINCT FROM valo_catalogue_promotion.sha((to_jsonb(native)-'file_bytes')::text)
       OR proof.file_sha256 IS DISTINCT FROM encode(sha256(native.file_bytes),'hex')
    THEN RAISE EXCEPTION 'Imported release failed destination readback'; END IF;
    IF proof.hold_codes IS DISTINCT FROM coalesce((SELECT entry->'codes' FROM jsonb_array_elements(release->'heldRegulatory') h(entry)
         WHERE entry->>'edition'=r->>'id'),'[]'::jsonb)
      OR (proof.hold_codes<>'[]'::jsonb AND (native.kind<>'regulatory_article' OR native.state<>'draft'
          OR native.published_at IS NOT NULL OR native.published_by IS NOT NULL OR native.regulatory_check_id IS NOT NULL))
      OR (proof.hold_codes='[]'::jsonb AND native.state<>'published') THEN
      RAISE EXCEPTION 'The released and private edition inventory differs from its source holds';
    END IF;
    IF native.kind='regulatory_article' AND native.state='published' AND NOT EXISTS (
      SELECT FROM public.valo_manual_regulatory_checks signed JOIN LATERAL (
        SELECT c.* FROM public.valo_manual_regulatory_checks c WHERE c.candidate_id=signed.candidate_id
        ORDER BY c.checked_at DESC,c.id DESC LIMIT 1) current_check ON true
      WHERE signed.id=native.regulatory_check_id AND signed.body_sha256=valo_catalogue_promotion.sha(native.body)
        AND current_check.checked_at=(r#>>'{current_regulatory_check,checked_at}')::timestamptz
        AND current_check.evidence_sha256=r#>>'{current_regulatory_check,evidence_sha256}'
        AND current_check.checked_at BETWEEN clock_timestamp()-interval '30 days' AND clock_timestamp()
        AND cardinality(current_check.holds)=0
        AND (current_check.evidence_sha256=signed.evidence_sha256 OR current_check.words_sha256=signed.words_sha256)
        AND NOT EXISTS (SELECT FROM jsonb_array_elements(current_check.sources) ref
            WHERE coalesce((ref->>'validThrough')::timestamptz,'-infinity')<=clock_timestamp())
    ) THEN RAISE EXCEPTION 'A carried regulatory article fails the public source-currency query'; END IF;
  END LOOP;
  FOR offer IN SELECT * FROM jsonb_array_elements(ev->'offers') LOOP
    IF offer->>'access'='premium' THEN
      IF NOT EXISTS (SELECT FROM public.valo_prices p JOIN public.valo_commerce_versions v ON v.id=p.content_version_id
        WHERE v.manual_version_id=(offer->>'edition')::uuid AND p.id=(offer->>'price')::uuid AND p.amount_kobo=(offer->>'amount')::integer
          AND p.currency=offer->>'currency' AND p.licence_version=offer->>'licence' AND p.licence_text=offer->>'licence_text'
          AND p.tax_treatment=offer->>'tax' AND p.approval_reference=offer->>'approval' AND p.vat_basis_points=(offer->>'vat_basis_points')::integer
          AND p.carries_to_later_editions=(offer->>'carries_to_later_editions')::boolean AND p.carried_from IS NULL
          AND p.effective_from=(offer->>'effective_from')::timestamptz AND p.effective_to IS NOT DISTINCT FROM (offer->>'effective_to')::timestamptz)
         OR EXISTS (SELECT FROM public.valo_manual_purchased_file((offer->>'edition')::uuid))
      THEN RAISE EXCEPTION 'Premium price, licence or unentitled file access failed destination verification'; END IF;
    ELSIF EXISTS (SELECT FROM public.valo_prices p WHERE p.content_version_id=(offer->>'edition')::uuid) THEN
      RAISE EXCEPTION 'Free edition has a price on the destination';
    END IF;
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(ev->'reviewed') LOOP
    IF NOT EXISTS (SELECT FROM public.valo_content_versions v JOIN public.valo_publication_policies p ON p.id=v.policy_id
       WHERE v.id=(r->>'id')::uuid AND v.status='published' AND v.candidate_hash=r->>'candidate_hash'
         AND v.bundle=r->'bundle' AND v.attestations=r->'attestations' AND v.review_by=(r->>'review_by')::timestamptz
         AND v.published_at=(r->>'published_at')::timestamptz AND p.hash=r->>'policy_sha256' AND p.policy=r->'policy')
    THEN RAISE EXCEPTION 'Reviewed article failed destination verification'; END IF;
  END LOOP;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.valo_import_catalogue_release(release jsonb)
RETURNS TABLE(package_sha256 text,source_evidence_sha256 text,article_count integer,template_count integer,status text,
              released_article_count integer,held_article_count integer,released_template_count integer,held_regulatory jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  ev jsonb := (release->>'sourceEvidenceText')::jsonb;
  inv jsonb := (release->>'inventoryText')::jsonb;
  r jsonb;
  prev valo_catalogue_promotion.receipts%ROWTYPE;
  catalogue_carry jsonb;
  held jsonb;
  held_count integer;
BEGIN
  IF session_user <> 'valo_publisher_login' THEN RAISE EXCEPTION 'An authenticated publisher session is required' USING ERRCODE='42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('valo/catalogue-promotion',1));
  PERFORM valo_catalogue_promotion.check_envelope(release);
  held:=release->'heldRegulatory';
  held_count:=jsonb_array_length(held);
  SELECT coalesce(public.valo_commercial_setting('purchase_carries_to_later_editions'), 'true'::jsonb) INTO catalogue_carry;
  IF ev#>'{commercialSettings,purchase_carries_to_later_editions}' IS DISTINCT FROM catalogue_carry THEN
    RAISE EXCEPTION 'The destination checkout consent rule differs from the source';
  END IF;
  SELECT * INTO prev FROM valo_catalogue_promotion.receipts p WHERE p.package_sha256=release->>'packageSha256';
  IF FOUND THEN
    IF prev.instance_id IS DISTINCT FROM (release->>'expectedInstanceId')::uuid OR prev.evidence_sha256 IS DISTINCT FROM release->>'sourceEvidenceSha256'
      THEN RAISE EXCEPTION 'This package already has a different import receipt'; END IF;
    PERFORM valo_catalogue_promotion.verify_destination(release,inv,ev);
    IF prev.held_regulatory IS DISTINCT FROM held THEN RAISE EXCEPTION 'Stored hold decision differs'; END IF;
    RETURN QUERY SELECT prev.package_sha256,prev.evidence_sha256,prev.article_count,prev.template_count,
      'already_imported'::text,prev.article_count-held_count,held_count,prev.template_count,prev.held_regulatory;
    RETURN;
  END IF;
  IF EXISTS (SELECT FROM public.valo_manual_library)
     OR EXISTS (SELECT FROM public.valo_prices)
     OR EXISTS (SELECT FROM public.valo_content_versions v WHERE NOT EXISTS (
          SELECT FROM jsonb_array_elements(ev->'reviewed') e(item) WHERE (item->>'id')::uuid=v.id))
  THEN RAISE EXCEPTION 'First catalogue import needs an empty catalogue except for its staged candidates'; END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(ev->'reviewed') LOOP
    PERFORM valo_catalogue_promotion.check_reviewed(r,inv,ev);
    UPDATE public.valo_content_versions v SET status='published',published_at=(r->>'published_at')::timestamptz
     WHERE v.id=(r->>'id')::uuid AND v.status='candidate' AND v.template_id=r->>'template_id' AND v.version=(r->>'version')::integer
       AND v.slug=r->>'slug' AND v.policy_id=r->>'policy_id' AND v.candidate_hash=r->>'candidate_hash'
       AND v.bundle=r->'bundle' AND v.attestations=r->'attestations' AND v.review_by=(r->>'review_by')::timestamptz;
    IF NOT FOUND THEN RAISE EXCEPTION 'The drafter must stage the two matching reviewed candidates first'; END IF;
    INSERT INTO public.valo_publication_audit(id,version_id,action,actor,reason)
      VALUES(gen_random_uuid(),(r->>'id')::uuid,'publish',session_user,
             'Carried the source approval and exact evidence from catalogue package '||(release->>'packageSha256'));
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(ev->'manual') LOOP
    PERFORM valo_catalogue_promotion.insert_manual(release,inv,ev,r);
  END LOOP;
  PERFORM valo_catalogue_promotion.verify_destination(release,inv,ev);
  INSERT INTO valo_catalogue_promotion.receipts(package_sha256,evidence_sha256,instance_id,article_count,template_count,held_regulatory)
   VALUES(release->>'packageSha256',release->>'sourceEvidenceSha256',(release->>'expectedInstanceId')::uuid,82,40,held);
  RETURN QUERY SELECT release->>'packageSha256',release->>'sourceEvidenceSha256',82,40,'imported'::text,82-held_count,held_count,40,held;
END $$;
REVOKE ALL ON FUNCTION public.valo_import_catalogue_release(jsonb) FROM PUBLIC, valo_service;
GRANT EXECUTE ON FUNCTION public.valo_import_catalogue_release(jsonb) TO valo_publisher_login;
--> statement-breakpoint
-- If a source edition had an editorial review after release, preserve its due date. The source
-- review is a historical attestation, not a new editorial act in production.
CREATE OR REPLACE FUNCTION public.valo_manual_review_due(wanted uuid) RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT greatest(m.published_at, (SELECT max(r.reviewed_at) FROM public.valo_manual_reviews r WHERE r.edition=m.id),
                  (SELECT e.latest_source_review FROM valo_catalogue_promotion.editions e WHERE e.id=m.id)) + interval '90 days'
    FROM public.valo_manual_library m WHERE m.id=wanted
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION valo_catalogue_promotion.sha(text),
  valo_catalogue_promotion.held_regulatory(jsonb,jsonb),
  valo_catalogue_promotion.check_envelope(jsonb),
  valo_catalogue_promotion.check_reviewed(jsonb,jsonb,jsonb),
  valo_catalogue_promotion.check_manual_row(public.valo_manual_library),
  valo_catalogue_promotion.insert_manual(jsonb,jsonb,jsonb,jsonb),
  valo_catalogue_promotion.verify_destination(jsonb,jsonb,jsonb) FROM PUBLIC, valo_service, valo_publisher_login, valo_drafter_login;
REVOKE ALL ON TABLE valo_catalogue_promotion.authorizations, valo_catalogue_promotion.editions,
  valo_catalogue_promotion.receipts FROM PUBLIC, valo_service, valo_publisher_login, valo_drafter_login;
