# Operating runbooks — development baseline, not staffed-launch approval

Exact owner/action contracts remain in CTX-24/25 of the engineering register.
These are role assignments, **not named staffed responders or exercised drills**.
Business-hours support is proposed; no 24/7 human-support claim is authorised.
Each internal operational alert names its runbook and accountable roles from this table
(`ALERT_RUNBOOKS` in `artifacts/api-server/src/modules/operations/valo-operations.ts`); a test fails when
they differ.

For the four owner-signed development rules while the worker is paused, see
[daily PDF checks and their limits](development-rule-checks.md).

| Runbook | Accountable roles | Minimum response and proof still required |
|---|---|---|
| Site/database unavailable | Engineering lead | Confirm impact via health and request logs; freeze risky changes; communicate through a real configured channel; restore/rollback only through the approved platform path; verify identity, saved drafts and unaffected guidance. No live drill passed. More than 10 in 1,000 of the API's requests failing unexpectedly over ten minutes raises `REQUEST_FAILURES_DETECTED`, and 95 in 100 taking longer than a second raises `REQUEST_TIME_DETECTED` (NFR-003): find the routes in the request logs, which name each request's route but never its values. |
| Payment/entitlement failure | Finance + engineering | Disable checkout, preserve events, verify PSP server-side, reconcile reference/NGN integer-kobo amounts, repair exactly once through audited compensation, notify the buyer without collecting twice. Live payments are built and stay shut until the owner approves them; how they open, and how they are switched off again, is in the [live payments runbook](live-payments-runbook.md). Commerce runs in Paystack's test mode in development and staging, and no finance drill passed. In an hour, of every workspace together, more than fifty checkouts begun raise `CHECKOUTS_DETECTED`, more than a million naira `CHECKOUT_AMOUNT_DETECTED`, more than five refunds asked for `REFUNDS_DETECTED`, and more than a hundred thousand naira authorised `REFUND_AMOUNT_DETECTED`: look for one buyer or workspace behind them before anything is refunded or reversed. An order whose latest daily payment check found a difference raises `PAYMENT_DIFFERENCES_DETECTED`: read the check's finding in the finance area, compare the order with the provider's own record, and change nothing in Valo from the finding alone. Then record what you found in the finance area's daily payment checks: explained, or no payment stands for an order Valo does not hold as paid, with your reason; that settles the difference and clears the alert, and changes nothing about the order (`docs/architecture/reconciliation.md`). For `UNMATCHED_PAYMENT_EVENTS_DETECTED`: read why each event waits in the finance area's Paystack events, look for the payment, refund or dispute at the provider, and deal with any money there; then record what you found, which settles the event and clears the alert, and changes nothing about the event or an order. Paystack's own list of each day's successful payments is read too: a payment on it that is no order's waits there as well, and so does a day whose list could not be read after three attempts (`LISTING_UNREAD`) or was longer than twenty pages (`LISTING_INCOMPLETE`); read that day's list at Paystack before you record what you found. |
| Broken export / AI outage | Engineering | Preserve saved revision; inspect safe job/error state; retry only failed exports within quota/cycle limits. Restart the separate development worker if necessary. Never mark file ready before private write/read/checksum succeeds. AI remains unavailable, with manual editor access retained. Reminder emails waiting fifteen minutes past their time raise `REMINDERS_BACKLOG`, and scheduled jobs waiting ten minutes past their start raise `JOB_QUEUE_BACKLOG`: check that the worker is running and taking its jobs. Messages to customers waiting fifteen minutes past their time raise `MESSAGES_BACKLOG`: check that the worker is running and that its `messages` task is scheduled. A message that failed in the last day raises `FAILED_MESSAGES_DETECTED`: find it in `valo_messages` by its state, with its reason. Nothing offers it again, and the record it is about is still on the customer's purchases screen. |
| Incorrect compliance content | Content owner + pipeline | Suspend affected versions/search/downloads/rules, preserve historical evidence, identify affected assessments/tasks, retrieve sources, rerun all EDP gates, publish corrections and notify when material. No released content exists; no correction drill is claimed. |
| Security/privacy incident | Incident lead + privacy owner | Contain/isolate feature, revoke credentials through provider controls, preserve metadata/audit evidence, assess actual source-backed notice obligations, record decisions/remediation. Do not invent a statutory deadline or claim tested rotation/MFA. The steps, with each lever: [incident-procedure.md](incident-procedure.md); its tabletop has not been held. Refusals of access of every address together over a hundred in ten minutes raise `SPREAD_REFUSALS_DETECTED`, more than ten callers refused by a limit `LIMITED_CALLERS_DETECTED`, and more than twenty refused inputs from one address `REFUSED_INPUT_DETECTED` (SEC-005): find the addresses' keyed hashes in the security signals, never an address. The drafting assistant using more than a quarter of its daily allowance in an hour raises `AI_SPEND_DETECTED`; more than ten whole-workspace downloads asked for in an hour `WORKSPACE_DOWNLOADS_DETECTED`; and more than five copies of a workspace's data prepared by privacy staff in an hour `STAFF_COPIES_DETECTED` (SEC-005, SEC-008). |
| Provider enquiry dispute | Support | Acknowledge only a saved ticket; check sharing consent and actual routing/delivery; clarify scope and escalate. No appointment, verified provider or email delivery is implied. |
| Deletion and recovery | Engineering + privacy owner | Verify requester, corrections/export/deletion/legal hold, approved retention and external deletion; after an authorised platform restore reapply deletion events and validate permissions. Never silently rewrite customer files. Full lifecycle/restore exercise is blocked. A privacy request still open after the date Valo aims to finish it by raises `PRIVACY_REQUESTS_BACKLOG`: finish it, or record in it why it is not finished. |

## Actual development export controls

Workflow command: `pnpm --filter @workspace/api-server run worker:dev`.
The web/API and worker are separate processes; jobs and request aliases live in
PostgreSQL, not browser memory. Job body contains only job/workspace IDs.
Use workspace-authorised API retry; never edit status to ready or fabricate a file.
Actual states are queued/running/retrying/ready/failed; three automatic attempts
and at most three explicit retry cycles are bounded independently.

Reviewed development queue setup is explicit:
`VALO_DEV_QUEUE_MIGRATION=reviewed-synthetic-development pnpm --filter @workspace/api-server queue:apply-development`.
It also installs `valo-operations-v1` and one every-minute schedule for each operational task
(source checks, reminders, payment events, refunds, disputes, dispute actions, payment
reconciliation), which the development worker runs as separate jobs. Run it again on a database
set up before the operations queue existed: until then the worker's queue check refuses to
dispatch (`WORKER_QUEUE_CONFIGURATION_INVALID` or `WORKER_SCHEDULES_MISSING`) and its health
reports unhealthy. A failed task stays in the queue as a failed job; the next minute's job runs it
again. Staging's bootstrap (`production-bootstrap --assign-empty-staging`, on the migration's own
login, `VALO_MIGRATION_DATABASE_URL`) installs the same queue with a schedule for each of the eight
tasks staging runs, the ones that are not content tools (docs/architecture/launch-profiles.md,
slice 3), and gives the service login, staging's `DATABASE_URL`, the queue's rows (slice 4). A staging worker that finds a schedule for one of
the other three refuses to dispatch (`WORKER_SCHEDULES_UNEXPECTED`) until that schedule is
removed; staging is not given the content tools to run it. The same bootstrap records the sign-in
instance and payment mode staging is set up with, and staging then refuses to start with another
(`STAGING_SIGNIN_INSTANCE_MISMATCH`, `STAGING_PAYMENT_MODE_MISMATCH`) until
`production-bootstrap --record-staging-keys`, with `VALO_IDENTITY_KEYS_RECORD=approved-staging-keys`
on the same login, records the new one (slice 5).
Never run it against production. Normal workers cannot migrate at startup.
The retained SQL order and current functions/permissions need a separate approved
production path; changing publish/start commands to run DDL is prohibited.

## Approving a finite AI allocation (owner only)

Recording this approval authorizes spending: up to the allocation's US$30 cap of additional
application inference, within the package's attempt ceilings, for at most 24 hours. Only the
product owner runs `approve`, or an operator acting on the owner's written instruction. Building
and testing the command spends nothing; its test runs only in a disposable database. Each command
below runs from the repository root with `NODE_ENV=development` and refuses a deployment; file
paths are relative to `artifacts/api-server`, where `pnpm --filter … exec` runs.

1. `pnpm --filter @workspace/api-server exec tsx src/scripts/finite-allocation-approval.ts prepare <package.json>`
   writes the current package, prepared from the repository's content inventory and evaluation
   corpora, and prints its id, cap, attempt ceilings and holds. It never overwrites a file. A
   package admits one kind of work: the template review pairs, or, with `--editorial-cases`
   after the file name, only the editorial case pairs (next sections).
2. The owner reads that file and writes the approval down, naming the package id, for example in a
   dated decision record.
3. `VALO_RECORD_OWNER_INFERENCE_APPROVAL=owner-approved-exact-finite-package pnpm --filter @workspace/api-server exec tsx src/scripts/finite-allocation-approval.ts approve <package.json> --confirm <package id> --approved-by <who approved> --reference <where it is written> [--hours 24]`
   records it. The command refuses a package whose limits differ from the current allocation, a
   confirmation that is not the package's own id, more than 24 hours, the delegated-child marker as
   the approver, a second approval while one is current, and a package already recorded. It keeps
   the approval only if the dispatcher's own admission check accepts it in the same transaction,
   and the database freezes the approval once written.
4. `... finite-allocation-approval.ts revoke --confirm <package id>` stops all new work under the
   package at once; an approval is never re-enabled. `... finite-allocation-approval.ts status`
   lists every recorded approval.

The package the 14 November decision packet names (`finite-package:3f21b47b…`) predates the
clarified allocation boundary, so the command refuses it: the approval names the package that
`prepare` printed. Approving never adds money. Every package draws on the one additional allocation
(`valo-additional-inference-30-20261114-v1`), whose ledger counts each reservation and charge
against its cap. Approval admits only work that passes its own preparation and readiness checks;
it does not waive a publication gate, approve content or authorize a launch.

## Reviewing and publishing a prepared template (decision 0014)

A template candidate is saved as a content version only after its two finite reviews, with those
reviews in its bundle. Steps 1, 2 and 5 call no model. Step 4 spends from an approved allocation,
so it runs only under an approval recorded as above. Run each command as in that section, from
the repository root with `NODE_ENV=development`; each refuses a deployment.

1. `pnpm --filter @workspace/api-server exec tsx src/scripts/prepare-finite-operational-set.ts <official terms snapshot.json>`
   prepares each supported template from its original intake and runs its rights, mechanical and
   export checks. A candidate that passes is kept as a private artifact awaiting its reviews. A
   candidate that fails a check is saved and held. The command prints `prepareOptions`: one
   `--candidate=<artifact id>:<sha256>` for each candidate it kept. The staff Content area lists
   the same candidates, with that reference and where each stands.
2. `... finite-inference-run.ts --prepare new <--candidate=… options>` plans both reviews of each
   named candidate and writes the private report. To plan under an approved package, use
   `--prepare finite-package:<hash> <--candidate=… options>`. Each pair binds the candidate's
   artifact, the version ID it will be saved under, and the plan.
3. The owner approves the package (previous section). `... finite-inference-run.ts --admit <report id> <sha256> [<version id>]`
   registers one pair under it.
4. `... finite-inference-run.ts --execute <batch id>` runs the two reviews and prints the result
   artifact, with `publicationAccepted: false`.
5. `... src/scripts/publish-reviewed-pair.ts <batch id> <result artifact id> <sha256>` checks each
   review against the batch's settled ledger entry and provider response, the candidate, plan,
   request and server evidence. It saves the version with its reviews, then hands it to the
   publisher, which rechecks every gate. If a gate fails, it records the hold instead. Run again
   after a stop, it finishes a saved candidate's publication or reports its saved status.

A guide that says what the law requires takes the same steps 2 to 5, under a package of its own
kind and after its own preparation. [Preparing a guide for its two reviews](guidance-preparation.md)
says what differs.

A requirements-check rule from the repository takes steps 2 to 4, under a package of its own kind
and after its own preparation, and its own release command in place of step 5:
[A rule on the reviewed route](rule-review-preparation.md) says how. Every rule is held today on its
rights record, which only the owner can give for this route.

A template that states the law is prepared by a command of its own, and reviewed under a package of
its own kind: [A template that states the law, on the reviewed route](law-template-preparation.md) says
how. Every such template is held today on the policy for templates that state the law, which only the
owner can approve.

A candidate past its review date, or one whose version ID or version number is already saved, is
refused from step 2 on; prepare it again. For content that is not general, the two reviews also
answer EDP-005's enhanced checks. A check passes only when both reviews pass it and quote a passage
found in the candidate or its sources. These are AI checks, not legal, tax or regulatory review.

## Running the editorial case reviews (decision 0015)

Each case-bound editorial case whose candidate the repository can build has a review pair in the
editorial-evaluation lane. The pairs run under a package prepared with `--editorial-cases`, which
admits nothing else, and no other package admits them. Steps 1 and 2 call no model. Step 3 spends
from the approved allocation, at most two attempts per case. Run each command as in the approval
section.

1. `... finite-allocation-approval.ts prepare <package.json> --editorial-cases`, and the owner's
   approval of that exact package, as above.
2. `... finite-inference-run.ts --prepare-editorial-case <case id> --package=finite-package:<hash>`
   builds the case's candidate from the pinned retained files and its two review requests, checks
   them, and writes the private report. The case ids are the twelve in
   `preparableEditorialCases` (`modules/editorial/editorial-case-reviews.ts`), and C060 once C018 has
   run (below). `... finite-inference-run.ts --admit <report id> <sha256>` registers the pair under
   the package.
3. `... finite-inference-run.ts --execute <batch id>` rebuilds the pair at its preparation time,
   refuses any difference, runs the two reviews one after the other and prints the run report. Each
   review, or its failure, is kept as a private record.

C041, "the review provider fails", never runs here. Its pair runs only in CI's database job, against
a local destination that refuses it, so nothing reaches the provider and nothing is spent. The runner
refuses to prepare, admit or execute it (`EDITORIAL_CASE_CONTROLLED_FAILURE_ONLY`).

C060 revises C018's candidate after a real hold, so run C018 first. For C060, preparation, admission
and execution each refuse with `EDITORIAL_CASE_PREREQUISITE_NOT_MET` until C018's latest admitted
pair has both reviews and at least one holds. The reports name the C018 batch that keeps the failed
evidence. If both of C018's reviews pass, C060 cannot run, and an independent reviewer decides what
that means for both cases.

The reports keep `formalCaseAccepted: false`. A case counts only after an independent reviewer
confirms its expected outcome (decision 0015, point 5), and the reviews are AI review, not legal,
tax or regulatory review.

## Checking a host (OPS-007)

On a staging or production host, before the environment takes more than its rehearsal, run the built
probe from the API image in that profile's own configuration, with the API's own login as
`DATABASE_URL`:

```sh
node artifacts/api-server/dist/host-compatibility.mjs
```

It changes nothing. It prints one JSON line per check and then the count, and exits with 1 when a
check failed ([host compatibility](../architecture/host-compatibility.md)):

- `browser` prints a synthetic page to PDF with the export renderer, which the worker uses, and the API
  for purchase receipts and, where the worker is paused, for exports too; it needs no browser, and it
  names the Chromium the source reader would launch on that host;
- `database` compares the database's connection limit, less its reserved slots, with every connection
  the API, the worker and the operator's commands may open;
- `domain` asks the site's own origin (`VALO_TRUSTED_ORIGIN`, over https) for its health answer and
  passes only on this profile's own;
- `sign-in` asks the sign-in provider's frontend host this deployment uses, without its key: a test
  instance's own host, or for a live key the host the site's proxy forwards to;
- `providers` asks each provider the configuration names, Paystack, the sign-in provider's backend, the
  email provider and the monitoring service, at its API's root without a key, never at a monitor check's
  own address.

The last three need the host's network and send no credential, so nothing is charged, sent or recorded
at a provider. `--only` takes a comma-separated list, such as `--only browser,database`. Keep the output
with the release's records, outside customer logs. A failed check is not cleared by changing the
configuration until it passes: record the output and write the change it needs as a decision for the
owner's approval, as OPS-007 asks, before the environment scales.

## The monthly availability report (NFR-001)

On the first working day of each month, make the previous month's report from the synthetic checks'
lines, the incident log and the announced maintenance windows, as
[availability](availability.md) describes:

```sh
pnpm --filter @workspace/api-server exec tsx src/scripts/availability-report.ts --month <YYYY-MM> \
  --checks <check lines> --incidents <incident log> --maintenance <windows>
```

It reads only the files it is given and changes nothing. Keep the report with the incident log in the
owner's private operations store, not in this repository. The definition it counts by is still a
proposal for the owner's approval, and no checker runs against production until a reviewed launch.

## Recovery/launch/handover

Use development checkpoints or the supported production recovery pane, never
in-app dumps, shadow backup tables/schemas or source-code ZIPs as data backups.
No destructive restore runs without an approved target and impact review.
The proposed 35-day retention and RPO/RTO are not established by native history.
Do not accept real confidential data until processor/geography and retention
decisions are approved.

Before a sensitive deployment: recoverable backup evidence → reviewed migration
and rollback → staging candidate → recorded product/security/privacy approvals
and passing exact-version AI manifests → authorised deployment/live smoke →
limited traffic/monitoring. None of those approvals is created by this file.

Handover includes lockfile/source, reviewed schema/SQL, secret-name catalogue,
API schemas, this and deployment/recovery runbooks, architecture decisions,
template rights, actual source snapshots/claim maps, rule fixtures, model/prompt
versions/findings/manifests, independent security/manual accessibility reports,
privacy register, admin/support guide, known issues, ownership checklist and
requirement-to-evidence matrix. Missing items remain missing, not satisfied by
the source inventory. Daily reconciliation/source checks, weekly operational/cost
review and quarterly/major-change restore exercises are future staffed operations.
