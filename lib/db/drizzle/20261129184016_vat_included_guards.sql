-- PAY-009 (docs/architecture/live-payments.md, slice 2b): an order's VAT is its offer's, and it keeps it.
--
-- valo_order_made_from_price_book (20261127172934, PAY-001) refuses a new order unless its amount, its
-- currency and its whole line are those of the price, or the bundle's version, that it names. It is replaced
-- as it stood, and now also refuses an order whose VAT is not that offer's. The previous release names no
-- rate, so its order takes nought: it is made from a price or a bundle's version that includes none, which is
-- every one it records itself, and refused from one that includes VAT, rather than sold without it.
--
-- valo_order_keeps_terms (20261127152513, PAY-001) refuses any change to the offer, the line and the amount an
-- order was made with. It is replaced as it stood, with the VAT among them.
--
-- valo_carry_premium_prices (20261126001834, ADM-006) records a price that carries to later editions for the
-- template's next edition at its release, with the same terms, which it names one by one. It is replaced as it
-- stood, with the VAT among them, so a carried price includes what the price it was carried from includes.
--
-- Each runs with the rights of whoever writes the order, as before. Neither gives anybody a privilege.
CREATE OR REPLACE FUNCTION public.valo_order_made_from_price_book() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
DECLARE price public.valo_prices%ROWTYPE;
DECLARE bundle public.valo_bundles%ROWTYPE;
DECLARE editions jsonb;
DECLARE unreleased boolean;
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
    -- The released edition of each of the bundle's templates. A template without one leaves the bundle
    -- nothing to sell.
    SELECT jsonb_agg(jsonb_build_object('contentVersionId', t.edition::text, 'title', t.title)),
           coalesce(bool_or(t.edition IS NULL), true)
      INTO editions, unreleased
      FROM public.valo_bundle_editions(NEW.bundle_id) t;
    IF unreleased THEN
      RAISE EXCEPTION 'An order is made from a bundle whose templates each have a released edition'
        USING ERRCODE = '23514';
    END IF;
    IF NEW.amount_kobo IS DISTINCT FROM bundle.amount_kobo OR NEW.currency IS DISTINCT FROM bundle.currency
       OR (NEW.line - 'editions') IS DISTINCT FROM jsonb_build_object(
            'title', bundle.title, 'bundle', bundle.bundle_key,
            'licenceVersion', bundle.licence_version, 'licenceText', bundle.licence_text,
            'taxTreatment', bundle.tax_treatment)
       OR jsonb_typeof(NEW.line->'editions') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'An order is made with the amount and the line its bundle gives'
        USING ERRCODE = '23514';
    END IF;
    -- The same editions, each once, in any order.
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
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_order_keeps_terms() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF ROW(NEW.id, NEW.workspace_id, NEW.reference, NEW.request_key, NEW.price_id, NEW.bundle_id,
         NEW.line, NEW.amount_kobo, NEW.currency, NEW.created_at, NEW.vat_basis_points)
     IS DISTINCT FROM
     ROW(OLD.id, OLD.workspace_id, OLD.reference, OLD.request_key, OLD.price_id, OLD.bundle_id,
         OLD.line, OLD.amount_kobo, OLD.currency, OLD.created_at, OLD.vat_basis_points) THEN
    RAISE EXCEPTION 'An order keeps the offer, the line and the amount it was made with'
      USING ERRCODE = '23514';
  END IF;
  IF NEW.requested_by IS DISTINCT FROM OLD.requested_by
     AND NEW.requested_by IS DISTINCT FROM 'privacy-erased' THEN
    RAISE EXCEPTION 'An order keeps who placed it, until an erasure removes them'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_carry_premium_prices() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  price public.valo_prices%ROWTYPE;
BEGIN
  FOR price IN
    SELECT p.* FROM public.valo_prices p
    JOIN public.valo_manual_library m ON m.id = p.content_version_id
    WHERE m.item_id = NEW.item_id AND m.id <> NEW.id
      AND p.carries_to_later_editions
      AND (p.effective_to IS NULL OR p.effective_to > now())
      AND NOT EXISTS (SELECT FROM public.valo_prices c WHERE c.carried_from = p.id)
    ORDER BY p.effective_from, p.id
    FOR UPDATE OF p
  LOOP
    INSERT INTO public.valo_prices (id, content_version_id, title, amount_kobo, currency, licence_version,
        licence_text, tax_treatment, approval_reference, effective_from, effective_to,
        carries_to_later_editions, carried_from, vat_basis_points)
      VALUES (gen_random_uuid(), NEW.id, NEW.title, price.amount_kobo, price.currency, price.licence_version,
        price.licence_text, price.tax_treatment, price.approval_reference,
        greatest(now(), price.effective_from), price.effective_to, true, price.id, price.vat_basis_points);
    IF price.effective_to IS NULL AND price.effective_from < now() THEN
      UPDATE public.valo_prices SET effective_to = now() WHERE id = price.id;
    END IF;
  END LOOP;
  RETURN NULL;
END;
$$;
