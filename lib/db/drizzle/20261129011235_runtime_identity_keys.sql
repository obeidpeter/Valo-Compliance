-- Each environment's own identity keys (docs/architecture/launch-profiles.md, slice 5; OPS-001). Custom
-- SQL: the identity row is not in the Drizzle schema (0034_runtime_identity.sql).
--
-- The empty-database bootstrap now records, on the identity row, the sign-in provider's instance the
-- environment is set up with (a test key's own host, or for a live key the one the provider derives from
-- the site's host) and its payment mode (Paystack's test or live mode, from its secret key), and start-up
-- refuses a configuration that names another, so a staging process pointed at production's sign-in
-- instance or payment mode, or the reverse, does not start. A development row records neither, and a
-- staging row never a live payment mode. No row changes: the development row keeps none; a rehearsal's or
-- staging's row set up before this records none, so start-up refuses that environment while its
-- configuration names either key, until the bootstrap command records them with `--record-rehearsal-keys`
-- or `--record-staging-keys` (docs/valo/migration-runtime-identity-keys.md).
ALTER TABLE "valo_runtime_identity" ADD COLUMN "signin_instance" text;
--> statement-breakpoint
ALTER TABLE "valo_runtime_identity" ADD COLUMN "payment_mode" text;
--> statement-breakpoint
ALTER TABLE "valo_runtime_identity" ADD CONSTRAINT "valo_runtime_identity_keys_check" CHECK (
  (signin_instance IS NULL
    OR signin_instance ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')
  AND (payment_mode IS NULL OR payment_mode IN ('test', 'live'))
  AND (environment <> 'development' OR (signin_instance IS NULL AND payment_mode IS NULL))
  AND (environment <> 'staging' OR payment_mode IS DISTINCT FROM 'live'));
