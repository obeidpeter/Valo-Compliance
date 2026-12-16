# Host compatibility probes

Design for the finishing plan's Phase 8 row "Compatibility probes", for OPS-007. It is a proposal under
the owner's delegation of 24 November.

The requirement, verbatim from the specification:
- OPS-007, "Production compatibility spike": "Prove identity callbacks, private storage, background
  queue, browser binaries, DB connection limits, backup/restore, domains and outbound provider calls.
  Accept: failures produce an approved architecture change before core implementation scales."

The plan's row: "Compatibility probes for the host: identity callbacks, the domain, outbound provider
calls, the browser binary, the database's connection limit. Running them needs the host."

## What there is

Three of the eight already have a check that runs where the release runs:

- **Private storage.** The deployed storage probe (`platform/valo-storage-probe.ts`) writes, reads back
  by checksum and deletes an object in the environment's own private scope, refuses a redirect, and
  checks that anonymous access is refused; the production rehearsal runs it.
- **The background queue.** The empty-database bootstrap installs the pinned queue and its queues, and
  start-up refuses a database whose queue version or queues are not the release's; the drills start the
  built worker on it.
- **Backup and restore.** The restore drill (`modules/recovery/restore-drill.test.ts`, UAT-08) restores
  a backup into a cluster of its own and checks it; production's backups wait on the owner's provider.

Nothing yet checks, on a host, the other five: the browser the renderer launches, the database's
connection limit against the connections the processes may open, the domain, the identity provider's
callbacks, and the calls out to the providers. KI-002 records that none of the eight has been proved
on production hosting, which needs the owner's approval of a host.

## The probe command

`dist/host-compatibility.mjs`, in the API image beside the migration and bootstrap commands, run by the
operator on the host in the deployed profile's own configuration (staging's, or the production
rehearsal's), with the API's own login as `DATABASE_URL`. It changes nothing: it renders a synthetic
file in memory, reads the database's settings, and asks each host one question that needs no
credential. It prints one JSON line per check, `{ check, passed, detail }`, and a last line with the
count, and exits with 1 when any check failed. A detail holds numbers, host names, HTTP statuses and
error codes only, never a key, a password, a connection string or a page's body. `--only` takes a
comma-separated list of checks, so that CI can run the ones that need no network.

The checks:

1. **`browser`.** Renders a synthetic document to PDF with the export renderer (`renderDocument`), and
   passes when the bytes are a PDF. Until the owner's pull request 384 of 16 December 2026 the renderer
   printed on the Chromium that `chromiumLaunchPath` chooses on that host; it now draws the PDF in Node
   with PDFKit and launches no browser. The detail still names which Chromium that host would launch
   (the configured path, Replit's, or Playwright's), which the source reader uses, and how long the
   render took.
2. **`database`.** Reads `max_connections`, the slots reserved for superusers and, from PostgreSQL 16,
   for roles with `pg_use_reserved_connections`, and the connections open now. It passes when the
   connections the serving processes may open fit within what is left: for the API and each worker
   replica, the application pool (`VALO_DB_POOL_MAX`), the customer pool
   (`VALO_CUSTOMER_DB_POOL_MAX`), the queue's pool, the drafting and review logins' pools and the
   erasure's lock pool, each at its maximum, and a margin for the operator's commands (the migration,
   the publisher and a backup). The pools' maxima become named constants where they are made, so the
   probe adds up the same numbers the processes use.
3. **`domain`.** Fetches `/api/healthz` from the site's own origin (`VALO_TRUSTED_ORIGIN`, which must be
   https) and passes on a 200 whose body is the health answer. That proves the name resolves, the
   certificate is valid for it, and it reaches this release: production answers only that path until
   launch.
4. **`sign-in`.** One request without a credential to the sign-in provider's frontend host that this
   deployment uses: for a test key, the instance's own host (the one slice 5 of the launch profiles
   records); for a live key, the host the API's proxy forwards to (`clerkProxyMiddleware`), since the web
   app reaches a live instance through the site's own `/api/__clerk` path, which production keeps shut
   until launch. It passes on any HTTP answer below 500. It does not sign anyone in: whether the provider
   sends a signed-in visitor back to this domain is proved by the sign-in tests against the provider's
   test instance (Phase 9's row, which needs test-instance credentials) and, for production, by the
   owner's sign-in on the host after launch.
5. **`providers`.** For each provider the configuration names, one request without a credential to its
   API's host: Paystack when `PAYSTACK_SECRET_KEY` is set, the sign-in provider's backend when
   `CLERK_SECRET_KEY` is, the email provider when `RESEND_API_KEY` is (since 16 December 2026, after the
   Resend sender of the owner's pull request 386), and the monitoring service's ping host (never a check's
   own address, which would count as a ping) when the monitor addresses are. It passes on any HTTP answer below 500 within
   ten seconds: the host resolves, its certificate is valid, and the host's network lets the call out.
   Nothing is charged, sent or recorded at a provider by an unauthenticated request.

The network checks take their `fetch` as an argument, so the tests answer them with stand-ins on this
machine: no test calls a real provider.

## What a failure means

The requirement's acceptance is that a failure produces an approved architecture change before core
implementation scales. The runbook (`docs/valo/operating-runbooks.md`) says so beside the command: a
failed check is recorded with the command's output, outside customer logs, and the change it needs is
written as a decision for the owner's approval before the environment takes more than its rehearsal.
The probe never changes the configuration to make a check pass.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The command and its `browser` and `database` checks; the pools' maxima as named constants; the staging drill and the production rehearsal run both checks with the built command | Built (below) |
| 2 | The `domain`, `sign-in` and `providers` checks, tested against stand-ins | Built (below) |

## Slice 1, as built

- **The command** (`src/scripts/host-compatibility.ts`, built as `dist/host-compatibility.mjs`) runs
  only in staging or production, checks that profile's own configuration first, as its processes do,
  and refuses anything else (`HOST_COMPATIBILITY_DEPLOYED_ONLY`, `HOST_COMPATIBILITY_USAGE`, or the
  configuration's own code). It prints only the command's own reason for a refusal, never a driver's
  message.
- **The checks** (`modules/compatibility`). `browser` prints the synthetic page with `renderDocument`
  and calls the renderer's close hook after, whatever happened, though since pull request 384 it has no
  browser to close; its detail names the source of the Chromium this host would launch, and the time. `database` reads the limit and the reserved slots, and counts, for the API and each worker
  replica, both main pools at their configured sizes, the drafting and review logins' pools, the
  erasure's lock pool and, in the worker, the queue's own pool, with five connections for the operator's
  commands: 60 with the defaults, which a server of PostgreSQL's default 100 holds. An error is reported
  by its code (a SQLSTATE or a system code such as `ECONNREFUSED`) or its kind, never its message.
- **The pools' sizes** live in `lib/db/src/pool-sizes.ts`, exported as `@workspace/db/pool-sizes`, so
  each pool reads its size from there and the probe adds up the same numbers without loading the
  database package, which refuses to load without `DATABASE_URL`.
- **CI runs it.** Both drills run the built command with `--only browser,database` in their profile's
  configuration, on the API's own login against their database, and require both checks to pass; the
  shipped commands' test finds its refusals, and a database it cannot reach failing the run with the
  code alone.

Tests: the budget's arithmetic and the database check's pass, fail and error cases, and the browser
check's PDF, non-PDF and failed renders with the renderer closed each time, as unit tests; the built
command's refusals and its failed check; and the two drills.

## Slice 2, as built

- **The checks** (`modules/compatibility/host-network.ts`) each send one GET without a credential or a
  cookie, follow no redirect and allow ten seconds. `domain` asks `/api/healthz` at the site's own
  origin, refuses an origin that is not the bare https one (`SITE_ORIGIN_REQUIRED`), reads at most a
  kilobyte, and passes only on a 200 that is this profile's own health answer, which tells a domain that
  reaches another profile's release from its own. `sign-in` asks `/v1/environment` at the frontend host
  start-up's check works out (slice 5 of the launch profiles), or at the Frontend API for a live key, and
  refuses a configuration without a key (`SIGNIN_KEY_REQUIRED`) or with one start-up would refuse.
  `providers` asks the root of each API the configuration names and reports each host's status or error
  code; a configuration that names none fails (`NO_PROVIDER_CONFIGURED`). Both pass on any answer below
  500.
- **Paystack's address** stays in its contract (`valo-paystack-contract.ts`), the one file that names it
  (PAY-010); the providers check loads the commerce module only when a Paystack key is set, and the R1
  boundary test now also requires that only the contract, the probe and the test stand-ins read the
  address. The sign-in provider's two addresses are `platform/signin-hosts.ts`, which the proxy uses too.
  The email provider's is the Resend sender's (`RESEND_API`), and the check loads the messages module only
  when its key is set.
- **Errors** are reported by their code: their own, their cause's, as a failed fetch carries one
  (`ENOTFOUND`, `ECONNREFUSED`, `CERT_HAS_EXPIRED`), or a message that is itself a code, as the codebase's
  own checks throw; otherwise by their kind, such as `TimeoutError`. Never another message.
- **CI does not run them on the network.** The drills still run `--only browser,database`; the shipped
  commands' test runs the built command's `domain` against an origin where nothing answers and its
  `sign-in` without a key.

Tests: each check's pass and its failures against stand-ins for fetch, with the requests' method,
redirect, timeout and headers, the hosts asked, and nothing of a key, a ping address or a refused
connection's message in the result; and the built command's two network failures.

What the checks do not cover: whether the provider sends a signed-in visitor back to this domain (the
sign-in tests against a test instance, Phase 9, and the owner's sign-in after launch), the AI provider,
which both deployed profiles keep switched off (start-up refuses `VALO_CUSTOMER_AI_ENABLED` unless it
is `false`), and private storage, which its own probe checks.

## The owner's points

1. **Running it on a host** needs the owner's approval of the host (AGENTS.md section 1); until then
   KI-002 stays open, and no requirement is accepted from CI's runs.
2. **Who keeps the report** of a run on the host, and where, outside customer logs.
