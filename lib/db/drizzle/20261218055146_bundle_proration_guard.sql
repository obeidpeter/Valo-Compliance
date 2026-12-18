-- Phase 2D: Prorated "Complete Your Bundle" upgrade guard (PAY-001).
--
-- Replaces public.valo_order_made_from_price_book() (20261129184016) so that when a workspace already
-- holds active verified entitlements (including carried editions) for K of a bundle's N templates
-- (1 <= K < N), a new bundle order must name exactly the remaining N - K unowned editions at the
-- exact server-prorated kobo amount: bundle.amount_kobo - floor(bundle.amount_kobo * K / N).
--
-- When the workspace holds 0 templates (K = 0), every edition and the full bundle.amount_kobo are
-- required, preserving 100% identical enforcement for unowned bundles. When the workspace holds all
-- N templates (K = N), any new order for the bundle is refused.
--
-- Remains SECURITY INVOKER with EXECUTE revoked from PUBLIC, identical to the previous definition.
CREATE OR REPLACE FUNCTION public.valo_order_made_from_price_book() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE price public.valo_prices%ROWTYPE;
DECLARE bundle public.valo_bundles%ROWTYPE;
DECLARE editions jsonb;
DECLARE unreleased boolean;
DECLARE total_count integer;
DECLARE remaining_count integer;
DECLARE owned_count integer;
DECLARE expected_amount integer;
DECLARE held_editions uuid[];
DECLARE moment timestamptz := clock_timestamp();
BEGIN
  IF jsonb_typeof(NEW.line) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'An order is made with the amount and the line its offer gives' USING ERRCODE = '23514';
  END IF;
  IF NEW.price_id IS NOT NULL AND NEW.bundle_id IS NULL THEN
    SELECT * INTO price FROM public.valo_prices p WHERE p.id = NEW.price_id;
    IF NOT FOUND OR price.effective_from > moment
       OR (price.effective_to IS NOT NULL AND price.effective_to <= moment) THEN
      RAISE EXCEPTION 'An order is made from a price in effect' USING ERRCODE = '23514';
    END IF;
    IF NEW.amount_kobo IS DISTINCT FROM price.amount_kobo OR NEW.currency IS DISTINCT FROM price.currency
       OR NEW.line IS DISTINCT FROM jsonb_build_object(
            'title', price.title, 'contentVersionId', price.content_version_id::text,
            'licenceVersion', price.licence_version, 'licenceText', price.licence_text,
            'taxTreatment', price.tax_treatment) THEN
      RAISE EXCEPTION 'An order is made with the amount and the line its price gives'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.vat_basis_points IS DISTINCT FROM price.vat_basis_points THEN
      RAISE EXCEPTION 'An order is made with the VAT its price includes' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.bundle_id IS NOT NULL AND NEW.price_id IS NULL THEN
    SELECT * INTO bundle FROM public.valo_bundles b WHERE b.id = NEW.bundle_id;
    IF NOT FOUND OR bundle.effective_from > moment
       OR (bundle.effective_to IS NOT NULL AND bundle.effective_to <= moment) THEN
      RAISE EXCEPTION 'An order is made from a bundle in effect' USING ERRCODE = '23514';
    END IF;
    SELECT COALESCE(array_agg(DISTINCT h.edition), ARRAY[]::uuid[])
      INTO held_editions
      FROM (
        SELECT e.content_version_id AS edition
          FROM public.valo_entitlements e
          JOIN public.valo_orders o ON o.id = e.order_id AND o.workspace_id = e.workspace_id
         WHERE e.workspace_id = NEW.workspace_id
           AND e.status = 'active'
           AND o.status = 'verified_success'
           AND length(o.provider_transaction_id) > 0
           AND public.valo_order_terms_hold(o.id, e.content_version_id)
        UNION
        SELECT c.edition
          FROM public.valo_workspace_carried_editions() c
         WHERE NEW.workspace_id = (SELECT public.valo_scope_workspace())
      ) h;
    -- The released edition of each of the bundle's templates. A template without one leaves the bundle
    -- nothing to sell. Unowned editions determine exact prorated upgrade terms.
    SELECT count(*)::integer,
           count(*) FILTER (WHERE t.edition IS NOT NULL AND NOT (t.edition = ANY(held_editions)))::integer,
           COALESCE(
             jsonb_agg(jsonb_build_object('contentVersionId', t.edition::text, 'title', t.title))
               FILTER (WHERE t.edition IS NOT NULL AND NOT (t.edition = ANY(held_editions))),
             '[]'::jsonb
           ),
           coalesce(bool_or(t.edition IS NULL), true)
      INTO total_count, remaining_count, editions, unreleased
      FROM public.valo_bundle_editions(NEW.bundle_id) t;
    IF unreleased THEN
      RAISE EXCEPTION 'An order is made from a bundle whose templates each have a released edition'
        USING ERRCODE = '23514';
    END IF;
    IF total_count <= 0 OR remaining_count <= 0 THEN
      RAISE EXCEPTION 'An order is made with the amount and the line its bundle gives'
        USING ERRCODE = '23514';
    END IF;
    owned_count := total_count - remaining_count;
    expected_amount := bundle.amount_kobo - ((bundle.amount_kobo::bigint * owned_count) / total_count)::integer;
    IF expected_amount <= 0
       OR NEW.amount_kobo IS DISTINCT FROM expected_amount
       OR NEW.currency IS DISTINCT FROM bundle.currency
       OR (NEW.line - 'editions') IS DISTINCT FROM jsonb_build_object(
            'title', bundle.title, 'bundle', bundle.bundle_key,
            'licenceVersion', bundle.licence_version, 'licenceText', bundle.licence_text,
            'taxTreatment', bundle.tax_treatment)
       OR jsonb_typeof(NEW.line->'editions') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'An order is made with the amount and the line its bundle gives'
        USING ERRCODE = '23514';
    END IF;
    -- The same remaining editions, each once, in any order.
    IF jsonb_array_length(NEW.line->'editions') <> jsonb_array_length(editions)
       OR NOT ((NEW.line->'editions') @> editions AND editions @> (NEW.line->'editions')) THEN
      RAISE EXCEPTION 'An order is made with the amount and the line its bundle gives'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.vat_basis_points IS DISTINCT FROM bundle.vat_basis_points THEN
      RAISE EXCEPTION 'An order is made with the VAT its bundle includes' USING ERRCODE = '23514';
    END IF;
  END IF;
  -- An order that names neither offer, or both, is refused by the table's own check.
  RETURN NEW;
END;
$$;
