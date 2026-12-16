ALTER TABLE "valo_payment_events" ADD COLUMN "next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "valo_payment_events" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "valo_privacy_cases_requester_created_idx" ON "valo_privacy_cases" USING btree ("requester_identity_id","created_at");--> statement-breakpoint
CREATE INDEX "valo_privacy_events_workspace_idx" ON "valo_privacy_events" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "valo_privacy_messages_workspace_idx" ON "valo_privacy_messages" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "valo_export_objects_workspace_idx" ON "valo_export_objects" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "valo_safety_control_audit_created_idx" ON "valo_safety_control_audit" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "valo_payment_events_reference_idx" ON "valo_payment_events" USING btree ("reference");--> statement-breakpoint
CREATE INDEX "valo_payment_events_pending_idx" ON "valo_payment_events" USING btree ("status","next_attempt_at","created_at");--> statement-breakpoint
CREATE INDEX "valo_refund_transitions_created_idx" ON "valo_refund_transitions" USING btree ("created_at","id");--> statement-breakpoint
CREATE INDEX "valo_refund_transitions_workspace_idx" ON "valo_refund_transitions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "valo_payment_concerns_workspace_updated_idx" ON "valo_payment_concerns" USING btree ("workspace_id","updated_at");--> statement-breakpoint
CREATE INDEX "valo_workspace_export_attempts_ws_job_idx" ON "valo_workspace_export_attempts" USING btree ("workspace_id","job_id");--> statement-breakpoint
CREATE INDEX "valo_workspace_exports_ws_req_created_idx" ON "valo_workspace_exports" USING btree ("workspace_id","requester_id","created_at");--> statement-breakpoint
-- Fail closed on scoped callers (valo_workspace_scope / valo_workspace_login) when valo.workspace_credential
-- is cleared or invalid, rather than falling back via coalesce() to unscoped access.
CREATE OR REPLACE FUNCTION public.valo_workspace_under_hold(p_workspace uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.valo_privacy_holds h
     WHERE h.workspace_id = p_workspace
       AND h.released_at IS NULL
       AND CASE
             WHEN coalesce(current_setting('role', true) = 'valo_workspace_scope', false)
                  OR session_user = 'valo_workspace_login'
               THEN p_workspace = (SELECT public.valo_scope_workspace())
             ELSE true
           END
  )
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_order_terms_hold(wanted_order uuid, wanted_edition uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.valo_orders o
      JOIN public.valo_prices p ON p.id = o.price_id AND p.content_version_id = wanted_edition
     WHERE o.id = wanted_order
       AND CASE
             WHEN coalesce(current_setting('role', true) = 'valo_workspace_scope', false)
                  OR session_user = 'valo_workspace_login'
               THEN o.workspace_id = (SELECT public.valo_scope_workspace())
             ELSE true
           END
       AND o.line->>'contentVersionId' = wanted_edition::text
       AND o.line->>'licenceVersion' = p.licence_version AND length(p.approval_reference) > 0
  ) OR EXISTS (
    SELECT FROM public.valo_orders o
      JOIN public.valo_bundles b ON b.id = o.bundle_id
      JOIN public.valo_manual_library m ON m.id = wanted_edition AND m.item_id = ANY (b.items)
     WHERE o.id = wanted_order
       AND CASE
             WHEN coalesce(current_setting('role', true) = 'valo_workspace_scope', false)
                  OR session_user = 'valo_workspace_login'
               THEN o.workspace_id = (SELECT public.valo_scope_workspace())
             ELSE true
           END
       AND o.line->'editions' @> jsonb_build_array(jsonb_build_object('contentVersionId', wanted_edition::text))
       AND o.line->>'licenceVersion' = b.licence_version AND length(b.approval_reference) > 0
  )
$$;--> statement-breakpoint
-- Bound caller-supplied reservation windows and require a valid scoped credential under valo_workspace_scope.
-- Verify the credential directly against public.valo_scope_keys so copyDatabaseFunctions can copy this
-- function into disposable fixture schemas without needing valo_scope_workspace() copied alongside it.
CREATE OR REPLACE FUNCTION public.valo_customer_ai_reservations(day_start timestamptz, minute_start timestamptz, identity_id text)
RETURNS TABLE (global_today integer, identity_last_minute integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  WITH cred AS (
    SELECT current_setting('valo.workspace_credential', true) AS raw
  ),
  bounds AS (
    SELECT
      greatest(day_start, now() - interval '2 days') AS safe_day,
      greatest(minute_start, now() - interval '5 minutes') AS safe_minute,
      CASE
        WHEN coalesce(current_setting('role', true) = 'valo_workspace_scope', false)
             OR session_user = 'valo_workspace_login'
          THEN CASE
            WHEN (SELECT raw FROM cred) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9a-f]{64}$'
              THEN EXISTS (
                SELECT 1
                  FROM public.valo_scope_keys k, cred
                 WHERE k.id = split_part(cred.raw, ':', 2)::uuid
                   AND k.expires_at > now()
                   AND sha256(sha256(decode(k.outer_pad, 'hex') || sha256(decode(k.inner_pad, 'hex')
                       || convert_to(split_part(cred.raw, ':', 1)
                         || ':' || pg_backend_pid() || ':'
                         || (extract(epoch FROM transaction_timestamp()) * 1000000)::bigint, 'UTF8'))))
                       = sha256(decode(split_part(cred.raw, ':', 3), 'hex'))
              )
            ELSE false
          END
        ELSE true
      END AS allowed
  )
  SELECT
    CASE WHEN b.allowed THEN count(*) FILTER (WHERE d.created_at >= b.safe_day)::integer ELSE 0 END,
    CASE WHEN b.allowed THEN count(*) FILTER (WHERE d.actor_id = identity_id AND d.created_at >= b.safe_minute)::integer ELSE 0 END
  FROM bounds b
  LEFT JOIN public.valo_ai_drafts d
    ON b.allowed AND d.budget_reserved AND d.created_at >= least(b.safe_day, b.safe_minute)
  GROUP BY b.allowed
$$;--> statement-breakpoint
-- Return one row per live owned edition ordered newest-first so explicit ownedEdition starts can match
-- the exact owned edition while default callers still receive the newest edition first.
CREATE OR REPLACE FUNCTION public.valo_premium_form_edition(wanted_title text)
RETURNS TABLE(edition uuid, version integer, form_text text, purchase uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT sub.edition, sub.version, sub.form_text, sub.purchase
    FROM (
      SELECT DISTINCT ON (m.id)
             m.id AS edition,
             m.version,
             m.form_text,
             o.id AS purchase,
             m.published_at,
             o.created_at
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
       ORDER BY m.id, o.created_at, o.id
    ) sub
   ORDER BY sub.published_at DESC, sub.edition, sub.created_at, sub.purchase
$$;--> statement-breakpoint
-- Also exclude reviewed content versions held or withdrawn via valo_source_impacts.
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
                     AND NOT EXISTS (SELECT 1 FROM public.valo_source_impacts i
                                     WHERE i.target_kind = 'content' AND i.target_id = v.id)
                     AND NOT EXISTS (SELECT 1 FROM public.valo_content_versions later
                                     WHERE later.template_id=v.template_id AND later.version>v.version
                                       AND later.status IN ('published','withdrawn')))
  )
$$;--> statement-breakpoint
-- Harden search_path to pg_catalog, pg_temp and include valo_reviewer_login in governance carry guards.
-- Qualify valo_manual_regulatory_owner so triggers running with search_path = pg_catalog, pg_temp can
-- call it cleanly while copyDatabaseFunctions still rewrites public.<table> into disposable test schemas.
CREATE OR REPLACE FUNCTION public.valo_manual_regulatory_owner(who text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT FROM public.valo_staff_assignments a JOIN public.valo_staff_role_changes c
      ON c.assignment_id = a.id AND c.actor_assignment_id = a.id AND c.target_identity_id = a.identity_id
    WHERE a.identity_id = who AND a.role = 'system' AND a.active AND a.grant_mode = 'permanent'
      AND a.expires_at IS NULL AND c.action = 'grant' AND c.role = 'system'
      AND c.actor_id LIKE 'operator-bootstrap:%'
  )
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_guard_owner_signed_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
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
REVOKE ALL ON FUNCTION valo_catalogue_promotion.import_governance_carry(jsonb)
  FROM valo_reviewer_login;--> statement-breakpoint
-- Enforce input_bound in valo_drafting_settle so input-token bound violations halt the allowance.
CREATE OR REPLACE FUNCTION public.valo_drafting_settle(
  wanted_attempt uuid,
  receipt_id text,
  receipt_model text,
  receipt_input integer,
  receipt_output integer
) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace uuid := public.valo_scope_workspace();
  found_attempt record;
  charge bigint;
  outcome text;
BEGIN
  IF workspace IS NULL THEN
    RAISE EXCEPTION 'DRAFTING_SCOPE_REQUIRED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF receipt_id IS NULL OR length(receipt_id) NOT BETWEEN 1 AND 200 OR receipt_model IS NULL
      OR length(receipt_model) NOT BETWEEN 1 AND 200 OR receipt_input IS NULL OR receipt_output IS NULL
      OR receipt_input < 0 OR receipt_output < 0 THEN
    RAISE EXCEPTION 'DRAFTING_RECEIPT_INVALID' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT a.id, a.status, a.reserved_nano, a.input_bound INTO found_attempt FROM public.valo_drafting_attempts a
    JOIN public.valo_ai_drafts d ON d.id = a.draft_id AND d.workspace_id = workspace
   WHERE a.id = wanted_attempt
   FOR UPDATE OF a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAFTING_ATTEMPT_UNKNOWN' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF found_attempt.status <> 'dispatched' THEN
    RAISE EXCEPTION 'DRAFTING_ATTEMPT_FINISHED' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  charge := public.valo_drafting_cost(receipt_input, receipt_output);
  outcome := CASE
    WHEN charge <= found_attempt.reserved_nano AND receipt_input <= found_attempt.input_bound
      AND receipt_output <= 8192
      AND receipt_model IN ('gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17') THEN 'settled'
    ELSE 'exceeded'
  END;
  UPDATE public.valo_drafting_attempts SET status = outcome, charged_nano = charge, response_id = receipt_id,
      model = receipt_model, input_tokens = receipt_input, output_tokens = receipt_output, finished_at = now()
   WHERE id = wanted_attempt;
  RETURN outcome;
END $$;