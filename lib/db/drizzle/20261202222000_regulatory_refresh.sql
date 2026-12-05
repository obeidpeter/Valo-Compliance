-- Each operator pin authorizes one immutable source document on one original catalogue target.
-- The application cannot add or renew a pin. A renewal appends another short window.
CREATE TABLE valo_catalogue_promotion.regulatory_refresh_authorizations (
  package_sha256 text NOT NULL CHECK (package_sha256 ~ '^[a-f0-9]{64}$'),
  original_edition uuid NOT NULL REFERENCES valo_catalogue_promotion.editions(id),
  instance_id uuid NOT NULL,
  storage_sha256 text NOT NULL CHECK (storage_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (
    expires_at>authorized_at AND expires_at<=authorized_at+interval '15 minutes'),
  PRIMARY KEY(package_sha256,authorized_at)
);
--> statement-breakpoint
CREATE TABLE valo_catalogue_promotion.regulatory_refresh_receipts (
  original_edition uuid PRIMARY KEY REFERENCES valo_catalogue_promotion.editions(id),
  edition uuid UNIQUE NOT NULL REFERENCES public.valo_manual_library(id) DEFERRABLE INITIALLY DEFERRED,
  check_id uuid UNIQUE NOT NULL REFERENCES public.valo_manual_regulatory_checks(id),
  package_sha256 text UNIQUE NOT NULL,
  authorized_at timestamptz NOT NULL,
  package_text text NOT NULL CHECK (valo_catalogue_promotion.sha(package_text)=package_sha256),
  canonical_row_sha256 text NOT NULL CHECK (canonical_row_sha256 ~ '^[a-f0-9]{64}$'),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(package_sha256,authorized_at) REFERENCES
    valo_catalogue_promotion.regulatory_refresh_authorizations(package_sha256,authorized_at)
);
--> statement-breakpoint
CREATE TRIGGER immutable_refresh_authorization BEFORE UPDATE OR DELETE ON valo_catalogue_promotion.regulatory_refresh_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.valo_immutable_regulatory_check();
CREATE TRIGGER immutable_refresh_receipt BEFORE UPDATE OR DELETE ON valo_catalogue_promotion.regulatory_refresh_receipts
  FOR EACH ROW EXECUTE FUNCTION public.valo_immutable_regulatory_check();
REVOKE ALL ON TABLE valo_catalogue_promotion.regulatory_refresh_authorizations, valo_catalogue_promotion.regulatory_refresh_receipts
  FROM PUBLIC, valo_service, valo_workspace_scope, valo_publisher_login, valo_drafter_login;
--> statement-breakpoint
-- Keep the initial corpus guard intact. The only additional case is the exact receipt inserted
-- by the restricted refresh transaction while its own authorization and target still match.
ALTER FUNCTION valo_catalogue_promotion.check_manual_row(public.valo_manual_library) RENAME TO check_initial_manual_row;
CREATE FUNCTION valo_catalogue_promotion.check_manual_row(row_to_import public.valo_manual_library)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF session_user='valo_publisher_login' AND row_to_import.kind='regulatory_article'
     AND row_to_import.version=2 AND row_to_import.state='published' AND EXISTS (
    SELECT FROM valo_catalogue_promotion.regulatory_refresh_receipts r
    JOIN valo_catalogue_promotion.regulatory_refresh_authorizations a USING(package_sha256,authorized_at)
    JOIN public.valo_runtime_identity t ON t.instance_id=a.instance_id AND t.storage_fingerprint=a.storage_sha256
    WHERE t.singleton AND t.environment='production-rehearsal' AND r.original_edition=a.original_edition
      AND r.edition=row_to_import.id AND r.check_id=row_to_import.regulatory_check_id
      AND clock_timestamp() BETWEEN a.authorized_at AND a.expires_at
      AND r.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(row_to_import)-'file_bytes')::text)
  ) THEN RETURN; END IF;
  PERFORM valo_catalogue_promotion.check_initial_manual_row(row_to_import);
END $$;
REVOKE ALL ON FUNCTION valo_catalogue_promotion.check_manual_row(public.valo_manual_library)
  FROM PUBLIC, valo_service, valo_workspace_scope, valo_publisher_login, valo_drafter_login;
--> statement-breakpoint
-- A first publication on this target may already have a signed change note in its source history.
-- Admit exactly that note through the publisher, leaving the existing local editor guard intact.
CREATE OR REPLACE FUNCTION public.valo_guard_manual_change() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
DECLARE entry public.valo_manual_library%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'A change note keeps what it said'; END IF;
  SELECT * INTO entry FROM public.valo_manual_library WHERE id=NEW.edition;
  IF session_user='valo_publisher_login' THEN
    IF entry.kind='regulatory_article' AND entry.version=2 AND entry.state='published' AND EXISTS (
      SELECT FROM valo_catalogue_promotion.regulatory_refresh_receipts r
        JOIN valo_catalogue_promotion.regulatory_refresh_authorizations a USING(package_sha256,authorized_at)
        JOIN public.valo_runtime_identity t ON t.instance_id=a.instance_id AND t.storage_fingerprint=a.storage_sha256
      WHERE t.singleton AND t.environment='production-rehearsal' AND clock_timestamp() BETWEEN a.authorized_at AND a.expires_at
        AND r.original_edition=a.original_edition AND r.edition=entry.id AND r.check_id=entry.regulatory_check_id
        AND r.package_text::jsonb->>'changeNote'=NEW.note AND NEW.recorded_by=entry.published_by
        AND (r.package_text::jsonb->>'changeRecordedAt')::timestamptz=NEW.recorded_at
    ) THEN RETURN NEW; END IF;
  END IF;
  IF entry.id IS NULL OR entry.state<>'draft' OR NOT EXISTS (
    SELECT FROM public.valo_manual_library m WHERE m.item_id=entry.item_id AND m.version<entry.version AND m.published_at IS NOT NULL)
  THEN RAISE EXCEPTION 'A change note is written for a draft that follows an earlier release'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE FUNCTION public.valo_promote_regulatory_refresh(package_text text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp SET timezone='UTC' AS $$
DECLARE
  package jsonb;
  hash text:=valo_catalogue_promotion.sha(package_text);
  authorized valo_catalogue_promotion.regulatory_refresh_authorizations%ROWTYPE;
  previous valo_catalogue_promotion.regulatory_refresh_receipts%ROWTYPE;
  target public.valo_runtime_identity%ROWTYPE;
  original public.valo_manual_library%ROWTYPE;
  revision public.valo_manual_library%ROWTYPE;
  proof public.valo_manual_regulatory_checks%ROWTYPE;
  original_proof valo_catalogue_promotion.editions%ROWTYPE;
  observation timestamptz;
  noted_at timestamptz;
  original_id uuid;
  canonical_sha text;
  editor_sha text;
  owner_sha text;
  busy boolean;
  price_book jsonb;
BEGIN
  IF session_user<>'valo_publisher_login' THEN
    RAISE EXCEPTION 'An authenticated catalogue publisher is required' USING ERRCODE='42501'; END IF;
  IF package_text IS NULL OR octet_length(package_text)>262144 THEN RAISE EXCEPTION 'Invalid refresh package size'; END IF;
  package:=package_text::jsonb;
  IF package->>'format' IS DISTINCT FROM 'valo-regulatory-refresh-v1'
     OR package->>'sourceProject' IS DISTINCT FROM 'dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e'
     OR coalesce(package->>'candidate','') NOT IN ('GUD-01','GUD-03','GUD-05','GUD-08')
  THEN RAISE EXCEPTION 'Unrecognized regulatory refresh source'; END IF;
  original_id:=(package->>'originalEdition')::uuid;
  PERFORM pg_advisory_xact_lock(hashtextextended('valo/catalogue-promotion',1));
  SELECT * INTO STRICT target FROM public.valo_runtime_identity WHERE singleton FOR SHARE;
  SELECT * INTO STRICT original FROM public.valo_manual_library WHERE id=original_id;
  SELECT e.* INTO original_proof FROM valo_catalogue_promotion.editions e
    JOIN valo_catalogue_promotion.receipts r USING(package_sha256,evidence_sha256,instance_id)
    JOIN valo_catalogue_promotion.authorizations a USING(package_sha256,evidence_sha256,instance_id)
    WHERE e.id=original_id AND e.instance_id=target.instance_id AND a.storage_sha256=target.storage_fingerprint
      AND target.environment='production-rehearsal'
      AND e.package_sha256='fd612c8f809156be2b0981c370cc400df2097efa0468b27cf8951694a7fbd789'
      AND e.evidence_sha256='388fe25a052aa9111e8db8b9dd43155ed247cddc46a0a7d573127c7fa000fd99'
      AND e.destination_state='draft' AND jsonb_array_length(e.hold_codes)>0
      AND e.source_signed_check->>'candidate_id'=package->>'candidate'
      AND e.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(original)-'file_bytes')::text)
      AND EXISTS (SELECT FROM jsonb_array_elements(r.held_regulatory) h
        WHERE h->>'sourceId'=package->>'candidate' AND h->>'edition'=original_id::text AND h->'codes'=e.hold_codes);
  IF NOT FOUND THEN RAISE EXCEPTION 'The package does not identify an unchanged held edition on the original rehearsal target'; END IF;
  IF original.kind<>'regulatory_article' OR original.state<>'draft' OR original.version<>1
    OR original.published_at IS NOT NULL OR original.regulatory_check_id IS NOT NULL THEN
    RAISE EXCEPTION 'The original private edition has changed'; END IF;

  SELECT * INTO previous FROM valo_catalogue_promotion.regulatory_refresh_receipts WHERE original_edition=original_id;
  IF FOUND THEN
    IF previous.package_sha256 IS DISTINCT FROM hash OR NOT EXISTS (
      SELECT FROM public.valo_manual_library m JOIN public.valo_manual_regulatory_checks c ON c.id=m.regulatory_check_id
        JOIN public.valo_manual_changes n ON n.edition=m.id
      WHERE m.id=previous.edition AND c.id=previous.check_id AND m.state='published'
        AND n.note=package->>'changeNote' AND n.recorded_by=m.published_by
        AND n.recorded_at=(package->>'changeRecordedAt')::timestamptz
        AND previous.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(m)-'file_bytes')::text)
        AND to_jsonb(c)=to_jsonb(jsonb_populate_record(NULL::public.valo_manual_regulatory_checks,package->'signedCheck'))
    ) THEN RAISE EXCEPTION 'The initial hold already has another release or failed readback'; END IF;
    RETURN 'already_promoted';
  END IF;
  SELECT * INTO authorized FROM valo_catalogue_promotion.regulatory_refresh_authorizations a
    WHERE a.original_edition=original_id AND a.package_sha256=hash AND a.instance_id=target.instance_id
      AND a.storage_sha256=target.storage_fingerprint AND clock_timestamp() BETWEEN a.authorized_at AND a.expires_at
    ORDER BY a.authorized_at DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'No current operator pin for these bytes and destination' USING ERRCODE='42501'; END IF;

  -- A rehearsal must have no customer commerce or worker activity. The promotion writes only
  -- source evidence, a regulatory edition and its receipt. Premium commerce triggers apply to templates.
  IF EXISTS (SELECT FROM public.valo_orders) OR EXISTS (SELECT FROM public.valo_entitlements)
    OR EXISTS (SELECT FROM public.valo_workspaces) THEN RAISE EXCEPTION 'Customer activity on the rehearsal target'; END IF;
  IF to_regclass('valo_jobs.job') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT FROM valo_jobs.job) OR EXISTS (SELECT FROM valo_jobs.schedule)' INTO busy;
    IF busy THEN RAISE EXCEPTION 'Rehearsal worker jobs or schedules exist'; END IF;
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]') INTO price_book FROM public.valo_prices p;
  PERFORM pg_advisory_xact_lock(hashtextextended(original.item_id::text,811));
  PERFORM pg_advisory_xact_lock(hashtextextended(package->>'candidate',812));
  editor_sha:=package->>'sourceEditorSha256'; owner_sha:=package->>'sourceOwnerSha256';
  observation:=(package->>'observedAt')::timestamptz;
  noted_at:=(package->>'changeRecordedAt')::timestamptz;
  revision:=jsonb_populate_record(NULL::public.valo_manual_library,package->'revision');
  proof:=jsonb_populate_record(NULL::public.valo_manual_regulatory_checks,package->'signedCheck');
  IF NOT EXISTS (SELECT FROM (VALUES
    ('GUD-01','84a491f9-3a63-4275-b0b1-be1aa62d994f'::uuid,'Check the name you trade under',
      '73fe0fe8068009658ddf57e7fd7e8d78fdf8dfac3795c64a5b3fb25af6095b4f'),
    ('GUD-03','0d3002a7-83c1-4fa3-9e9b-320b14755228'::uuid,'Keep the business-name certificate available at your premises',
      'bd885c172d55809a72a47732d7d5df604d4e3d5b1b41a3671acddc41ab8147d5'),
    ('GUD-05','4e7acaa7-e068-4580-9b24-dff6f71c2067'::uuid,'Prepare the annual return for a registered business name',
      'b38f837202be8f13bb174f1cf4c379d7cca1c6f0ecd6ed138a4eb20bdbac7bcb'),
    ('GUD-08','972cfd0a-3c41-43f8-be4c-9180254abc31'::uuid,'Retrieve the correct Tax ID before creating another record',
      '39efe90ca2cf89a11d726d0bfaa6605d54c44c3d1c04baa5a0615026da105415')
    ) AS registered(candidate,prior,title,body_sha)
    WHERE registered.candidate=package->>'candidate' AND registered.prior=original_id
      AND registered.title=revision.title AND registered.body_sha=valo_catalogue_promotion.sha(revision.body))
  THEN RAISE EXCEPTION 'This title and article text do not match the registered batch'; END IF;
  IF coalesce(editor_sha,'') !~ '^[0-9a-f]{64}$' OR owner_sha IS DISTINCT FROM original_proof.source_publisher_sha256
    OR coalesce(owner_sha,'') !~ '^[0-9a-f]{64}$' OR editor_sha=owner_sha
    OR (length(trim(package->>'changeNote')) BETWEEN 20 AND 1000) IS NOT TRUE
    OR (noted_at BETWEEN revision.created_at AND observation) IS NOT TRUE
    OR revision.id IS NULL OR revision.id=original_id OR revision.item_id IS DISTINCT FROM original.item_id
    OR revision.slug IS DISTINCT FROM original.slug OR revision.kind IS DISTINCT FROM original.kind
    OR revision.version IS DISTINCT FROM 2 OR revision.state IS DISTINCT FROM 'published'
    OR coalesce(length(trim(revision.applies_to)),0)=0 OR revision.closed_at IS NOT NULL
    OR (package->'revision') ?| ARRAY['created_by','published_by','closed_by','file_bytes']
    OR revision.file_format IS NOT NULL OR revision.created_at IS NULL OR revision.published_at IS NULL
    OR revision.created_at>revision.published_at OR observation IS NULL OR revision.published_at>observation
    OR observation>clock_timestamp() OR observation<clock_timestamp()-interval '24 hours'
    OR EXISTS (SELECT FROM public.valo_manual_library m WHERE m.id=revision.id OR (m.item_id=original.item_id AND m.id<>original_id))
  THEN RAISE EXCEPTION 'The refresh requires this exact native v2, scope, independent source owner and editor'; END IF;
  IF proof.id IS NULL OR revision.regulatory_check_id IS DISTINCT FROM proof.id
    OR proof.candidate_id IS DISTINCT FROM package->>'candidate' OR proof.title IS DISTINCT FROM revision.title
    OR proof.body_sha256 IS DISTINCT FROM valo_catalogue_promotion.sha(revision.body)
    OR coalesce(proof.words_sha256,'') !~ '^[0-9a-f]{64}$' OR coalesce(proof.evidence_sha256,'') !~ '^[0-9a-f]{64}$'
    OR cardinality(proof.holds) IS DISTINCT FROM 0 OR jsonb_typeof(proof.sources) IS DISTINCT FROM 'array'
    OR jsonb_array_length(proof.sources)=0 OR proof.checked_at IS NULL OR proof.checked_at>revision.published_at
    OR proof.checked_at<clock_timestamp()-interval '24 hours'
    -- The approved revisions use the same official instruments and portals as these four original dossiers.
    OR (SELECT array_agg(DISTINCT s->>'url' ORDER BY s->>'url') FROM jsonb_array_elements(proof.sources) s)
       IS DISTINCT FROM (SELECT array_agg(DISTINCT s->>'url' ORDER BY s->>'url')
                         FROM jsonb_array_elements(original_proof.source_signed_check->'sources') s)
    OR EXISTS (SELECT FROM jsonb_array_elements(proof.sources) ref
      WHERE coalesce(ref->>'url','') !~ '^https://[^/@[:space:]]+/' OR coalesce(ref->>'rawSha256','') !~ '^[0-9a-f]{64}$'
        OR coalesce(trim(ref->>'title'),'')='' OR coalesce(trim(ref->>'locator'),'')=''
        OR ((ref->>'retrievedAt')::timestamptz BETWEEN clock_timestamp()-interval '24 hours' AND observation) IS NOT TRUE
        OR ((ref->>'validThrough')::timestamptz>clock_timestamp()) IS NOT TRUE)
    OR EXISTS (SELECT FROM public.valo_manual_regulatory_checks c WHERE c.candidate_id=proof.candidate_id
      AND (c.checked_at,c.id)>=(proof.checked_at,proof.id))
  THEN RAISE EXCEPTION 'The exact signed edition needs a current, complete, clear official-source check'; END IF;
  revision.created_by:='source-development-sha256:'||editor_sha;
  revision.published_by:='source-development-sha256:'||owner_sha;
  canonical_sha:=valo_catalogue_promotion.sha((to_jsonb(revision)-'file_bytes')::text);
  INSERT INTO public.valo_manual_regulatory_checks SELECT (proof).*;
  INSERT INTO valo_catalogue_promotion.regulatory_refresh_receipts(original_edition,edition,check_id,package_sha256,
    authorized_at,package_text,canonical_row_sha256)
  VALUES(original_id,revision.id,proof.id,hash,authorized.authorized_at,package_text,canonical_sha);
  INSERT INTO public.valo_manual_library SELECT (revision).*;
  INSERT INTO public.valo_manual_changes(edition,note,recorded_by,recorded_at)
    VALUES(revision.id,package->>'changeNote',revision.published_by,noted_at);
  IF price_book IS DISTINCT FROM (SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.id),'[]') FROM public.valo_prices p)
     OR EXISTS (SELECT FROM public.valo_orders) OR EXISTS (SELECT FROM public.valo_entitlements)
  THEN RAISE EXCEPTION 'The regulatory refresh would alter commerce'; END IF;
  RETURN 'promoted';
END $$;
REVOKE ALL ON FUNCTION public.valo_promote_regulatory_refresh(text) FROM PUBLIC, valo_service, valo_workspace_scope, valo_drafter_login;
GRANT EXECUTE ON FUNCTION public.valo_promote_regulatory_refresh(text) TO valo_publisher_login;
