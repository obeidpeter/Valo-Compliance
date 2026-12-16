ALTER TABLE "valo_sale_policies" DROP CONSTRAINT "valo_sale_policies_policy_check";--> statement-breakpoint
CREATE INDEX "valo_documents_workspace_updated_idx" ON "valo_documents" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX "valo_support_message_workspace_visibility_idx" ON "valo_support_messages" USING btree ("workspace_id","visibility","id");--> statement-breakpoint
CREATE INDEX "valo_dispute_action_status_lease_idx" ON "valo_dispute_actions" USING btree ("status","lease_until");--> statement-breakpoint
CREATE INDEX "valo_dispute_action_status_updated_idx" ON "valo_dispute_actions" USING btree ("status","updated_at");--> statement-breakpoint
CREATE INDEX "valo_orders_status_created_idx" ON "valo_orders" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "valo_prices_content_effective_idx" ON "valo_prices" USING btree ("content_version_id","effective_from","effective_to");--> statement-breakpoint
ALTER TABLE "valo_sale_policies" ADD CONSTRAINT "valo_sale_policies_policy_check" CHECK ("valo_sale_policies"."policy" IN ('refunds', 'dispute'));--> statement-breakpoint
CREATE OR REPLACE FUNCTION valo_catalogue_promotion.import_governance_carry(release jsonb)
RETURNS TABLE(bundle_sha256 text, rule_count integer, sale_policy_count integer, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp SET timezone = 'UTC' AS $$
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
      'valo_workspace_scope','valo_service','valo_drafter_login','valo_publisher_login','valo_reviewer_login',
      'valo_content_reviewer_dev')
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
       OR coalesce(r->>'manifestHash', '') !~ '^[a-f0-9]{64}$'
       OR (r->'rule'->>'provenance') IS DISTINCT FROM 'owner_signoff'
       OR (r->'publicationBundle'->>'kind') IS DISTINCT FROM 'owner_signoff' THEN
      RAISE EXCEPTION 'Only published owner-signed rule releases with valid manifests may be carried';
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
    INSERT INTO public.valo_rule_releases (
      id, rule_id, version, status, rule, publication_bundle, manifest_hash, published_at
    ) VALUES (
      (r->>'id')::uuid, r->>'ruleId', (r->>'version')::integer, 'published',
      r->'rule', r->'publicationBundle', r->>'manifestHash', (r->>'publishedAt')::timestamptz
    );
  END LOOP;
  FOR p IN SELECT * FROM jsonb_array_elements(policies_arr) LOOP
    words_sha := valo_catalogue_promotion.sha(p->>'words');
    IF coalesce(p->>'policy', '') NOT IN ('refunds', 'dispute')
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
END $$;
