# Applying the support emails migration to the development database

One migration adds the emails support sends that belong to no workspace
([messages](../architecture/messages.md), slices 4b and 4c): a reply by email to someone who could not sign in,
and the daily message to each member of support staff counting the enquiries waiting. It comes after the sale
policy migrations (`20261129201744_sale_policy_guards`, [their note](migration-sale-policies.md)) in the journal,
and applies in the journal's order. It has not been applied to the Replit development database yet.

- **`20261129231127_support_emails`** creates the table `valo_support_emails`: one row for each support email,
  of one of two kinds, each with a shape of its own, so that no later migration has to drop one of its checks:
  - `access_reply`, a reply sent by email: the support case it was sent on (`case_id`, removed with its case)
    and the staff message that holds its words (`support_message_id`, one email for each message, removed with
    its message);
  - `support_digest`, the daily message to a member of support staff: their identity
    (`recipient_identity_id`) and the Lagos day it is for (`day`), one for each member a day.

  Both have the same states, attempts, lease and sender's reference as a message in `valo_messages`, with what
  the email service last reported. A row keeps no words, no count and no address. It names its constraints and
  indexes as the schema does: `valo_support_emails_support_message_id_unique`, the checks
  `valo_support_email_shape` and `valo_support_email_state`, the foreign keys
  `valo_support_emails_case_id_valo_support_cases_id_fk` and
  `valo_support_emails_support_message_id_valo_support_messages_id_fk`, the indexes
  `valo_support_email_dispatch_idx`, `valo_support_email_case_idx` and `valo_support_email_provider_idx`, and
  the unique index `valo_support_email_digest_day`, on a daily message's member and day. It turns on row
  security with two policies: `valo_workspace_scope`, through the support case, which no row passes, since a
  request from someone who could not sign in has no workspace and a daily message has no case, and
  `valo_service`. The service role takes its rights on the table from the default privileges of the service
  login migration (`20261128233056_service_login`); the customer requests' scoped role gets none. The table
  starts empty, and the migration changes no row.

**What works without it.** Everything works as before, no reply is emailed and no daily message is owed: the
staff action that would send a reply answers that it cannot from this database, with nothing written, and the
worker's messages task owes and offers no support email. But two of the operational readings, of messages waiting past their time and of messages that
failed in the last day, now count this table's rows too: until the migration is applied, those two readings
cannot be taken, and each raises the alert of a reading that could not be taken. Apply the migration before the
code, or together with it.

**Replies by email stay off whatever the database holds** until the owner sets `VALO_ACCESS_REPLIES` to
`allowed`. Once the table is there, the daily message to support staff is owed from 08:00 Lagos time while an
enquiry waits, to the worker's sender. Nothing leaves Valo unless the owner sets one that sends real email,
the Resend sender, which reaches only the test recipient or the allowed domains outside production, and no
one in production until the owner approves live email.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md):

1. Confirm the database is at the sale policy migrations and has no support emails yet:
   - `SELECT to_regclass('public.valo_sale_policies') IS NOT NULL` is true, and
     `SELECT count(*) FROM pg_trigger WHERE tgname = 'valo_sale_policies_versioned'` is 1;
   - `SELECT to_regclass('public.valo_support_emails')` is null.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the file inside a transaction of its own, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261129231127_support_emails.sql
   ```

4. Check that these return what follows:
   - `SELECT count(*) FROM valo_support_emails` is 0;
   - `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.valo_support_emails'::regclass` is true, and
     `SELECT array_agg(policyname ORDER BY policyname) FROM pg_policies WHERE tablename = 'valo_support_emails'`
     is `{valo_service,valo_workspace_scope}`;
   - `SELECT has_table_privilege('valo_workspace_scope', 'valo_support_emails', 'SELECT')` is false, and
     `SELECT has_table_privilege('valo_service', 'valo_support_emails', 'INSERT')` is true;
   - `SELECT count(*) FROM pg_indexes WHERE indexname = 'valo_support_email_digest_day'` is 1;
   - `node lib/db/scripts/workspace-row-security.mjs` reports no gaps.
5. Record the target, commit, file hash, operator, result and time outside customer logs.
   Do not add rows to `drizzle.__drizzle_migrations`.
6. Start the API and the worker again.

To roll back while the table is still empty, drop it in one transaction. Once a reply has been sent by email,
dropping it loses how that reply stood, though the reply itself stays on its case, and a daily message already
sent that day could be owed again: restore the backup instead.
