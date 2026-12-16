# Live payments checklist

The owner turns on live payments by approving this file's exact text ([live payments](../architecture/live-payments.md)).
Until then `LIVE_PAYMENTS_APPROVAL` (`lib/valo-core/src/live-payments-approval.ts`) is null, and no process takes a
real payment. The approval records the day and this file's SHA-256, as `sha256sum docs/valo/live-payments-checklist.md`
prints it; a test refuses any other hash, so a change to this file needs the owner's approval again. It applies only
to a launched production: development and staging take Paystack's test payments only, and never a live one.

## What live payments open, in a launched production only

- Checkout in Paystack's live mode, with a live key (`sk_live_`) and `VALO_LIVE_PAYMENTS=approved-live-payments`:
  real money for the premium templates and bundles on sale, at the prices the owner recorded.
- Paystack's answers and events, taken only when they are about live transactions: a test transaction never
  settles a live order, nor a live one a test order.
- Answers to disputes against real money, each by a member of finance with a fresh second factor and a reason, as
  in test mode.
- The payment jobs: the payment events, refunds, disputes, answers to disputes and the daily reconciliation. A
  launch on a build that holds this approval schedules them; otherwise `production-bootstrap
  --schedule-live-payments` does, once, on the first build that holds it.
- The purchases screen, receipts and their messages without the words of test mode.

## What stays shut

- Recurring subscriptions, wallets, split settlements, transfers and provider collections (PAY-010): Valo asks
  Paystack for nothing but a checkout, a transaction's verification, the day's list of payments, refunds and
  disputes, and refuses any other request before it is sent.
- Test payments in production.
- Refunds of live orders, until Valo's own refund policy is recorded: until then a live order's refund is not asked
  for on the purchases screen, which says to contact support about it. Once a version is in effect, a live order's
  refund is asked for under it, and finance approves one only under a version the owner recorded.
- Emails: receipts and refund notices wait in the outbox until the owner approves live email
  ([live email checklist](live-email-checklist.md)).

## What the owner confirms first

1. The launch: production is launched, under the launch checklist's own approval.
2. The merchant: Paystack's live business is verified, and its settlement account is Valo's.
3. The keys: the live secret key is in production's secret store, never in the repository, and recorded on
   production's database (`production-bootstrap --record-rehearsal-keys`).
4. The webhook: its address in Paystack's live dashboard is production's `/api/webhooks/paystack`, its signature
   mode and secret are set in production's secret store, and a second person has read both back.
5. The receipt: Valo's business details are set in production's secret store (the four `VALO_BUSINESS_`
   settings), the tax treatment of each price on sale and the VAT it includes are recorded, as the owner's
   accountant has confirmed them, and a receipt has been read.
6. The terms: the terms of sale, the refund policy and the licence text have had their legal read, and the version
   of the refund policy in effect is in the words that had it.
7. The privacy notice: its words on payments say that Paystack takes real payments and how long their records
   are kept, in a version the privacy owner has approved; until then they say payments run in test mode only.
8. The first payment: a first real purchase and its refund, made by the owner and read on the purchases screen,
   in finance's area and in the day's reconciliation.
