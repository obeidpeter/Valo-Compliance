# Outside services, data and regions (OPS-006, PRV-002): draft for the privacy owner

**Status: draft, not approved.** This records what the code sends to each outside service and what
is known about where that service keeps it. No contract, data processing agreement, subprocessor
list, transfer assessment or region has been reviewed, confirmed or approved. Valo processes only
synthetic data, and it makes no claim that customer data stays in Nigeria or that any provider
retains nothing.

The requirements, verbatim:

- **OPS-006.** "Record actual hosting and processor regions before live data. Replit documentation
  describes US hosting by default and an enterprise EU request option; obtain the relevant transfer
  assessment and contracts." Accepted when there is "no claim that Nigerian customer data stays in
  Nigeria without proof."
- **PRV-002.** "Approve provider contracts, subprocessors, actual storage/processing regions and data
  settings before live data." Accepted with a "documented review covers Replit, identity, email,
  payments, AI and monitoring; no unverified 'zero retention' promise."

The processing inventory (`lib/valo-core/src/processing-inventory.ts`,
[its design](../architecture/processing-inventory.md)) names these services, by the names in the table
below, for each thing Valo processes. A test fails if it names a service this table does not list.

"Not verified" below means nobody has confirmed it against the provider's contract or account
settings. The specification's notes on sources S10 (Replit hosting geography) and S18 (OpenAI data
controls) say the same: reconfirm geography at procurement, and do not assume zero retention.

## Services

| Service | Kind | What the code sends it | Region | Retention | Contract |
| --- | --- | --- | --- | --- | --- |
| Replit | Hosting, development PostgreSQL, App Storage, secrets | The site runs on Replit and handles requests for the activities in the inventory. The development database and the production rehearsal database are on Replit. Private files use App Storage, which the code reaches through `storage.googleapis.com` (Google Cloud Storage). | Not verified. The specification notes default US hosting and an EU option on enterprise request (S10). | Not verified. The 35-day backup policy does not establish how long a provider keeps its own copies. | Not reviewed |
| Neon | PostgreSQL for public staging | Database records for the public test site, including test memberships, drafts, tasks, simulated orders, audit events, support and privacy requests. File contents in App Storage have a separate location. Use synthetic data only. | Not verified. Check the actual project, replicas and recovery copies. | Not verified. Confirm the restore window and what remains after deletion. | Not reviewed |
| Clerk | Identity | Sign-in and sign-up through Clerk's own pages and scripts; the API reads the user id, session and verified email. Browsers also connect to Clerk's image host (`img.clerk.com`), Clerk's bot/fraud protection host (`*.protect.clerk.com`), Clerk's browser SDK telemetry hosts (`clerk-telemetry.com` and `*.clerk-telemetry.com`) and Cloudflare's sign-up challenge (`challenges.cloudflare.com`), which the content security policy allows. | Not verified | Not verified | Not reviewed |
| Resend, through Replit Connectors | Email | Development test mail only: reminder text to the one configured test recipient, who must be the user's verified address. Each reminder holds its unsubscribe link, in its text and its headers: the link names the workspace and the reminder by Valo's own identifiers, and holds a keyed mark in place of the person's identifier. Real customer email is not sent. Resend can also tell Valo what became of that mail, at `POST /api/webhooks/email`: Valo keeps of each report its id, what it says, the mail's reference and its time. It keeps no address: from a report that mail came back for good or was marked as spam it reads the one address, keeps a keyed checksum of it, and stops optional mail to it. None has been received: the webhook is off until its signing secret is set. | Not verified | Not verified | Not reviewed |
| Resend, direct | Email | The Resend sender (`modules/messages/resend-sender.ts`, since the owner's pull request 386 of 16 December 2026) calls `api.resend.com` itself, with no connector, when the owner sets `VALO_MESSAGE_SENDER=resend`. It sends the outbox's messages (a purchase's receipt, a processed refund's notice and a workspace's daily notice of changes), the support role's daily message and, behind the owner's own switch, a reply to someone who could not sign in. For each it sends the recipient's verified address, or the address such a person typed, the sender address, the subject, the plain text, an optional message's unsubscribe headers and Valo's labels. Outside production it reaches only the test recipient or the allowed domains its settings name. In production it sends nothing until the owner approves live email ([live email checklist](live-email-checklist.md)), which the owner has not. Its delivery reports arrive at `POST /api/webhooks/email`, as for the connector's mail. | Not verified | Not verified | Not reviewed |
| Paystack | Payments (test mode; live mode only once the owner approves it) | At checkout: the order reference, amount in kobo, currency (NGN), the buyer's email, the return URL and the order and workspace ids. Refund and dispute requests by reference. Dispute evidence uploads go to a Paystack-issued upload address on `s3.eu-west-1.amazonaws.com` (AWS, Ireland), the only upload host the code allows. A live key is taken only in a launched production whose code holds the owner's approval of live payments ([live payments](../architecture/live-payments.md)), which none does today. | Not verified, apart from the upload host the code allows | Not verified | Not reviewed |
| OpenAI, through Replit AI Integrations | AI | When enabled: customer drafting requests carry the customer's own draft answers; editorial runs carry retained official source text and candidate content. Both run only inside an owner-approved finite allocation, and none is approved. Requests may set the provider's `store` field. | Not verified | Not verified. No zero-retention claim: S18 says retention differs by endpoint and account and must be assessed, which has not been done. | Not reviewed |
| Healthchecks.io | Monitoring | The development checks have used heartbeat pings to `hc-ping.com`. These send the status of a check and no customer data, counts, errors or request bodies. Production website monitoring and delivery still need verification. | Not verified | Not verified | Not reviewed |
| Backblaze B2 | Encrypted off-host backups | Development has used this service. Confirm each environment separately. A recovery bundle includes the database dump, private files, an index of their keys and recovery controls. The operator encrypts it with restic before transfer using `scripts/ops/recovery_archive.py`. Keep the recovery password apart from the archive and Replit. | Confirm the actual bucket region for each environment. | The owner approved 35 days on 20 November 2026. The operator must confirm removals through `backup_removal.py`. Verify coverage, removal and any copies the provider retains. | Not reviewed |
| GitHub | Source code and CI | The public repository (private from 1 to 2 December 2026) and CI runs on synthetic data. No customer data. | Not applicable | Not applicable | Public repository by owner decision of 16 November 2026, confirmed on 2 December 2026 |

The web app's fonts are served by the app itself, so no visitor request goes to a font provider.

## Before any live data

1. Obtain each provider's contract or data processing terms, subprocessor list and the regions of
   the resources actually provisioned, and record them here with their dates.
2. Assess transfers out of Nigeria for each provider against the applicable Nigerian data protection
   requirements; this repository does not make that assessment.
3. For the AI provider, record the endpoint-specific retention and the account's data settings, and
   state no retention period that has not been confirmed.
4. The privacy owner approves this document, or names what blocks approval.

A test (`scripts/src/valo/r1-boundaries.test.ts`) fails if the web app claims customer data stays in
Nigeria, or that a provider keeps no data, unless the sentence disclaims it, and if this document
stops covering hosting, identity, email, payments, AI and monitoring.
