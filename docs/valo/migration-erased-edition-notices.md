# Applying the erased-workspace edition-notice guard migration to the development database

`20261201185510_skip_erased_edition_notices` updates the two trigger functions
`public.valo_note_library_edition()` and `public.valo_note_reviewed_edition()` so that replacing or
withdrawing a template edition does not write new `valo_edition_notices` rows for a workspace that
already has a privacy erasure tombstone in `valo_privacy_tombstones`
([the processing inventory](../architecture/processing-inventory.md), slice 5). It needs
`20261129231127_support_emails` (and `20261126014911_order_access_rule_guards`) first. It has not
been applied to the Replit development database yet.

- **What it changes:** replaces only the bodies of `public.valo_note_library_edition()` and
  `public.valo_note_reviewed_edition()` with `CREATE OR REPLACE FUNCTION`, adding
  `WHERE NOT EXISTS (SELECT 1 FROM public.valo_privacy_tombstones p WHERE p.workspace_id = ...)`.
- **What it does not change:** no table, column, index, policy, grant or existing row changes.
  Retained financial orders and entitlements for erased workspaces stay untouched, and active
  workspaces continue receiving replacement and withdrawal notices as before.
- **Expand-only compatibility:** both statements are in-place function replacements compatible with
  the previous release.

The Replit development database has no Drizzle ledger. Follow the procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm `public.valo_note_library_edition()` and `public.valo_note_reviewed_edition()` exist and
   `20261129231127_support_emails` is applied (`SELECT to_regclass('public.valo_support_emails')` is
   not null).
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the migration inside a single transaction from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261201185510_skip_erased_edition_notices.sql
   ```

4. Verify both function definitions reference `valo_privacy_tombstones`:

   ```sql
   SELECT proname, prosrc LIKE '%valo_privacy_tombstones%' AS skips_erased
   FROM pg_proc
   WHERE pronamespace = 'public'::regnamespace
     AND proname IN ('valo_note_library_edition', 'valo_note_reviewed_edition')
   ORDER BY proname;
   ```

   Both rows must return `skips_erased = true`.
5. Record the target, commit, file hash, operator, result and time outside customer logs. Do not add
   rows to `drizzle.__drizzle_migrations`.

To roll back, re-apply the prior definitions of `public.valo_note_library_edition()` and
`public.valo_note_reviewed_edition()` from `lib/db/drizzle/20261126014911_order_access_rule_guards.sql`.
