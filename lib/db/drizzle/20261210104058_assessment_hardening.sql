CREATE INDEX "valo_payment_reconciliations_pending_idx" ON "valo_payment_reconciliations" USING btree ("status","last_attempt_at");--> statement-breakpoint
-- Align premium form eligibility with valo_free_form_edition: an overdue or held manual edition,
-- or an overdue reviewed template, cannot start a new guided form document. Existing documents and
-- already-purchased file downloads remain unaffected.
CREATE OR REPLACE FUNCTION public.valo_premium_form_edition(wanted_title text)
RETURNS TABLE(edition uuid, version integer, form_text text, purchase uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT m.id, m.version, m.form_text, o.id
    FROM public.valo_manual_library m
    JOIN public.valo_manual_library b ON b.item_id = m.item_id AND b.kind = 'premium_template'
    JOIN public.valo_entitlements e ON e.content_version_id = b.id
     AND e.workspace_id = (SELECT public.valo_scope_workspace())
    JOIN public.valo_orders o ON o.id = e.order_id AND o.workspace_id = e.workspace_id
   WHERE m.kind = 'premium_template' AND m.state = 'published' AND m.form_text IS NOT NULL
     AND lower(m.title) = lower(wanted_title)
     AND public.valo_manual_review_due(m.id) > clock_timestamp()
     AND NOT public.valo_manual_edition_held(m.id)
     AND e.status = 'active' AND o.status = 'verified_success' AND length(o.provider_transaction_id) > 0
     AND public.valo_order_terms_hold(o.id, b.id)
     AND (m.id = b.id OR o.carries_to_later_editions IS NOT FALSE)
   ORDER BY m.published_at DESC, m.id, o.created_at, o.id
   LIMIT 1
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_workspace_holds_template(wanted_template text, wanted_title text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.valo_entitlements e
      JOIN public.valo_orders o ON o.id=e.order_id AND o.workspace_id=e.workspace_id
      JOIN public.valo_manual_library b ON b.id=e.content_version_id AND b.kind='premium_template'
      JOIN public.valo_manual_library m ON m.item_id=b.item_id AND m.kind='premium_template'
     WHERE e.workspace_id=(SELECT public.valo_scope_workspace())
       AND e.status='active' AND o.status='verified_success' AND length(o.provider_transaction_id)>0
       AND public.valo_order_terms_hold(o.id, e.content_version_id)
       AND m.state='published' AND lower(m.title)=lower(wanted_title)
       AND public.valo_manual_review_due(m.id) > clock_timestamp()
       AND NOT public.valo_manual_edition_held(m.id)
       AND (m.id=b.id OR o.carries_to_later_editions IS NOT FALSE)
  ) OR EXISTS (
    SELECT 1
      FROM public.valo_entitlements e
      JOIN public.valo_orders o ON o.id=e.order_id AND o.workspace_id=e.workspace_id
      JOIN public.valo_content_versions b ON b.id=e.content_version_id
     WHERE e.workspace_id=(SELECT public.valo_scope_workspace())
       AND e.status='active' AND o.status='verified_success' AND length(o.provider_transaction_id)>0
       AND public.valo_order_terms_hold(o.id, e.content_version_id)
       AND b.template_id=wanted_template
       AND EXISTS (SELECT 1 FROM public.valo_content_versions v
                   WHERE v.template_id=b.template_id AND v.status='published'
                     AND v.review_by > now()
                     AND (v.id=b.id OR o.carries_to_later_editions IS NOT FALSE)
                     AND NOT EXISTS (SELECT 1 FROM public.valo_content_versions later
                                     WHERE later.template_id=v.template_id AND later.version>v.version
                                       AND later.status IN ('published','withdrawn')))
  )
$$;--> statement-breakpoint
-- Companion governance carry for owner-signed checker rule releases and active sale policies on an
-- unlaunched production-rehearsal target, pinned by a 15-minute operator authorization and carried
-- exclusively by valo_publisher_login inside valo_catalogue_promotion.
CREATE TABLE valo_catalogue_promotion.governance_carry_authorizations (
  bundle_sha256 text NOT NULL CHECK (bundle_sha256 ~ '^[a-f0-9]{64}$'),
  instance_id uuid NOT NULL,
  storage_sha256 text NOT NULL CHECK (storage_sha256 ~ '^[a-f0-9]{64}$'),
  authorized_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL CHECK (
    expires_at > authorized_at AND expires_at <= authorized_at + interval '15 minutes'
  ),
  PRIMARY KEY (bundle_sha256, authorized_at)
);--> statement-breakpoint
CREATE TABLE valo_catalogue_promotion.governance_carry_receipts (
  bundle_sha256 text PRIMARY KEY,
  instance_id uuid NOT NULL,
  authorized_at timestamptz NOT NULL,
  rule_count integer NOT NULL CHECK (rule_count >= 0),
  sale_policy_count integer NOT NULL CHECK (sale_policy_count >= 0),
  imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (bundle_sha256, authorized_at)
    REFERENCES valo_catalogue_promotion.governance_carry_authorizations(bundle_sha256, authorized_at)
);--> statement-breakpoint
CREATE TRIGGER immutable_governance_carry_authorization
  BEFORE UPDATE OR DELETE ON valo_catalogue_promotion.governance_carry_authorizations
  FOR EACH ROW EXECUTE FUNCTION public.valo_immutable_regulatory_check();--> statement-breakpoint
CREATE TRIGGER immutable_governance_carry_receipt
  BEFORE UPDATE OR DELETE ON valo_catalogue_promotion.governance_carry_receipts
  FOR EACH ROW EXECUTE FUNCTION public.valo_immutable_regulatory_check();--> statement-breakpoint
REVOKE ALL ON TABLE valo_catalogue_promotion.governance_carry_authorizations,
  valo_catalogue_promotion.governance_carry_receipts
  FROM PUBLIC, valo_service, valo_workspace_scope, valo_publisher_login, valo_drafter_login;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_guard_owner_signed_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.rule->>'provenance' = 'owner_signoff' THEN
      RAISE EXCEPTION 'An owner-signed rule release is kept' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.rule->>'provenance' = 'owner_signoff' OR NEW.rule->>'provenance' = 'owner_signoff'
       OR OLD.publication_bundle->>'kind' = 'owner_signoff' OR NEW.publication_bundle->>'kind' = 'owner_signoff' THEN
      IF ROW(NEW.id, NEW.rule_id, NEW.version, NEW.rule, NEW.publication_bundle, NEW.manifest_hash, NEW.published_at)
         IS DISTINCT FROM
         ROW(OLD.id, OLD.rule_id, OLD.version, OLD.rule, OLD.publication_bundle, OLD.manifest_hash, OLD.published_at) THEN
        RAISE EXCEPTION 'An owner-signed rule release changes only its status' USING ERRCODE = '23514';
      END IF;
      IF NEW.status IS DISTINCT FROM OLD.status
         AND (OLD.status IS DISTINCT FROM 'published' OR NEW.status NOT IN ('superseded', 'withdrawn')) THEN
        RAISE EXCEPTION 'An owner-signed rule release leaves publication once and is never published again: sign a new version' USING ERRCODE = '23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.rule->>'provenance' IS DISTINCT FROM 'owner_signoff'
     AND NEW.publication_bundle->>'kind' IS DISTINCT FROM 'owner_signoff' THEN
    RETURN NEW;
  END IF;
  IF NEW.rule->>'provenance' IS DISTINCT FROM 'owner_signoff'
     OR NEW.publication_bundle->>'kind' IS DISTINCT FROM 'owner_signoff'
     OR NEW.rule->>'id' IS DISTINCT FROM NEW.rule_id
     OR NEW.rule->>'version' IS DISTINCT FROM NEW.version::text
     OR NEW.rule->>'manifestHash' IS DISTINCT FROM NEW.manifest_hash THEN
    RAISE EXCEPTION 'An owner-signed rule and its bundle must name each other' USING ERRCODE = '23514';
  END IF;
  IF NOT EXISTS (
    SELECT FROM public.valo_rule_owner_signoffs s
    WHERE s.rule_id = NEW.rule_id AND s.version = NEW.version AND s.manifest_hash = NEW.manifest_hash
      AND s.signed_at = now()
      AND s.source_checked_at <= now() AND s.source_checked_at > now() - interval '1 day'
      AND (NEW.publication_bundle->'candidate'->>'risk' = 'general'
           OR s.confirmed_checks @> '["controlling_text","amendments","effective_dates","exceptions","jurisdiction"]'::jsonb)
      AND (
        public.valo_manual_regulatory_owner(s.owner_identity_id)
        OR (
          session_user = 'valo_publisher_login'
          AND s.owner_identity_id ~ '^source-development-sha256:[a-f0-9]{64}$'
          AND EXISTS (
            SELECT FROM valo_catalogue_promotion.governance_carry_authorizations a
            JOIN public.valo_runtime_identity t
              ON t.instance_id = a.instance_id AND t.storage_fingerprint = a.storage_sha256
            WHERE t.singleton AND t.environment = 'production-rehearsal'
              AND clock_timestamp() BETWEEN a.authorized_at AND a.expires_at
          )
        )
      )
  ) THEN
    RAISE EXCEPTION 'The development owner''s sign-off of this exact rule version is required' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE FUNCTION valo_catalogue_promotion.import_governance_carry(release jsonb)
RETURNS TABLE(bundle_sha256 text, rule_count integer, sale_policy_count integer, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp SET timezone = 'UTC' AS $$
DECLARE
  target public.valo_runtime_identity%ROWTYPE;
  authorized valo_catalogue_promotion.governance_carry_authorizations%ROWTYPE;
  previous valo_catalogue_promotion.governance_carry_receipts%ROWTYPE;
  bundle_text text := release->>'bundleText';
  expected_sha text := release->>'bundleSha256';
  payload jsonb;
  observed_at timestamptz;
  r jsonb;
  s jsonb;
  p jsonb;
  rules_arr jsonb;
  policies_arr jsonb;
  owner_id text;
  words_sha text;
  n_rules integer;
  n_policies integer;
BEGIN
  IF session_user <> 'valo_publisher_login' THEN
    RAISE EXCEPTION 'An authenticated publisher session is required' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('valo/governance-carry', 1));
  IF EXISTS (SELECT FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
       WHERE n.nspname = 'public' AND a.grantee = 0 AND a.privilege_type = 'CREATE')
    OR EXISTS (SELECT FROM pg_roles rl WHERE rl.rolname IN ('valo_service_login','valo_workspace_login',
      'valo_workspace_scope','valo_service','valo_drafter_login','valo_publisher_login','valo_content_reviewer_dev')
      AND has_schema_privilege(rl.oid, 'public', 'CREATE'))
  THEN RAISE EXCEPTION 'The application schema is writable by an application login' USING ERRCODE = '42501'; END IF;
  SELECT * INTO STRICT target FROM public.valo_runtime_identity WHERE singleton FOR SHARE;
  IF target.environment IS DISTINCT FROM 'production-rehearsal'
     OR target.instance_id IS DISTINCT FROM (release->>'expectedInstanceId')::uuid
     OR target.storage_fingerprint IS DISTINCT FROM release->>'expectedStorageSha256'
     OR release->'schemaVersion' IS DISTINCT FROM '1'::jsonb
     OR bundle_text IS NULL OR octet_length(bundle_text) > 33554432
     OR expected_sha IS DISTINCT FROM valo_catalogue_promotion.sha(bundle_text)
  THEN RAISE EXCEPTION 'The governance carry target or digest does not match' USING ERRCODE = '42501'; END IF;
  payload := bundle_text::jsonb;
  observed_at := (payload->>'observedAt')::timestamptz;
  rules_arr := coalesce(payload->'ruleReleases', '[]'::jsonb);
  policies_arr := coalesce(payload->'salePolicies', '[]'::jsonb);
  IF payload->>'format' IS DISTINCT FROM 'valo-governance-carry-v1'
     OR payload->>'sourceProject' IS DISTINCT FROM 'dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e'
     OR observed_at IS NULL OR observed_at > clock_timestamp() OR observed_at < clock_timestamp() - interval '24 hours'
     OR jsonb_typeof(rules_arr) <> 'array' OR jsonb_typeof(policies_arr) <> 'array'
     OR (jsonb_array_length(rules_arr) + jsonb_array_length(policies_arr)) = 0
  THEN RAISE EXCEPTION 'The governance carry bundle is incomplete or stale'; END IF;
  n_rules := jsonb_array_length(rules_arr);
  n_policies := jsonb_array_length(policies_arr);
  SELECT * INTO previous FROM valo_catalogue_promotion.governance_carry_receipts gr WHERE gr.bundle_sha256 = expected_sha;
  IF FOUND THEN
    IF previous.instance_id IS DISTINCT FROM target.instance_id
       OR previous.rule_count IS DISTINCT FROM n_rules
       OR previous.sale_policy_count IS DISTINCT FROM n_policies THEN
      RAISE EXCEPTION 'This governance bundle already has a different import receipt';
    END IF;
    FOR r IN SELECT * FROM jsonb_array_elements(rules_arr) LOOP
      IF NOT EXISTS (
        SELECT FROM public.valo_rule_releases rr
        WHERE rr.id = (r->>'id')::uuid AND rr.rule_id = r->>'ruleId' AND rr.version = (r->>'version')::integer
          AND rr.status = 'published' AND rr.manifest_hash = r->>'manifestHash'
      ) THEN RAISE EXCEPTION 'Carried rule release failed destination verification'; END IF;
    END LOOP;
    FOR p IN SELECT * FROM jsonb_array_elements(policies_arr) LOOP
      IF NOT EXISTS (
        SELECT FROM public.valo_sale_policies sp
        WHERE sp.policy = p->>'policy' AND sp.version = p->>'version'
          AND sp.words_sha256 = p->>'wordsSha256' AND sp.approval_reference = p->>'approvalReference'
      ) THEN RAISE EXCEPTION 'Carried sale policy failed destination verification'; END IF;
    END LOOP;
    RETURN QUERY SELECT previous.bundle_sha256, previous.rule_count, previous.sale_policy_count, 'already_imported'::text;
    RETURN;
  END IF;
  SELECT * INTO authorized FROM valo_catalogue_promotion.governance_carry_authorizations a
   WHERE a.bundle_sha256 = expected_sha AND a.instance_id = target.instance_id
     AND a.storage_sha256 = target.storage_fingerprint
     AND clock_timestamp() BETWEEN a.authorized_at AND a.expires_at
   ORDER BY a.authorized_at DESC LIMIT 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No current operator pin for this governance carry bundle' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT FROM public.valo_orders) OR EXISTS (SELECT FROM public.valo_entitlements)
     OR EXISTS (SELECT FROM public.valo_workspaces) THEN
    RAISE EXCEPTION 'Customer activity on the rehearsal target';
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(rules_arr) LOOP
    IF r->>'status' IS DISTINCT FROM 'published' OR (r->>'version')::integer <= 0
       OR coalesce(r->>'manifestHash', '') !~ '^[a-f0-9]{64}$' THEN
      RAISE EXCEPTION 'Only published rule releases with valid manifests may be carried';
    END IF;
    IF EXISTS (
      SELECT FROM public.valo_rule_releases rr
      WHERE rr.rule_id = r->>'ruleId' AND rr.version = (r->>'version')::integer
    ) THEN
      IF NOT EXISTS (
        SELECT FROM public.valo_rule_releases rr
        WHERE rr.id = (r->>'id')::uuid AND rr.rule_id = r->>'ruleId' AND rr.version = (r->>'version')::integer
          AND rr.status = 'published' AND rr.manifest_hash = r->>'manifestHash'
          AND rr.rule = r->'rule' AND rr.publication_bundle = r->'publicationBundle'
      ) THEN RAISE EXCEPTION 'Conflicting rule release on destination'; END IF;
      CONTINUE;
    END IF;
    IF (r->'rule'->>'provenance') = 'owner_signoff' OR (r->'publicationBundle'->>'kind') = 'owner_signoff' THEN
      s := r->'signoff';
      IF s IS NULL OR coalesce(s->>'ownerIdentitySha256', '') !~ '^[a-f0-9]{64}$' THEN
        RAISE EXCEPTION 'Owner-signed rule carry requires a source owner sign-off';
      END IF;
      owner_id := 'source-development-sha256:' || (s->>'ownerIdentitySha256');
      INSERT INTO public.valo_rule_owner_signoffs (
        id, rule_id, version, manifest_hash, owner_identity_id, source_checked_at, confirmed_checks, signed_at
      ) VALUES (
        (s->>'id')::uuid, r->>'ruleId', (r->>'version')::integer, r->>'manifestHash',
        owner_id, (s->>'sourceCheckedAt')::timestamptz, s->'confirmedChecks', now()
      );
    END IF;
    INSERT INTO public.valo_rule_releases (
      id, rule_id, version, status, rule, publication_bundle, manifest_hash, published_at
    ) VALUES (
      (r->>'id')::uuid, r->>'ruleId', (r->>'version')::integer, 'published',
      r->'rule', r->'publicationBundle', r->>'manifestHash', (r->>'publishedAt')::timestamptz
    );
  END LOOP;
  FOR p IN SELECT * FROM jsonb_array_elements(policies_arr) LOOP
    words_sha := valo_catalogue_promotion.sha(p->>'words');
    IF p->>'policy' IS DISTINCT FROM 'refunds'
       OR p->>'wordsSha256' IS DISTINCT FROM words_sha
       OR (p->>'effectiveFrom')::timestamptz > clock_timestamp()
       OR ((p->>'effectiveTo') IS NOT NULL AND (p->>'effectiveTo')::timestamptz <= clock_timestamp()) THEN
      RAISE EXCEPTION 'Only currently active verified sale policies may be carried';
    END IF;
    IF EXISTS (
      SELECT FROM public.valo_sale_policies sp
      WHERE sp.policy = p->>'policy' AND sp.version = p->>'version'
    ) THEN
      IF NOT EXISTS (
        SELECT FROM public.valo_sale_policies sp
        WHERE sp.policy = p->>'policy' AND sp.version = p->>'version'
          AND sp.words_sha256 = words_sha AND sp.approval_reference = p->>'approvalReference'
      ) THEN RAISE EXCEPTION 'Conflicting sale policy on destination'; END IF;
      CONTINUE;
    END IF;
    INSERT INTO public.valo_sale_policies (
      id, policy, version, words, words_sha256, approval_reference, effective_from, effective_to
    ) VALUES (
      coalesce((p->>'id')::uuid, gen_random_uuid()), p->>'policy', p->>'version', p->>'words',
      words_sha, p->>'approvalReference', (p->>'effectiveFrom')::timestamptz, (p->>'effectiveTo')::timestamptz
    );
  END LOOP;
  INSERT INTO valo_catalogue_promotion.governance_carry_receipts (
    bundle_sha256, instance_id, authorized_at, rule_count, sale_policy_count
  ) VALUES (
    expected_sha, target.instance_id, authorized.authorized_at, n_rules, n_policies
  );
  RETURN QUERY SELECT expected_sha, n_rules, n_policies, 'imported'::text;
END $$;--> statement-breakpoint
GRANT USAGE ON SCHEMA valo_catalogue_promotion TO valo_publisher_login;--> statement-breakpoint
REVOKE ALL ON FUNCTION valo_catalogue_promotion.import_governance_carry(jsonb)
  FROM PUBLIC, valo_service, valo_workspace_scope, valo_drafter_login;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION valo_catalogue_promotion.import_governance_carry(jsonb)
  TO valo_publisher_login;--> statement-breakpoint
-- Allow the content publisher role to read registered official sources when binding releases.
GRANT SELECT ON public.valo_source_register TO valo_content_publisher_dev;
