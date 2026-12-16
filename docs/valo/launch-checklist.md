# Launch checklist

The owner launches Valo by approving this file's exact text ([the launch change](../architecture/launch-change.md)).
Until then `LAUNCH_APPROVAL` (`lib/valo-core/src/launch-approval.ts`) is null, and production serves only its
health check. The approval records the day and this file's SHA-256, as `sha256sum docs/valo/launch-checklist.md`
prints it; a test refuses any other hash, so a change to this file needs the owner's approval again.

## What launching opens, in production only

- Every page and API route that staging serves, past the health check: the public pages, sign-in, the workspace,
  its documents, files and exports, tasks and reminders as the app shows them, support requests, the requirements
  check and privacy requests, each as its own capability allows.
- Autoscale serves the website and API with zero workers. Inline Word (`.docx`) document exports, existing ready downloads and browser print remain available. Background PDF exports, workspace archive exports and worker-driven jobs wait for a separately approved worker.
- Search engines' indexing of the pages the web server renders.
- The site without its development notices: the banner, the metadata's "In development; not launched." and the
  home page's request for made-up details.
- Page timing's counts, only if `VALO_PAGE_TIMING` is also turned on.

## What stays shut until its own approval

- Payments: live payments open only on the owner's approval of their own checklist
  ([live payments checklist](live-payments-checklist.md)), and test payments never run in production.
- Emails: production emails no customer until the owner approves live email
  ([live email checklist](live-email-checklist.md)).
- Customer AI: no request reaches a model until the owner approves a budget.
- Content tools in production: staff publishing and source editing stay closed on the serving application. Its catalogue uses the owner's approved editorial import and four signed regulatory revisions. Each request checks the release, source and access rules for the edition it displays.

## What the owner confirms first

1. Content: verify the 82 articles and 40 template editions against the approved catalogue. Check the 12 free downloads, the 28 priced editions and their licences, and signed-out and unentitled file access. Record any edition currently held by its source policy.
2. The privacy notice: its legal read is done, with page timing's sentence if page timing is to be turned on.
3. The host: the compatibility probe passes on production's host (KI-002).
4. Recovery: a backup of production's database and private files restores in the drill, on production's own
   storage.
5. Monitoring: the external website check runs and an alert reaches a person. Verify the health response reports the worker as paused and that zero worker processes or schedules are active on Autoscale.
6. The release: its commit and manifest, its migrations applied with the release's own command, and the launch
   command (`production-bootstrap --launch-production`, with `VALO_PRODUCTION_LAUNCH=approved-production-launch`)
   run once with the API and the worker stopped, on the identified production rehearsal database. Its approved
   catalogue stays in place. Verify that the workspace, order, privacy case and privacy tombstone tables are empty.
7. The known issues (`docs/valo/known-issues.json`) that launch with it are accepted.
