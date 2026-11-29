# Applying the page timings migration to the development database

`20261129112831_page_timings` adds the table that counts the timings the public pages report of real
visits ([page timing](../architecture/page-timing.md); NFR-002). It comes after the identity keys migration
(`20261129011235_runtime_identity_keys`, [its note](migration-runtime-identity-keys.md)) in the journal. It
has not been applied to the Replit development database yet.

- It adds one table, `valo_page_timings`, empty: one row for each day, page, device, measure and bucket,
  with how many visits fell in it. Its checks take only a page path or a released item's section followed
  by `/*`, `phone` or `computer`, `lcp`, `inp` or `cls`, a bucket from 0 to 8 and more than no visits.
- It holds no workspace's rows, so it has no row policy. The workspace scope is given nothing on it; the
  service login, outside development, may read and write it under the default privileges its migration
  set (`20261128233056_service_login`).
- It changes no other table and no row.

**Without this migration, nothing changes in development** while `VALO_PAGE_TIMING` is unset: the pages
send nothing, and the API answers a page's report with 404, refuses another site's as it does every
change, and counts nothing. With it set to `on`, the API would count reports and fail to write them, and
log that once.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the identity keys migration and has no such table:
   - `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'valo_runtime_identity_keys_check'`
     returns one row;
   - `SELECT to_regclass('public.valo_page_timings')` returns null.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the file inside a transaction, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129112831_page_timings.sql
   ```

4. Check that `SELECT count(*) FROM valo_page_timings` returns 0, and that
   `SELECT has_table_privilege('valo_workspace_scope', 'valo_page_timings', 'SELECT')` returns false.
5. Record the target, commit, file hash, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back, drop the table. It holds only counts, and no personal data.
