# Applying the staging identity migration to the development database

`20261128204230_runtime_identity_staging` lets the runtime identity row say `staging`
([launch profiles](../architecture/launch-profiles.md), slice 1). It comes after the drafting
allowance's migrations (`20261128174121_drafting_allowance` and
`20261128174123_drafting_allowance_functions`, [their note](migration-drafting-allowance.md)) in the
journal. It has not been applied to the Replit development database yet.

- A staging database's identity row says `staging`, with the fingerprint of staging's own private files,
  as a production rehearsal's says `production-rehearsal` with the fingerprint of its files. Only the
  empty-database bootstrap writes it (`--assign-empty-staging`), once, to a fresh and empty database.
- It replaces two of the row's checks: `valo_runtime_identity_environment_check` now takes
  `development`, `production-rehearsal` or `staging`, and `valo_runtime_identity_check` asks a `staging`
  row, as it asks a rehearsal's, to hold a fingerprint, and a `development` row to hold none. The
  development database's row says `development` with no fingerprint, which both checks keep.
- It changes no row, and grants nothing.

**Without this migration, nothing changes in development.** The development database's row stays as it
is, and the API and the worker start as before. No process there is staging: staging refuses to start on
a database whose row is not staging's own.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the drafting allowance's functions migration, and the checks are the old
   ones:
   - `SELECT to_regprocedure('public.valo_drafting_spend_today()')` is not null;
   - `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conname IN
     ('valo_runtime_identity_environment_check', 'valo_runtime_identity_check') ORDER BY conname` names
     `development` and `production-rehearsal` only;
   - `SELECT environment, storage_fingerprint IS NULL AS no_fingerprint FROM valo_runtime_identity`
     returns one row: `development`, true.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the file inside a transaction, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261128204230_runtime_identity_staging.sql
   ```

4. Check that the two checks from step 1 name `staging` too, and that the row from step 1 is unchanged.
5. Record the target, commit, file hash, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back, put back the two checks as they were: the environment one of `development` and
`production-rehearsal`, and a `development` row with no fingerprint or a rehearsal's with one. No row on
the development database says `staging`, so both hold.
