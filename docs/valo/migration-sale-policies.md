# Applying the sale policy migrations to the development database

Two migrations add Valo's refund policy ([live payments](../architecture/live-payments.md), slice 2c). They
come after the VAT migrations (`20261129184016_vat_included_guards`, [their note](migration-vat-included.md))
in the journal, and apply in the journal's order. They have not been applied to the Replit development
database yet.

- **`20261129201736_sale_policies`** creates the table `valo_sale_policies`: each version of a sale policy, of
  which there was one when this migration was written, `refunds` (`20261215075933_dec15_dispute_policy_and_hotpath_indexes`
  later also allows `dispute`), with its label, its words, their SHA-256, the approval's reference and
  when it starts and ends. It names its indexes and checks as the schema does:
  `valo_sale_policies_open_unique` (at most one version of a policy has no end),
  `valo_sale_policies_version_unique` (a label is used once), and the checks
  `valo_sale_policies_policy_check`, `valo_sale_policies_version_check` (2 to 63 small letters, digits, dots or
  hyphens, never starting with `test-` and never `legacy-unconfirmed`), `valo_sale_policies_words_check` (20 to
  20,000 characters), `valo_sale_policies_words_sha256_check` (the SHA-256 of the words),
  `valo_sale_policies_approval_reference_check` and `valo_sale_policies_check` (a version ends after it
  starts). The table starts empty. The service role takes its rights on it from the default privileges of the
  service login migration (`20261128233056_service_login`); the customer requests' scoped role gets none.
- **`20261129201744_sale_policy_guards`** adds the table's guards: `valo_sale_policy_versioned()` and its
  trigger `valo_sale_policies_versioned`, by which a version never changes in place, is never removed and is
  closed once, from now or later; `valo_sale_policies_no_truncate`; and `valo_sale_policies_digest`, which keeps
  the table's history digest (ADM-009) from its first row. It adds `valo_sale_policy(text)`, which returns the
  version of a policy in effect now, its label, its words and their checksum, and nothing else, and grants it
  to `valo_workspace_scope` alone, as `lib/db/scripts/workspace-row-security.mjs` lists it. It changes no row.

**The application code depends on these migrations for refunds and purchases.** It reads the version in effect
whenever it shows a customer's purchases or finance's refund queue, whenever a customer asks for a refund and
whenever finance decides one, and the owner's refund policy screen reads and writes the table. Until both
migrations are applied, those requests fail with a database error. Apply the migrations before the code, or
together with it.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the VAT migrations and has no sale policies yet:
   - `SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public' AND column_name =
     'vat_basis_points'` is 3;
   - `SELECT to_regclass('public.valo_sale_policies')` is null;
   - `SELECT array_agg(name ORDER BY name) FROM valo_history_digest_mismatches() AS name` is null.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply each file inside a transaction of its own, in this order, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129201736_sale_policies.sql
   ```

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129201744_sale_policy_guards.sql
   ```

4. Check that these return what follows:
   - `SELECT count(*) FROM valo_sale_policies` is 0;
   - `SELECT count(*) FROM valo_sale_policy('refunds')` is 0: no version is in effect, and a live order's
     refund waits for one;
   - `SELECT has_function_privilege('valo_workspace_scope', 'valo_sale_policy(text)', 'EXECUTE')` is true,
     and `SELECT has_table_privilege('valo_workspace_scope', 'valo_sale_policies', 'SELECT')` is false;
   - `SELECT array_agg(tgname ORDER BY tgname) FROM pg_trigger WHERE tgrelid =
     'public.valo_sale_policies'::regclass AND NOT tgisinternal` is
     `{valo_sale_policies_digest,valo_sale_policies_no_truncate,valo_sale_policies_versioned}`;
   - `node lib/db/scripts/workspace-row-security.mjs` reports no gaps;
   - `SELECT array_agg(name ORDER BY name) FROM valo_history_digest_mismatches() AS name` is null again.
5. Record the target, commit, file hashes, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back while the table is still empty, drop `valo_sale_policy(text)`, the table, with its triggers, and
`valo_sale_policy_versioned()`, in one transaction: an empty table has no digest rows. Once the owner has
recorded a version of the refund policy, or a customer has asked for a live refund under one, a rollback loses
the policy a request was asked under, and its digest rows stay: restore the backup instead.
