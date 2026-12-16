# Applying the identity keys migration to the development database

`20261129011235_runtime_identity_keys` lets the runtime identity row record the sign-in instance and the
payment mode an environment was set up with ([launch profiles](../architecture/launch-profiles.md), slice
5; OPS-001). It comes after the service login's two migrations (`20261128233056_service_login` and
`20261128233320_service_rows`, [their note](migration-service-login.md)) in the journal. It has not been
applied to the Replit development database yet.

- It adds two columns to `valo_runtime_identity`, both empty: `signin_instance`, the sign-in provider's
  instance the environment signs in with (a test key's own host, or for a live key the one the provider
  derives from the site's own host), and `payment_mode`, `test` or `live` from the payment provider's
  secret key. The empty-database bootstrap fills them when it marks a staging or rehearsal database, and
  start-up in staging and production refuses a configuration that names another instance or mode.
- It adds one check, `valo_runtime_identity_keys_check`: the instance is a lower-case host name, the mode
  is `test` or `live`, a `development` row records neither, and a `staging` row never records `live`.
  The development database's row records neither, which the check keeps.
- It changes no row, and grants nothing: the service login reads the row, as it did, and cannot change it.

**Without this migration, nothing changes in development.** Development reads neither column: it checks
no identity row at start. Staging and production read both, so their databases take this migration
through the release's migration command before anything starts there.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the service login's migrations, and the row has neither column:
   - `SELECT count(*) FROM pg_policies WHERE policyname = 'valo_service'` returns 52 (the 51 tables
     of the second service login migration and `valo_privacy_redactions`);
   - `SELECT column_name FROM information_schema.columns WHERE table_name = 'valo_runtime_identity'
     AND column_name IN ('signin_instance', 'payment_mode')` returns no row;
   - `SELECT environment, storage_fingerprint IS NULL AS no_fingerprint FROM valo_runtime_identity`
     returns one row: `development`, true.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the file inside a transaction, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129011235_runtime_identity_keys.sql
   ```

4. Check that `SELECT environment, signin_instance, payment_mode FROM valo_runtime_identity` returns one
   row, `development` with neither key, and that the new check exists:
   `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'valo_runtime_identity_keys_check'`
   returns one row.
5. Record the target, commit, file hash, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back, drop the check and then the two columns. No development row records either key, so nothing
is lost.

## A staging or rehearsal database set up before this migration

None exists today. One set up before it has neither key recorded, so once migrated, start-up refuses it
while its configuration names a sign-in key or a payment key, with `STAGING_SIGNIN_INSTANCE_MISMATCH` or
`STAGING_PAYMENT_MODE_MISMATCH` (`PRODUCTION_…` for a rehearsal). The operator records the configuration's
keys with the bootstrap command, on the migration's login, as [launch profiles](../architecture/launch-profiles.md)
describes for a key added later: `--record-staging-keys` with `VALO_IDENTITY_KEYS_RECORD=approved-staging-keys`,
or `--record-rehearsal-keys` with `approved-rehearsal-keys`.
