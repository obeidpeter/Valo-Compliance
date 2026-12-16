# Valo business workspace and public start pages

## Scope

People can try a fictional sale, explore a task or industry, compare free and premium editions, check which topics are available, look up terms and read published change notes. The public examples use illustrative content only. A report opens the existing support form with a public slug. Nothing is submitted until the visitor chooses to submit it.

Sales and contacts is a signed-in record book for the business's own transactions. It never initiates a provider payment, verifies a bank transfer, delivers a message or creates a Valo purchase or download right. The customer chooses whether to copy a reminder and send it separately. Work on a test site must use fictional records.

- Start with a customer, optionally save products or services, then prepare a quotation or invoice. The amounts and names are copied into each sale. Updating a saved price leaves earlier amounts intact.
- Mark a quotation sent, record its actual outcome, and convert an accepted quotation once. Only sent invoices contribute to balances. Payment entries reduce the balance. Reverse errors with a reason. A receipt documents the recorded payment.
- The sales record remains the basis of totals and statements. Opening a draft copies the chosen details into an independently editable document. Subsequent edits do not rewrite an invoice, quotation or payment. Sales drafts open with Valo's questions. Complete missing business details and review the amounts before requesting a finished file. The receipt needs its own issue date, payment method and explicit acknowledgement. Copying a guided receipt keeps the parties and clears the payment details. Copies and conversions leave the typed sign-off blank.
- The summary groups sales by invoice issue month and receipts by payment month in Lagos. Unpaid and overdue balances span all months. Voided invoices and reversed payments are excluded. A statement includes the opening balance for the selected period.
- The browser rasterises the optional logo into 72 × 72 RGB pixels before saving. The original image and metadata stay off the server. Document exports include the saved appearance. With the Autoscale worker paused, the API makes Word files and PDFs directly. Print preview and the browser’s Save as PDF option remain available too.
- Checker questions and answers depend on the rules released in that environment. This release makes no rule, source or publishing decision. A calendar date appears only after confirmation and completion removes it from the open view.

## Before any environment upgrade

The sales book's migrations are `20261215094002_business_records`, which follows `20261215075933_dec15_dispute_policy_and_hotpath_indexes`, and `20261216070304_dec16_page_timings_and_sales_indexes`, which adds two indexes on the book and a unique index that allows at most one stationery record per workspace. Inspect the actual database and migrations on the selected host. Confirm the immediately preceding schema, workspace policies and service logins. Rehearse with an isolated restore and take a fresh verified recovery point. Follow [the migration plan](phase1-migration-plan.md) and [release and rollback](release-and-rollback.md).

1. Keep checkout, external sends and the worker in their previously agreed state. Keep the application out of maintenance writes during the upgrade. Never copy test or personal records into a public launch.
2. On a tracked database use the approved migrator with its migration identity. For a pre-existing unjournalled development database apply only missing, individually verified files in sequence as prescribed by the plan. Do not manufacture journal rows. Apply the database change before switching the API and web versions together.
3. Check that the new table is empty, its workspace and service row policies are enabled and its only workspace grants are SELECT, INSERT and UPDATE. Verify that two independent test workspaces can use identical invoice references without seeing or modifying each other's data.
4. Exercise a quotation, conversion, partial payment, reversal, editable invoice and receipt, a statement, the dashboard totals and a fresh sign-in. Verify a stale write is refused. Check a customer data export, erasure and recovery replay on disposable data. Make sure neither a premium file nor a template entitlement can be obtained from a sales record.
5. Before real use, review the processing inventory and retention for these new records and the approved notice and launch decisions. The record book is initially limited to 3,000 rows and 6 MiB per workspace. Browser lists show 12 results at a time and search the complete book. Test larger workloads before increasing either limit.

## Back out

If the migration fails, stop and verify the previous schema and row counts. Before any new writes the previous application can be put back on the expanded schema. Keep the migration in place. Use the current release's schema and grant checks. A previous release knows neither the new table nor the new revision format.

After the first write, pause edits and keep the current reader, privacy export, erasure and recovery code available. Do not have the older release process affected workspace data, generate exports or replay erasures. Prefer a forward fix. If restore is required, rehearse it on another host, preserve later writes and apply the erasure replay controls before enabling access. Do not drop the table or discard newer revisions as a rollback shortcut.

## Repeatable verification

Run the repository checks with the locked toolchain, including `pnpm test`, `pnpm test:db`, the browser groups in the foundation workflow and the previous release check. The sales planner tests exercise exact kobo arithmetic, invalid transitions and duplicate submissions. The PostgreSQL integration test uses synthetic identities under workspace scope. The tenant test also sends foreign IDs through the HTTP API. The public examples use a synthetic catalogue. The sales screen tests use an isolated in-memory API. The additional `pnpm --filter @workspace/api-server test:valo-sales-journey-db` test uses two independent browser sessions with a synthetic identity, the real API and disposable local PostgreSQL. It verifies the invoice balance, receipt link, heading and typed sign-off across sessions. It checks the incomplete draft warning on a phone and reads the finished Word download and the browser’s A4 printout with the worker paused. Build the website first. No real provider or live payment is required.
