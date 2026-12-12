# Applying the production identity migration to the development database

`20261129130521_runtime_identity_production` lets the runtime identity row say `production`
([the launch change](../architecture/launch-change.md), slice 2). It comes after the page timings
migration (`20261129112831_page_timings`, [its note](migration-page-timings.md)) in the journal. It has
not been applied to the Replit development database yet.

- A launched production's database says `production`, with the fingerprint of production's own private
  files, as a rehearsal's says `production-rehearsal`. Only the launch command writes it
  (`production-bootstrap --launch-production`), once, on a build that carries the owner's approval of
  the launch, to a rehearsal's database that holds no fixture.
- It replaces two of the row's checks: `valo_runtime_identity_environment_check` now takes
  `development`, `production-rehearsal`, `staging` or `production`, and `valo_runtime_identity_check`
  asks a `production` row, as it asks a rehearsal's and staging's, to hold a fingerprint, and a
  `development` row to hold none.
- It adds the function `valo_runtime_identity_launch_only()` and its trigger on the row, which refuses an
  update that makes a row `production` unless the row was a rehearsal's and keeps its database id, its
  fingerprint, its sign-in instance and its payment mode, and an update that makes a `production` row
  anything else or gives it another id.
- It changes no row, and grants nothing.

**Without this migration, nothing changes in development.** The development database's row says
`development` with no fingerprint, which both checks keep and the trigger lets be. No process there is
production: no build carries the owner's approval of the launch.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the page timings migration, and the checks are the old ones:
   - `SELECT to_regclass('public.valo_page_timings')` is not null;
   - `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conname IN
     ('valo_runtime_identity_environment_check', 'valo_runtime_identity_check') ORDER BY conname` names
     `development`, `production-rehearsal` and `staging` only;
   - `SELECT to_regprocedure('public.valo_runtime_identity_launch_only()')` is null;
   - `SELECT environment, storage_fingerprint IS NULL AS no_fingerprint FROM valo_runtime_identity`
     returns one row: `development`, true.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the file inside a transaction, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129130521_runtime_identity_production.sql
   ```

4. Check that the two checks from step 1 name `production` too, that
   `SELECT tgname FROM pg_trigger WHERE tgrelid = 'public.valo_runtime_identity'::regclass AND NOT tgisinternal`
   returns `valo_runtime_identity_launch_only`, and that the row from step 1 is unchanged.
5. Record the target, commit, file hash, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back, drop the trigger and its function (`DROP TRIGGER valo_runtime_identity_launch_only ON
valo_runtime_identity; DROP FUNCTION valo_runtime_identity_launch_only();`) and put back the two checks
as they were: the environment one of `development`, `production-rehearsal` and `staging`, and a
`development` row with no fingerprint or a rehearsal's or staging's with one. No row on the development
database says `production`, so both hold.
