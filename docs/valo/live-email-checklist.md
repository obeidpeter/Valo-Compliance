# Live email checklist

The owner turns on live email in production by approving this file's exact text ([messages](../architecture/messages.md),
part 2). Until then `LIVE_EMAIL_APPROVAL` (`lib/valo-core/src/live-email-approval.ts`) is null, and production emails
no one. The approval records the day and this file's SHA-256, as `sha256sum docs/valo/live-email-checklist.md` prints
it. A test refuses any other hash, so a change to this file needs the owner's approval again. It applies only to a
launched production. Development and staging never read it: there the Resend sender reaches only the addresses its
own settings allow. In development that is the test recipient or the allowed domains, and in staging only the
allowed domains, which staging must set.

## What live email opens, in a launched production only

- The Resend sender for the worker, while the worker runs, with `VALO_MESSAGE_SENDER=resend`,
  `VALO_LIVE_EMAIL=approved-live-email`, a key in `RESEND_API_KEY` and a sender address in `VALO_EMAIL_FROM`. Each
  message goes to its recipient's verified address, which the sender reads from the identity provider as it sends.
  If `VALO_EMAIL_ALLOWLIST_DOMAINS` is set, it still limits the sender to those domains. If it is not and
  `VALO_EMAIL_TEST_RECIPIENT` is, the sender reaches that one address and no other.
- The messages the outbox owes: a purchase's receipt, a processed refund's notice and a workspace's daily notice of
  changes. The daily message to the support role's members, while an enquiry waits.
- Delivery reports at `POST /api/webhooks/email`, signed with `VALO_EMAIL_WEBHOOK_SECRET`: delivered, delayed, sent
  back or marked as spam. A permanent bounce or a complaint stops optional messages to that address.

## What stays shut

- Task reminders: their own outbox sends only through the development mailer, in development.
- Marketing email: Valo sends none.
- Replies by email to someone who could not sign in, until the owner sets `VALO_ACCESS_REPLIES` to `allowed`.
- Opens and clicks: Valo keeps nothing of an open or a click.
- Sign-in and recovery email, which stays the identity provider's.

## What the owner confirms first

1. The launch: production is launched, under the launch checklist's own approval.
2. The sender: a domain Valo controls is verified with Resend, its SPF and DKIM records and a DMARC policy are
   published, and `VALO_EMAIL_FROM` is an address at that domain.
3. The key: a Resend key that can send and nothing more is in production's secret store, never in the repository.
4. The limits: `VALO_EMAIL_TEST_RECIPIENT` is not set in production, and `VALO_EMAIL_ALLOWLIST_DOMAINS` is set only
   if the owner means to limit who is emailed.
5. The webhook: Resend's webhook for production points at production's `/api/webhooks/email`, its signing secret is
   in production's secret store, and a second person has read both back.
6. The processor: Resend is in the processor review with its data processing terms, its subprocessors and the
   regions it uses, as the privacy owner has reviewed them.
7. The privacy notice: it says that Resend sends Valo's email and what it receives, in a version the privacy owner
   has approved.
8. The words: each message's words have been read and approved (messages, the owner's point 3).
9. The first message: a first receipt sent to the owner's own address, delivered, and its report recorded on the
   workspace's Messages page.
