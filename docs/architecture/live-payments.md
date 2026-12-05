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
process in CI is a launched production with the approval, so none takes a live payment. The receipt's seller
(slice 2a) is checked in the receipt's document, in a rendered PDF read back by an independent reader, in the
message the stand-in sender is handed, and in start-up's refusal of live payments without the details.

## The receipt and refunds (slice 2)

In three parts, each behind the same approval as slice 1.

### 2a. Valo's business details on the receipt (PAY-009), built

- Four settings, in the server's secret store and never in the repository: `VALO_BUSINESS_NAME`, the name the
  business is registered under; `VALO_BUSINESS_REGISTRATION`, its registered number; `VALO_BUSINESS_ADDRESS`,
  one line of its address; and `VALO_BUSINESS_CONTACT`, an email address or a telephone number. They are read
  together (`businessDetails`): all four, each one line of 2 to 200 printable characters, or none.
- With them, a receipt names its seller: the PDF's issuer is the business's name, and its first line says "Sold by
  <name>, registered number <number>, <address>. Contact: <contact>." The receipt's message names the seller in
  the same words but for the contact, since a message holds no address of any kind; the receipt it points to
  gives the contact. Without them, a receipt is as it was: Valo is its issuer and no seller is named.
- Start-up refuses `VALO_LIVE_PAYMENTS` without all four (`LIVE_PAYMENTS_BUSINESS_DETAILS_REQUIRED`), so no live
  receipt is made without them. Test payments do not need them.

### 2b. The VAT a price includes (PAY-009), built

- Each price and bundle version records, beside its tax words, the VAT its amount includes, in basis points:
  nought when it includes none, as every price recorded before it does, up to 10,000
  (`20261129183836_vat_included`). It is one of the terms, which the price book's guards keep as written,
  since they compare every column but the end; the migration starts the prices' and bundles' history
  digests again from their rows.
- An order copies it from the price or the bundle version it is made from. The price book's guard refuses
  an order whose VAT is not its offer's, as it refuses another amount or line, and the order's terms guard
  keeps it; a price carried to the template's next edition carries its VAT too
  (`20261129184016_vat_included_guards`).
- The owner's price and bundle screens, and the price-recording command (`--vat`), take it as a percentage
  from 0 to 100 with up to two decimals, and always ask for it, 0 when the amount includes none. It is part
  of the terms' checksum, and the confirmation names it with the VAT it makes of the amount.
- When it is more than nought, the receipt and the order card show the rate, the VAT included and the
  amount without it, worked out once in kobo on the server from the order's amount and its rate, half a
  kobo up. The receipt still says it is Valo's receipt, not an official tax invoice; whether Valo must
  issue one, and at what rate a price includes VAT, is the owner's to confirm with their accountant, in
  the checklist. Nothing here chooses a rate.
- The previous release still runs on this schema: its prices and orders name no rate, and take nought. An
  order it makes from a price or a bundle version that includes VAT is refused, rather than sold with a
  receipt that leaves the VAT out.

### 2c. Valo's refund policy (PAY-008, PAY-009), built

- Valo's refund policy is a sale policy of its own (`valo_sale_policies`, the policy `refunds`;
  `20261129201736_sale_policies`), not a commercial setting: each version's label, its words, from 20 to 20,000
  characters, and their SHA-256, which the database checks against the words, the approval's reference, and
  when the version starts and ends. A label is never used twice, and never starts with `test-`, as the test
  policy's own label does.
- The development owner, recently verified, records a version on the owner's screen after a preview of its
  exact terms and their checksum, as for prices; the owner's own sign-in is the approval's author. A new version
  closes the open one when it starts, and none changes in place or is removed (`20261129201744_sale_policy_guards`).
  The table keeps a history digest (ADM-009). A customer request reads the version in effect only through
  `valo_sale_policy`, which returns its label, its words and their checksum, and nothing else.
- A live order's card shows the version in effect, its words and a box to accept them. The request names the
  version accepted, and the server takes it only while that version is in effect, holding it as checkout holds
  the access rule, so that a version being recorded waits for the request or the request for it; the request
  records the version. A request refused because the version changed since the customer read it leaves
  nothing written; the card then reads the version now in effect and asks for it to be accepted. Until a
  version is recorded, a live order's refund is not asked for, as in slice 1 (`LIVE_REFUNDS_WAIT`). A test
  order's refund stays under the test policy (`test-refund-v1`), in development and staging only, and names it.
- Finance approves a live order's refund only under a recorded version of Valo's refund policy, and a test
  order's only under the test policy. The queue names each request's version, and shows the test policy where
  test payments are taken and, in a launched production, the version in effect or that none is yet; the
  button says "Authorize test refund" where test payments are taken and "Authorize refund" in a launched
  production.
- The policy's words are the owner's to write, and their legal read is the checklist's; nothing here writes them.
  Like a price, a version reaches a launched production only by the owner's decision on how content reaches it.

## The runbook (slice 3)

[docs/valo/live-payments-runbook.md](../valo/live-payments-runbook.md): the live merchant; the keys in the secret
store and never in the repository; the webhook's address (`https://<site>/api/webhooks/paystack`) set in Paystack's
live dashboard, its signature mode and secret, each read back and compared by a second person; recording the live
key on the database; scheduling the payment jobs; the first real purchase and refund, by the owner; and switching
live payments off again.

- **No payment page while payments are off.** Checkout offered an order the Paystack page made for it before, even
  with payments switched off, where a payment could be taken that nothing would check. It now refuses while
  payments are not switched on with their key, a stored page as well as a new one; the order keeps its page and is
  offered it again once they are on. The refusal, and any request that would ask Paystack while payments are off,
  is in the words of the orders' mode (`paymentsClosed`): test mode's where test payments are taken, and in a
  launched production words that name no test.
- **The purchases screen says so.** In a launched production while live payments are not on, the purchases screen
  shows the server's words in a notice, and a live order's card offers no payment page and no status check, which
  would only be refused, and says why.
- **Going back to an earlier build.** A build without the approval of live payments refuses the payment jobs'
  schedules (`WORKER_SCHEDULES_UNEXPECTED`). `production-bootstrap --unschedule-live-payments`, with its own word
  (`VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs-removal`), takes them off a launched production's database
  again, and no other schedule; `--schedule-live-payments` adds them back.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The approval and the checklist; the capability; the mode, its keys, domains and webhook; the words by mode; the requests R1 allows; the payment jobs' schedules | Built, behind the owner's approval |
| 2a | The receipt's seller: Valo's business details, and start-up's refusal of live payments without them | Built, behind the owner's approval |
| 2b | The VAT a price includes, on the order and the receipt | Built |
| 2c | Valo's refund policy, and live orders' refunds under it | Built, behind the owner's approval |
| 3 | The runbook; no payment page while payments are off; the payment jobs' schedules taken off again | Built, behind the owner's approval |
