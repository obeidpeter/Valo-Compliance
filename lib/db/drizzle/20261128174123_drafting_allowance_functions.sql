-- Decision 0021: the standing daily allowance for customers' drafting. These functions are the only
-- writers of valo_drafting_attempts. A customer request may call the four granted below
-- (lib/db/scripts/workspace-row-security.mjs, WORKSPACE_SCOPE_FUNCTIONS). Each acts only for a draft of
-- the workspace that the transaction's signed credential names, and returns what the request needs and
-- nothing else.
--
-- The most an attempt can cost, in nano-dollars: its tokens at the managed route's prices (750 nano-dollars
-- an input token and 4,500 an output token) with the 10% uplift, rounded up. The prices and the uplift are
-- copied from the allocation's price evidence (artifacts/api-server/src/modules/ai/inference-price-evidence.ts),
-- as decision 0008's functions copy them; changing them needs a migration.
CREATE FUNCTION public.valo_drafting_cost(input_tokens bigint, output_tokens bigint) RETURNS bigint
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog, pg_temp AS $$
  SELECT ((input_tokens * 750 + output_tokens * 4500) * 11 + 9) / 10
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_cost(bigint, bigint) FROM PUBLIC;--> statement-breakpoint
-- The owner's daily spending in effect now, as the commercial setting's row, or none until the owner
-- records one. Its value is a whole number of US cents a day.
CREATE FUNCTION public.valo_drafting_setting() RETURNS TABLE(setting_id uuid, allowance_nano bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.id, ((s.value)::numeric * 10000000)::bigint FROM public.valo_commercial_settings s
   WHERE s.key = 'drafting_daily_spend' AND s.effective_from <= now()
     AND (s.effective_to IS NULL OR s.effective_to > now())
   ORDER BY s.effective_from DESC
   LIMIT 1
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_setting() FROM PUBLIC;--> statement-breakpoint
-- What a UTC day has spent: each settled or exceeded attempt's charge, and the reservation of each that
-- has not settled (in flight, or unknown).
CREATE FUNCTION public.valo_drafting_committed(wanted_day date) RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT coalesce(sum(CASE WHEN a.status IN ('settled', 'exceeded') THEN a.charged_nano ELSE a.reserved_nano END), 0)::bigint
    FROM public.valo_drafting_attempts a WHERE a.day = wanted_day
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_committed(date) FROM PUBLIC;--> statement-breakpoint
-- Reserves one attempt, just before the call: the caller's draft, waiting for the assistant's answer; no
-- pause on; an amount recorded and not halted; a second attempt only after a settled first; at most two
-- attempts in flight, each for two minutes at most; and the day's spending with this reservation within
-- the day's amount. Returns the attempt and what it reserved.
CREATE FUNCTION public.valo_drafting_reserve(wanted_draft uuid, wanted_attempt integer, wanted_input_bound integer)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace uuid := public.valo_scope_workspace();
  today date := (now() AT TIME ZONE 'UTC')::date;
  setting record;
  in_flight integer;
  cost bigint;
  new_attempt uuid := gen_random_uuid();
BEGIN
  IF workspace IS NULL THEN
    RAISE EXCEPTION 'DRAFTING_SCOPE_REQUIRED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF wanted_attempt IS NULL OR wanted_attempt NOT IN (1, 2) THEN
    RAISE EXCEPTION 'DRAFTING_ATTEMPT_INVALID' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF wanted_input_bound IS NULL OR wanted_input_bound < 4096 OR wanted_input_bound > 400000 THEN
    RAISE EXCEPTION 'DRAFTING_INPUT_BOUND_INVALID' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM 1 FROM public.valo_ai_drafts d
   WHERE d.id = wanted_draft AND d.workspace_id = workspace AND d.status = 'running' AND d.budget_reserved;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAFTING_DRAFT_NOT_RUNNING' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  -- One reservation at a time, across all workspaces, so that each reads the day's spending whole.
  PERFORM pg_advisory_xact_lock(760214033);
  -- The pauses, read just before the call: all AI's, the drafting assistant's own and the workspace's.
  IF EXISTS (SELECT 1 FROM public.valo_safety_switches s
      WHERE s.key IN ('all_ai', 'customer_ai', 'customer_ai_workspace:' || workspace::text) AND NOT s.enabled) THEN
    RAISE EXCEPTION 'DRAFTING_PAUSED';
  END IF;
  SELECT * INTO setting FROM public.valo_drafting_setting();
  IF NOT FOUND OR setting.allowance_nano <= 0 THEN
    RAISE EXCEPTION 'DRAFTING_ALLOWANCE_NOT_SET';
  END IF;
  -- A receipt above its reservation halts the allowance until the owner records it again.
  IF EXISTS (SELECT 1 FROM public.valo_drafting_attempts a
      WHERE a.setting_id = setting.setting_id AND a.status = 'exceeded') THEN
    RAISE EXCEPTION 'DRAFTING_ALLOWANCE_HALTED';
  END IF;
  IF wanted_attempt = 2 AND NOT EXISTS (SELECT 1 FROM public.valo_drafting_attempts a
      WHERE a.draft_id = wanted_draft AND a.attempt = 1 AND a.status = 'settled') THEN
    RAISE EXCEPTION 'DRAFTING_RETRY_NOT_ALLOWED' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  SELECT count(*) INTO in_flight FROM public.valo_drafting_attempts a
   WHERE a.status = 'dispatched' AND a.created_at > now() - interval '2 minutes';
  IF in_flight >= 2 THEN
    RAISE EXCEPTION 'DRAFTING_CONCURRENCY_EXHAUSTED';
  END IF;
  cost := public.valo_drafting_cost(wanted_input_bound, 8192);
  IF public.valo_drafting_committed(today) + cost > setting.allowance_nano THEN
    RAISE EXCEPTION 'DRAFTING_DAILY_ALLOWANCE_REACHED';
  END IF;
  INSERT INTO public.valo_drafting_attempts(id, draft_id, attempt, day, input_bound, reserved_nano, status, setting_id)
    VALUES (new_attempt, wanted_draft, wanted_attempt, today, wanted_input_bound, cost, 'dispatched', setting.setting_id);
  RETURN jsonb_build_object('attemptId', new_attempt, 'reservedNano', cost);
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_reserve(uuid, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.valo_drafting_reserve(uuid, integer, integer) TO valo_workspace_scope;--> statement-breakpoint
-- Settles an attempt of the caller's workspace with its receipt. Its charge replaces its reservation. A
-- charge above the reservation, an output above the request's limit or a model the allocation does not
-- price leaves the attempt exceeded, which halts the allowance. Returns the attempt's status.
CREATE FUNCTION public.valo_drafting_settle(wanted_attempt uuid, receipt_id text, receipt_model text, receipt_input integer, receipt_output integer)
RETURNS text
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
  SELECT a.id, a.status, a.reserved_nano INTO found_attempt FROM public.valo_drafting_attempts a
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
    WHEN charge <= found_attempt.reserved_nano AND receipt_output <= 8192
      AND receipt_model IN ('gpt-5.4-mini', 'gpt-5.4-mini-2026-03-17') THEN 'settled'
    ELSE 'exceeded'
  END;
  UPDATE public.valo_drafting_attempts SET status = outcome, charged_nano = charge, response_id = receipt_id,
      model = receipt_model, input_tokens = receipt_input, output_tokens = receipt_output, finished_at = now()
   WHERE id = wanted_attempt;
  RETURN outcome;
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_settle(uuid, text, text, integer, integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.valo_drafting_settle(uuid, text, text, integer, integer) TO valo_workspace_scope;--> statement-breakpoint
-- Marks an attempt of the caller's workspace unknown: its request may have gone out, and no receipt
-- settles it. It keeps its reservation against its day and holds no slot. Returns the attempt's status,
-- which is unchanged if it had already finished.
CREATE FUNCTION public.valo_drafting_unknown(wanted_attempt uuid) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  workspace uuid := public.valo_scope_workspace();
  found_attempt record;
BEGIN
  IF workspace IS NULL THEN
    RAISE EXCEPTION 'DRAFTING_SCOPE_REQUIRED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT a.id, a.status INTO found_attempt FROM public.valo_drafting_attempts a
    JOIN public.valo_ai_drafts d ON d.id = a.draft_id AND d.workspace_id = workspace
   WHERE a.id = wanted_attempt
   FOR UPDATE OF a;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'DRAFTING_ATTEMPT_UNKNOWN' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF found_attempt.status <> 'dispatched' THEN
    RETURN found_attempt.status;
  END IF;
  UPDATE public.valo_drafting_attempts SET status = 'unknown', finished_at = now() WHERE id = wanted_attempt;
  RETURN 'unknown';
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_unknown(uuid) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.valo_drafting_unknown(uuid) TO valo_workspace_scope;--> statement-breakpoint
-- Today's totals for the usage the editor shows: the day, its amount, what it has spent, the attempts in
-- flight and whether the allowance is halted. Nothing about any workspace.
CREATE FUNCTION public.valo_drafting_spend_today() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  today date := (now() AT TIME ZONE 'UTC')::date;
  setting record;
BEGIN
  IF public.valo_scope_workspace() IS NULL THEN
    RAISE EXCEPTION 'DRAFTING_SCOPE_REQUIRED' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO setting FROM public.valo_drafting_setting();
  RETURN jsonb_build_object(
    'day', today,
    'allowanceNano', coalesce(setting.allowance_nano, 0),
    'committedNano', public.valo_drafting_committed(today),
    'inFlight', (SELECT count(*) FROM public.valo_drafting_attempts a
                  WHERE a.status = 'dispatched' AND a.created_at > now() - interval '2 minutes'),
    'halted', setting.setting_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.valo_drafting_attempts a
                  WHERE a.setting_id = setting.setting_id AND a.status = 'exceeded'));
END $$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.valo_drafting_spend_today() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.valo_drafting_spend_today() TO valo_workspace_scope;
