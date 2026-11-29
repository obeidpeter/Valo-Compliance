-- PAY-009 (docs/architecture/live-payments.md, slice 2b): each price and bundle version records the VAT its
-- amount includes, in basis points, nought for every one recorded before; an order copies it from the price or
-- the bundle's version it buys. Each is one of the terms, which valo_price_versioned and valo_bundle_versioned
-- already keep as written, since they compare every column but effective_to. The previous release names no
-- rate and takes nought.
ALTER TABLE "valo_bundles" ADD COLUMN "vat_basis_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "valo_orders" ADD COLUMN "vat_basis_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "valo_prices" ADD COLUMN "vat_basis_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "valo_bundles" ADD CONSTRAINT "valo_bundles_vat_basis_points_check" CHECK ("valo_bundles"."vat_basis_points" BETWEEN 0 AND 10000);--> statement-breakpoint
ALTER TABLE "valo_orders" ADD CONSTRAINT "valo_orders_vat_basis_points_check" CHECK ("valo_orders"."vat_basis_points" BETWEEN 0 AND 10000);--> statement-breakpoint
ALTER TABLE "valo_prices" ADD CONSTRAINT "valo_prices_vat_basis_points_check" CHECK ("valo_prices"."vat_basis_points" BETWEEN 0 AND 10000);--> statement-breakpoint
-- ADM-009: the new column changes the hash of every price and every bundle version, so the two histories'
-- digests start again from the rows they hold (20261126001058_history_digest_reseed).
SELECT public.valo_history_digest_reseed('public.valo_prices');--> statement-breakpoint
SELECT public.valo_history_digest_reseed('public.valo_bundles');
