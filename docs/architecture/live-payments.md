# Live payments, behind the owner's switch (PAY-002, PAY-009, PAY-010)

Design for the finishing plan's Phase 5 row "Live mode, behind the owner's switch". It is made under the owner's
delegation of 24 November. Nothing in it takes a real payment, calls Paystack or spends money: live mode is built,
and it stays refused until production is launched and the owner approves live payments. CI checks its decisions
with approvals made in the test; no request is made in live mode in CI, since the code holds no approval.

The plan's row: "The code accepts only a test key and Paystack's test domain, and its receipts and screens say
"test". Build live mode so that it is refused until production runs with the owner's recorded approval: wording
without "test", a tax amount as the owner's treatment requires, the webhook's address and secret in a runbook
(checked twice)."

The requirements: PAY-002 "Accept: Valo never stores card numbers, security codes or payment credentials; live
and test modes use isolated keys and data." PAY-009 "Accept: a generated business invoice is never confused with
proof of payment or an official government tax invoice." PAY-010 "Keep recurring subscriptions, wallets, split
settlements and provider collections off in R1."

## What there was

- **Test mode only.** A process took payments only where its profile had `test-payments` (development and
  staging), `VALO_SANDBOX_CHECKOUT_ENABLED` was `true` and the key started `sk_test_`. Every Paystack request went
  through `paystackAnswer`, which refused without them. A transaction Paystack verified, each one on its day's
  list, each refund and each dispute had to say `domain: "test"`. The webhook's legacy signature was taken only
  with an `sk_test_` key.
- **One mode a database.** The identity row records the payment mode its database was set up for, from the key's
  prefix (`paymentMode`: `test`, `live` or none), and start-up refuses a configuration whose mode differs
  (`*_PAYMENT_MODE_MISMATCH`, launch profiles slice 5).
- **The words said test.** The purchases screen, the order card, the receipt and its file, the purchase and
  refund messages and the contract all spoke of test mode.
- **Tax as words.** Each price and bundle version records the owner's tax treatment in words, which the order
  card and the receipt show. No tax amount is worked out.
- **Production had no payments.** The launch change gives production no payment capability.

## What live mode does (slice 1)

Only in a launched production, only once the owner's approval of live payments is in the code, and only with its
switch on.

1. **The approval.** `LIVE_PAYMENTS_APPROVAL` (`lib/valo-core/src/live-payments-approval.ts`) is null. Once given,
   it holds the day and the SHA-256 of the exact text of `docs/valo/live-payments-checklist.md`, which lists what
   live payments open, what stays shut and what the owner confirms first. Its type names what it approves, so the
   launch's approval never stands for it. A test fails unless it is null or names that file's own hash, and a
   second keeps it null; the repository rule `launch-approval` keeps it as it keeps the launch's (product code
   makes and passes no other, and each function that takes one, listed in `LIVE_PAYMENTS_APPROVAL_PARAMETERS`,
   defaults to the one in the code); and the project rules say only the owner's explicit, current approval of that
   text changes it.
2. **The capability.** The payment jobs (the provider's events, refunds, disputes, answers to disputes and the
   reconciliation) now need `payments`, which development and staging have, and which a launched production has
   only once the code holds the approval (`LIVE_PAYMENTS_CAPABILITIES`). `test-payments` stays development's and
   staging's alone, so no process has both modes. Live payments themselves are `livePayments`: a launched
   production whose code holds the approval.
3. **The mode.** `paymentsSwitchedOn` says which mode payments are switched on in, whatever the key: test, with
   `test-payments` and the sandbox switch; live, with `livePayments` and `VALO_LIVE_PAYMENTS=approved-live-payments`;
   otherwise none. `paymentsMode` says which mode a process takes payments in: that mode, with its key, `sk_test_`
   for test and `sk_live_` for live; otherwise none, and Paystack is asked nothing. `ordersMode` says which mode
   the process's orders are in: test wherever test payments are taken, live in production, whether live payments
   are on now or not. Where payments are taken they are in the orders' mode.
4. **Isolated keys and data (PAY-002).** Each request uses the mode's key. Every answer Paystack gives must name
   the mode's domain wherever it names one (`answerInMode`), so a test transaction never settles a live order nor a
   live one a test order; settling an order, matching a refund and matching or storing a dispute each check the
   domain against the orders' mode again. The schemas read either domain, and these checks refuse the other. The
   webhook takes events only while payments are switched on, in their mode, whether or not the key is set, since a
   timestamped signature is checked with the webhook's own secret; its legacy signature it takes only with that
   mode's key. Each event, and each payment the day's list finds, is keyed by the orders' mode. Start-up refuses
   `VALO_LIVE_PAYMENTS` anywhere but a launched production whose code holds the approval
   (`LIVE_PAYMENTS_APPROVAL_REQUIRED`), and without a live key (`LIVE_PAYMENTS_KEY_REQUIRED`); staging refuses it
   outright; the sandbox switches stay off in production. Start-up's payment-mode check stays, so the operator
   records the live key on production's database (`production-bootstrap --record-rehearsal-keys`) before live
   payments start.
5. **Only what R1 allows (PAY-010).** `paystackAnswer` takes only the requests Valo makes: a checkout, a
   transaction's verification, a day's list of successful payments, a refund and its look-up, and a dispute, an
   upload address for its evidence, the evidence and its answer. Any other request (subscriptions, plans,
   transfers, split payments, sub-accounts, saved cards and every other endpoint) is refused before it is sent,
   and a test pins the list.
6. **Words by mode (PAY-009).** A test order says it is one; a live order says nothing of a test, and its receipt
   still says it is not a customer-generated business invoice, a government receipt or an official tax invoice.
   The purchases answer says whether its orders are test ones (`ordersInTestMode`) and whether live payments are
   on; the purchases screen, the order card, its status, its receipt link and note, the payment concerns form and
   the notice on coming back from paying follow it. The receipt's PDF, its file name, its reference and the
   purchase and refund messages follow the orders' mode on the server. The staff screens, which no answer tells,
   read the site's own launch: only the launched site's orders are live. The public status says whether live
   payments are on. The privacy notice and the processing inventory still say payments run in test mode only,
   which stays true until the approval: their new words, and the notice's new version, are the privacy owner's to
   approve before live payments open, and the checklist says so.
7. **Refunds of live orders wait.** A refund moves real money, under Valo's own refund policy, which the owner has
   not written. Until slice 2 records it, a live order's refund is not asked for: the card shows a sentence saying
   to contact support, and the server refuses the request whatever is asked (`LIVE_REFUNDS_WAIT`). Answers to
   disputes are made as in test mode, by a member of finance with a fresh second factor and a reason.
8. **The payment jobs' schedules.** From the first build that holds both approvals, the worker expects the payment
   jobs' schedules and refuses to start without them (`WORKER_SCHEDULES_MISSING`). A launch on such a build
   schedules them itself; otherwise `production-bootstrap --schedule-live-payments`, with
   `VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs` and the worker stopped, adds the ones the queue lacks, on this
   configuration's launched database only. The jobs take no payment until live payments are switched on, and none
   once they are switched off: turning `VALO_LIVE_PAYMENTS` off needs no other change.

## What CI checks

The decisions are checked with approvals made in the test: the mode, the capability, start-up's refusals, the
schedule command, the approval's hash and the repository rule. Every Paystack answer's mode, the requests R1
allows and the legacy signature's key are checked through Paystack's own request against a stand-in, in test
mode. The live words are checked where they are made: the server's words for each mode, the order card and the
purchases screen in a browser with an answer that says its orders are live. Which words the server chooses, and
the refusal of a live order's refund, are checked in test mode, and the refusal under production's settings; no
process in CI is a launched production with the approval, so none takes a live payment.

## The receipt and refunds (slice 2)

- **Valo's business details** on the receipt and its messages: the owner's name for the business, its registered
  number, address and contact, from the server's settings. Live mode is refused until they are set.
- **The tax amount.** Each price and bundle version records, beside its words, the VAT its amount includes: none,
  or the owner's rate in basis points. The order's line keeps it, and the receipt shows the VAT included and the
  amount without it, worked out once in kobo. The receipt still says it is Valo's receipt, not an official tax
  invoice; whether a tax invoice is needed is the owner's to confirm with their accountant, in the checklist.
- **The refund policy.** Valo's own refund policy, recorded by the owner as a version of its own, which a live
  order's refund request accepts as a test order's accepts the test policy; finance's screen then says "Authorize
  refund" for it.

## The runbook (slice 3)

`docs/valo/runbooks/live-payments.md`: the live merchant; the keys in the secret store and never in the
repository; the webhook's address (`https://<site>/api/webhooks/paystack`) set in Paystack's live dashboard, its
signature mode and secret, each read back and compared by a second person; recording the live key on the
database; scheduling the payment jobs; the first real purchase and refund, by the owner; and turning live payments
off again.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The approval and the checklist; the capability; the mode, its keys, domains and webhook; the words by mode; the requests R1 allows; the payment jobs' schedules | Built, behind the owner's approval |
| 2 | The receipt: Valo's business details and the VAT it includes; the refund policy | Proposed |
| 3 | The runbook, and the records | Proposed |
