# Applying the drafting allowance migrations to the development database

Two migrations add the ledger of decision 0021's standing daily allowance for customers' drafting
([the design](../architecture/drafting-allowance.md)). They need the payment lists migration
(`20261127231133_payment_lists`) first, and apply in the journal's order. They have not been applied to
the Replit development database yet. Neither records an amount: until the owner records one, no
customer request reaches a model.

- **`20261128174121_drafting_allowance`** adds one empty table, `valo_drafting_attempts`: a row for each
  time a customer's own request asks the model, with its draft, its attempt (1 or 2), its UTC day, its
  input bound, its reservation and, once its receipt arrives, its charge, its status, the setting it was
  reserved under and the provider's response identifier. Its checks are named
  `valo_drafting_attempts_attempt_check`, `_status_check`, `_input_bound_check`, `_reserved_check`,
  `_receipt_check`, `_settled_check` and `_finished_check`, and its indexes
  `valo_drafting_attempts_draft_attempt_unique`, `_response_unique` and `_day_idx`. It names no
  workspace, has no row-level policy and grants nothing: a customer's request reaches it only through the
  functions below. The same migration replaces the commercial settings' check
  (`valo_commercial_settings_value_check`) with one that also takes the owner's daily spending,
  `drafting_daily_spend`, as a whole number of US cents from nought to 2,000, and refuses it otherwise.
  It changes no row.
- **`20261128174123_drafting_allowance_functions`** adds seven functions. The customer's role may call
  four: `valo_drafting_reserve(uuid, integer, integer)`, `valo_drafting_settle(uuid, text, text,
  integer, integer)`, `valo_drafting_unknown(uuid)` and `valo_drafting_spend_today()`. It may call none of
  the three helpers, `valo_drafting_cost(bigint, bigint)`, `valo_drafting_setting()` and
  `valo_drafting_committed(date)`. It changes no row.

**The application code depends on these migrations for the drafting assistant.** A customer's request in
its workspace's database scope, without an operator command's approved package, reads the day's totals
through `valo_drafting_spend_today()` before it reserves a draft and when the editor reads what the
assistant can do. Until both are applied, asking the assistant for a draft, and reading its usage, fail
with a database error. The independent manual editor, the documents and every other route work as before.
Apply the migrations before the code, or together with it.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the payment lists migration and has no ledger yet:
   `SELECT to_regclass('public.valo_payment_lists')` is not null, and
   `SELECT to_regclass('public.valo_drafting_attempts')` is null.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply each file inside a transaction of its own, in this order, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261128174121_drafting_allowance.sql
   ```

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261128174123_drafting_allowance_functions.sql
   ```

4. Check that these return what follows:
   - `SELECT count(*) FROM valo_drafting_attempts` is 0.
   - `SELECT has_table_privilege('valo_workspace_scope', 'valo_drafting_attempts', 'SELECT')` is false.
   - `SELECT has_function_privilege('valo_workspace_scope', 'valo_drafting_spend_today()', 'EXECUTE')`
     and the same for `'valo_drafting_reserve(uuid,integer,integer)'`,
     `'valo_drafting_settle(uuid,text,text,integer,integer)'` and `'valo_drafting_unknown(uuid)'` are true.
   - `SELECT has_function_privilege('valo_workspace_scope', 'valo_drafting_cost(bigint,bigint)', 'EXECUTE')`,
     and the same for `'valo_drafting_setting()'` and `'valo_drafting_committed(date)'`, are false.
   - `SELECT count(*) FROM valo_commercial_settings WHERE key = 'drafting_daily_spend'` is 0. Nothing here
     records an amount; only the owner does.
5. Record the target, commit, file hashes, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.

To roll back while no attempt and no daily spending has been recorded, drop the seven functions and the
table, and put back the commercial settings' check as `20261126014905_order_access_rule` set it (the last
migration before these to replace it), in one transaction. Once an attempt or a daily spending is
recorded, keep the migrations and pause the drafting assistant instead.
