# The launch change (KI-001)

Design for the finishing plan's Phase 8 row "The launch change". It is a proposal under the owner's
delegation of 24 November. Nothing in it opens production, deploys anything or spends money: the change is
prepared, built and tested in CI, and production stays shut until the owner approves the launch.

The plan's row: "The launch change, prepared and reviewed but applied only on the owner's approval: the
production gate, the search-engine block and the development notices." Known issue KI-001: "Production mode
serves only /api/healthz until a reviewed launch change exists. Public launch, production deployment and live
payments are not enabled, and each needs the owner's approval."

## What there is

Before this change:

- **The production gate** (`artifacts/api-server/src/platform/production-gate.ts`): a production build that does not name staging
  answers `GET /api/healthz` with `{ status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false }`
  and 503 `PRODUCTION_REHEARSAL_ONLY` to everything else, before identity, the webhooks and every router, with
  `X-Robots-Tag: noindex, nofollow, noarchive`. The host probe expects that answer from production
  (`modules/compatibility/host-network.ts`).
- **The capability table** (`platform/profile-capabilities.ts`) gives production nothing; a test pins that.
- **Start-up** (`platform/valo-runtime-activation.ts`) runs production as the private rehearsal: customer AI and
  every sandbox effect must be off; the database must carry the identity row `production-rehearsal`, with the
  database's own id, its private files' fingerprint and the sign-in instance and payment mode recorded at
  bootstrap, and hold fixtures only (no workspace but a `synthetic-production-` one, no order, no erasure). The
  preflight reports `launchReady: false, customerTrafficEnabled: false`.
- **The web app** sends `X-Robots-Tag: noindex, nofollow, noarchive` on every page in every build
  (`next.config.mjs`), serves `robots.txt` as `Disallow: /`, describes the site as "In development; not
  launched." in its metadata, opens every page with the development banner ("Development build", or "Staging"
  in staging), and asks visitors on the home page to use made-up details because Valo has not launched.

## What the launch change does

Only in production, and only once the owner's approval is in the code:

1. **The gate opens.** Production serves past the health check, as staging does, and its health check answers
   as staging's does, `{ status: "ok" }`. The host probe expects that answer from a launched production.
2. **Production gets its launch capabilities**: the customer features, privacy (erasure, which the launch
   profiles' table gives production "from the launch change, before any customer signs up"), the request counts,
   the operational jobs' schedule (each job still only where the capability its own code asks for is given) and
   page timing (still behind its own setting). Not given: payments (live payments are their own row and switch),
   messages (live email waits for the owner's own approval, [the live email checklist](../valo/live-email-checklist.md)), customer AI (a budget the owner approves), the content and
   owner tools (the owner's decision on how content reaches production) and development tooling.
3. **Search engines may index the public pages.** The web app's middleware decides `X-Robots-Tag` for every page
   (`artifacts/valo/src/lib/launch.ts`): a launched production sends none on the fixed public pages and the
   released items' pages, whose own metadata then lets them be indexed too, and `robots.txt`, now a route, allows
   them and names the sitemap. The browser app's pages, the API and every unavailable page keep `noindex`, and
   `next.config.mjs` keeps it on the paths the middleware does not see. Development, staging and an unlaunched
   production keep every block.
4. **The development notices go.** A launched production shows no development banner, its metadata no "In
   development; not launched.", and no page asks for made-up details: the home page's answer, the new document
   screen's notice, the pricing page, the about page's "Still being built", the help page's question about real
   details, the privacy page's notice and the sign-in page's line. The examples, which carry made-up details,
   still say so. A test fails on a notice of that kind in a file that does not ask whether the site is
   launched.
5. **The database becomes production's.** The launch command (`production-bootstrap --launch-production`, with
   `VALO_PRODUCTION_LAUNCH=approved-production-launch` and the migration's own login), run once by the operator
   on a launched build with the API and the worker stopped, takes this configuration's rehearsal database, which
   must hold no fixture (no workspace, order, privacy request or erasure), writes the operational jobs a launched
   production schedules (the reminders, the history check and the messages, which wait without a sender), and
   changes the identity row from `production-rehearsal` to `production`, in one transaction, then checks the
   database as start-up will. Start-up then requires `production` and no longer requires a fixture-only
   database; an unlaunched build keeps requiring `production-rehearsal`, so it refuses a launched database, and
   a launched build refuses a database still marked `production-rehearsal` with
   `PRODUCTION_LAUNCH_COMMAND_REQUIRED` until the command has run. The empty-database bootstrap still marks a
   new production database as the rehearsal's, with no operational job, whichever build runs it. A migration
   (`20261129130521_runtime_identity_production`) lets the row say `production`, and its trigger lets only a
   rehearsal's row become production's, keeping its database id, private files' fingerprint and keys, and keeps
   a production row production's, with its id; its keys may still be recorded again
   (`--record-rehearsal-keys`, which on a launched build records them on the launched database).

## How it stays unapplied

`LAUNCH_APPROVAL` in `lib/valo-core` (read by the API, the worker, the commands and the web app) is null. The
launch checklist, `docs/valo/launch-checklist.md`, lists what launching opens, what stays shut, and the
conditions the owner confirms first: content in production (the owner's content decision, built), the privacy
notice's legal read, the host probe passing on the host, backups and the restore drill on production's
storage, monitoring, and the launch command's place in the release. The approval, once given, holds the date and
the SHA-256 of the checklist's exact text the owner approved; a test fails unless it is null or names that
file's own hash, so a changed checklist cannot stay approved. A second test pins it to null; only the owner's
explicit approval of the checklist's exact text changes both, as for the guidance policy.

The launched behaviour is tested by giving the gate, the capability check, start-up, the probe's expectation and
the web app an approval in the test itself; the code reads `LAUNCH_APPROVAL` everywhere else. The repository
rule `launch-approval` keeps it so: outside the approval's own file and the tests, product code names no
`checklistSha256`, makes no value a `LaunchApproval` by assertion, passes the functions that take an approval
(`LAUNCH_APPROVAL_PARAMETERS`) none but the one its own caller was given or `LAUNCH_APPROVAL` itself, and declares
no other parameter of that type; each listed one defaults to `LAUNCH_APPROVAL`.

## What it does not do

- It merges nothing into `main`, deploys nothing and changes no host's settings: that is the owner's launch.
- It turns on no payment, message or AI provider.
- It brings no content into production; until the owner's content decision is built, a launched production
  shows an empty catalogue.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The approval and the checklist; the gate, the capabilities, the health answer and the probe's expectation, with tests | Built |
| 2 | Start-up and the launch command for the database's identity, with a migration that allows `production` | Built |
| 3 | The web app: headers, robots, banner and notices, with tests | Built |
