# Live payments runbook

How production starts taking real payments, and how it stops ([design](../architecture/live-payments.md), slice 3).
None of it has been done. Live payments stay shut until the owner approves the exact text of the
[live payments checklist](live-payments-checklist.md): until then `LIVE_PAYMENTS_APPROVAL`
(`lib/valo-core/src/live-payments-approval.ts`) is null, no process takes a real payment, and every step below is
refused. Each step moves real money or the keys to it: the operator takes it only with the owner's go-ahead, and the
owner confirms each of the checklist's eight items first.

Development and staging take Paystack's test payments only, and never a live one. Nothing here changes them.

## What you need first

- **A launched production**, under the [launch checklist](launch-checklist.md)'s own approval, on the build the
  owner approved ([the launch change](../architecture/launch-change.md)).
- **A build that holds the approval of live payments**: the day and the SHA-256 of the checklist's exact text, as
  `sha256sum docs/valo/live-payments-checklist.md` prints it. A test refuses any other hash, so a checklist changed
  since needs the owner's approval again.
- **Two people**: the operator, and a second person who reads back what the operator sets in Paystack's dashboard
  and in production's secret store (checklist item 4). Neither reads a secret aloud or writes it down; each compares
  what they see with the other's.
- **The migration's own login** (`VALO_MIGRATION_DATABASE_URL`) for the two commands below, which only that login
  can run. Each runs as `node artifacts/api-server/dist/production-bootstrap.mjs <option>` in production's own
  configuration, in a transaction of its own, and prints what it did, or the reason it refused.

## 1. The merchant (checklist item 2)

The owner confirms in Paystack's dashboard that Valo's business is verified for live payments and that its
settlement account is Valo's. Nothing in Valo checks this.

## 2. The keys (checklist items 3 and 5)

Set these in production's secret store, never in the repository, a file, a log or a message:

| Setting | Value | If it is missing or wrong |
| --- | --- | --- |
| `PAYSTACK_SECRET_KEY` | Paystack's live secret key (`sk_live_…`) | Start-up refuses live payments with any other key (`LIVE_PAYMENTS_KEY_REQUIRED`), and any key that is neither a test key nor a live one (`PAYMENT_KEY_INVALID`). |
| `VALO_LIVE_PAYMENTS` | `approved-live-payments` | Without it, live payments stay switched off. Start-up refuses any other value, and this one on a build without the approval (`LIVE_PAYMENTS_APPROVAL_REQUIRED`); staging refuses the setting (`STAGING_CARRIES_PRODUCTION_SETTING`). |
| `VALO_BUSINESS_NAME`, `VALO_BUSINESS_REGISTRATION`, `VALO_BUSINESS_ADDRESS`, `VALO_BUSINESS_CONTACT` | The name Valo's business is registered under, its registered number, one line of its address, and an email address or telephone number, each one line | Start-up refuses live payments without all four (`LIVE_PAYMENTS_BUSINESS_DETAILS_REQUIRED`). |
| `VALO_SANDBOX_CHECKOUT_ENABLED`, `VALO_SANDBOX_REFUNDS_ENABLED`, `VALO_SANDBOX_DISPUTES_ENABLED`, `VALO_CUSTOMER_AI_ENABLED` | `false`, each, as for the launch | Start-up refuses production with any other value (`PRODUCTION_REHEARSAL_EFFECTS_MUST_BE_DISABLED`). |

Valo never asks for or stores a card number, a security code or any payment credential: the customer pays on
Paystack's own page, and the secret key is the only Paystack credential Valo holds.

Production's database records the payment mode its configuration names, and the API and the worker refuse a
configuration that names another (`PRODUCTION_PAYMENT_MODE_MISMATCH`). With the API and the worker stopped, record
the live key's mode before they start again:

```sh
VALO_IDENTITY_KEYS_RECORD=approved-rehearsal-keys \
  node artifacts/api-server/dist/production-bootstrap.mjs --record-rehearsal-keys
```

It writes the sign-in instance and the payment mode the configuration names, and nothing else, and can be run
again after any later change of key. It refuses another database than this configuration's
(`ENVIRONMENT_DATABASE_REQUIRED`) and runs only with its own word (`EXPLICIT_IDENTITY_KEYS_RECORD_REQUIRED`).

## 3. The webhook (checklist item 4)

Paystack tells Valo of payments, refunds and disputes at production's own address,
`https://<production's site>/api/webhooks/paystack`. Valo takes an event only as a report to check: it asks
Paystack about the transaction on the server before anything is granted, and an event about another payment mode's
records is never used.

1. In Paystack's live dashboard, set the webhook address to production's own, and choose its signature mode.
2. In production's secret store, set `PAYSTACK_WEBHOOK_MODE` to that mode:
   - `timestamped`, with `PAYSTACK_WEBHOOK_SECRET` set to the webhook's secret (`whsec_…`; a comma-separated list
     while one is being replaced, as [secret rotation](secret-rotation.md) describes). The signature is read from
     the `paystack-signature` header, and an event signed more than five minutes before or after Valo's clock is
     refused.
   - `legacy`: the signature is read from the `x-paystack-signature` header and checked with the live secret key.
3. The second person reads back the address in the dashboard and the mode, and compares the secret in the
   dashboard with the one in the secret store, character for character, without either saying it aloud.
4. Restart the API. While live payments are switched off the address answers 503 (`The Paystack webhook is not
   enabled.`), and while the mode or its secret is not set, 503 too; an event with a signature that does not match
   is refused with 401 and counted for the security alerts.

## 4. The payment jobs

The worker checks each payment, refund and dispute event with Paystack, follows refunds and disputes, and makes the
day's reconciliation, each as a job of its own on its schedule. A launch on a build that already holds the
approval of live payments schedules them itself. Otherwise, once, on the first build that holds it, with the worker
stopped:

```sh
VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs \
  node artifacts/api-server/dist/production-bootstrap.mjs --schedule-live-payments
```

It adds the schedules the queue does not hold yet, of the payment events, refunds, disputes, answers to disputes and
the daily reconciliation, and only on this configuration's launched database (`LAUNCHED_DATABASE_REQUIRED`). It
refuses a build without both approvals (`LIVE_PAYMENTS_APPROVAL_REQUIRED`) and runs only with its own word
(`EXPLICIT_PAYMENT_JOBS_SCHEDULE_REQUIRED`). From that build on the worker expects the schedules, and does no work
without them (`WORKER_SCHEDULES_MISSING`). Then start the worker.

## 5. The first payment (checklist item 8)

The owner, signed in with their own account, buys one premium template on sale, pays on Paystack's live page, comes
back, and checks that:

- the purchases screen shows the order as paid, its receipt names Valo's business and says what it is not, and
  says nothing of a test;
- the order is listed in finance's area, and the next day's reconciliation shows it matched, with no difference;
- the refund the owner then asks for, under the version of Valo's refund policy in effect, is approved by a member
  of finance, reaches the owner's account at Paystack, and is shown on the purchases screen.

Any difference stops the opening: switch live payments off (below) and follow the payment runbook in
[operating runbooks](operating-runbooks.md).

## Switching live payments off

Remove `VALO_LIVE_PAYMENTS`, or leave it empty, and restart the API and the worker: start-up refuses any other value.
Then:

- no new payment page is offered, and neither is one made earlier for an order: checkout answers that payments are
  not open, the purchases screen says so in a notice, and a live order's card offers no payment and no status check;
- Paystack is asked nothing: a status check is refused in the same words, and the webhook answers 503 and records
  no event;
- the payment jobs stay scheduled, and ask Paystack nothing while payments are off;
- orders, receipts, purchases and their downloads stay as they were.

To stop only new orders and payments for a while, as in an incident, pause checkout instead (`/staff`, System area,
service safety pauses): purchases already made stay available ([incident procedure](incident-procedure.md)).

## Going back to an earlier build

A build that does not hold the approval of live payments does not expect the payment jobs' schedules, and its
worker refuses to work while they are there (`WORKER_SCHEDULES_UNEXPECTED`), exports and every other job with them.
Switching live payments off is usually enough, and needs none of this. If production must go back to such a build,
first switch live payments off, stop the worker, and take the schedules off on the build that holds the approval:

```sh
VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs-removal \
  node artifacts/api-server/dist/production-bootstrap.mjs --unschedule-live-payments
```

It takes off the payment jobs' schedules and no other, only on this configuration's launched database
(`LAUNCHED_DATABASE_REQUIRED`), and runs only with its own word (`EXPLICIT_PAYMENT_JOBS_REMOVAL_REQUIRED`). Then
deploy the earlier build as [release and rollback](release-and-rollback.md) describes. Coming forward again to a
build that holds the approval, add them again with `--schedule-live-payments` before its worker starts.
