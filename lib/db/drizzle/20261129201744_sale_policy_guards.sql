-- PAY-008 (docs/architecture/live-payments.md, slice 2c): Valo's sale policies are versioned as prices are. A
-- version never changes in place: the next one is its own row, and the only change to a row is closing it, once,
-- from now or later. A version is never removed, and the table cannot be emptied. It is a history, so it keeps a
-- digest (ADM-009); it is new, so its digest starts empty. A customer request reads a policy only through
-- valo_sale_policy, which returns the version in effect now and nothing else.
CREATE FUNCTION public.valo_sale_policy_versioned() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A sale policy''s version is never removed: a new version closes it' USING ERRCODE = '23514';
  END IF;
  -- Every column but effective_to, including any a later migration adds.
  IF (to_jsonb(NEW) - 'effective_to') IS DISTINCT FROM (to_jsonb(OLD) - 'effective_to') THEN
    RAISE EXCEPTION 'A sale policy''s version never changes in place: a change needs a new version'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.effective_to IS DISTINCT FROM OLD.effective_to
    AND (OLD.effective_to IS NOT NULL OR NEW.effective_to IS NULL OR NEW.effective_to < now()) THEN
    RAISE EXCEPTION 'A sale policy''s version is closed once, from now or later' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_sale_policy_versioned() FROM PUBLIC;--> statement-breakpoint
CREATE TRIGGER valo_sale_policies_versioned BEFORE UPDATE OR DELETE ON public.valo_sale_policies
  FOR EACH ROW EXECUTE FUNCTION public.valo_sale_policy_versioned();--> statement-breakpoint
CREATE TRIGGER valo_sale_policies_no_truncate BEFORE TRUNCATE ON public.valo_sale_policies
  FOR EACH STATEMENT EXECUTE FUNCTION public.valo_audit_truncate_guard();--> statement-breakpoint
CREATE TRIGGER valo_sale_policies_digest AFTER INSERT OR UPDATE OR DELETE ON public.valo_sale_policies
  FOR EACH ROW EXECUTE FUNCTION public.valo_history_digest_maintain();--> statement-breakpoint
-- The version of a policy in effect now, with its words and their checksum, or no row when none is. A customer
-- request may call it (lib/db/scripts/workspace-row-security.mjs, WORKSPACE_SCOPE_FUNCTIONS); it returns those
-- three and nothing else.
CREATE FUNCTION public.valo_sale_policy(wanted text)
RETURNS TABLE (version text, words text, words_sha256 text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.version, p.words, p.words_sha256 FROM public.valo_sale_policies p
   WHERE p.policy = wanted AND p.effective_from <= now() AND (p.effective_to IS NULL OR p.effective_to > now())
   ORDER BY p.effective_from DESC
   LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_sale_policy(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.valo_sale_policy(text) TO valo_workspace_scope;
