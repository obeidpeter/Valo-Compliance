# Staging and launch profiles (OPS-001, OPS-002, OPS-003)

Design for the finishing plan's Phase 8 row "Staging and launch profiles". It is a proposal under the
owner's delegation of 24 November. Nothing in it deploys anything, opens production to customers or
spends money: building and testing a profile is not running it anywhere but CI.

The requirements, verbatim from the specification:

- OPS-001, "Separated environments": "Use development, staging and production with distinct databases,
  storage namespaces/buckets, identity instances, PSP modes and secrets. Accept: no live personal data
  is seeded into dev; integration tests cannot charge production accounts."
- OPS-002, "Request and worker separation": "Propose Replit Autoscale for the web/API and a Reserved VM
  for the queue worker. Accept: export, reminder and reconciliation jobs survive web-app scale-down and
  worker restarts. Deployment behaviour must be proven, not assumed. [S10–S11]"
- OPS-003, "Controlled schema deployment": "Review migration SQL and test against a production-shaped
  staging database. Replit’s documented schema publishing has limits for functions, grants and other
  objects, so validate ORM and queue migrations explicitly. Accept: one authorised migration owner; no
  competing automatic schema-push paths. [S12]"

## What there is

- **Two ways to start, and no staging.** The API, the worker and the supervisor start either in
  development (`NODE_ENV=development` and no `REPLIT_DEPLOYMENT*` variable set), or as the private
  production rehearsal (`NODE_ENV=production`, `VALO_RUNTIME_ACTIVATION=private-rehearsal-v1` and every
  check in `platform/valo-runtime-activation.ts` passing). Any other `NODE_ENV`, `staging` included,
  refuses to start.
- **The production gate** (`platform/production-gate.ts`) is switched by `NODE_ENV=production` alone: it answers
  `GET /api/healthz` and 503 to everything else, before identity, the webhooks and every router.
- **152 files guard on the runtime**: 83 in the API's own code, 57 operator scripts (one of them, the
  export retention inventory, in the API image), 5 in the web app, 6 host scripts and 1 in
  `lib/valo-core`. Most call `assertDevelopmentRuntime` (`platform/valo-development-runtime.ts`) when
  used; a few wrap it, and a few compare `NODE_ENV` themselves.
- **Nothing can be published outside development.** The publisher (`developmentPublicationOnly`), the
  staff library, the owner's sign-offs (`asDevelopmentOwner`) and the three publication policies are each
  limited to development, and the database's publication roles are the development ones
  (`valo_content_*_dev`). Outside development the catalogue and the public library are empty, and the
  requirements check has no rule to run.
- **The worker in production works only the two export queues.** The eleven operational jobs (sources,
  reminders, payment events, refunds, disputes, dispute actions, payment reconciliation, guidance,
  preparations, history integrity and messages) never run there.
- **Providers.** Payments run only in development, with a Paystack test key and the sandbox switch.
  Email goes out only through the development mailer, or to the stand-in, which production refuses.
  Customer AI is off outside development.
- **The application's login owns the tables** (`docs/architecture/service-logins.md`), so whatever holds
  `DATABASE_URL` can change the schema or switch a guard off. The release's migration command now takes a
  connection of its own (packaging, slice 3), but nothing says the API's login must not be the owner.
- **Deployment checks differ.** The helper, the site origin, the web app's content security policy and
  the host scripts refuse any `REPLIT_DEPLOYMENT*` variable; about a dozen places (the publisher's check,
  the catalogue, the Paystack contract and webhook, refunds, disputes, the reminder mailer, the worker)
  check only the exact name `REPLIT_DEPLOYMENT`, and a few look at `NODE_ENV` alone.
- **The database's identity row** (`valo_runtime_identity`) allows `development` and
  `production-rehearsal`.
- **Sign-in.** No code tells the identity provider's test instance from its live one; the web app's
  content security policy accepts both kinds of key.

## The three profiles

One setting names the profile, `VALO_ENVIRONMENT`, and start-up checks it against `NODE_ENV`, the
deployment markers and the database's identity row. A mismatch refuses to start: staging with
`NODE_ENV=development`, a staging process on a database whose row is not `staging`, a production process
on a staging database, development with a deployment marker, or a value the code does not know.

| | Development | Staging | Production |
| --- | --- | --- | --- |
| Named by | `NODE_ENV=development`; `VALO_ENVIRONMENT` unset or `development`; no deployment marker | `NODE_ENV=production`, `VALO_ENVIRONMENT=staging` | `NODE_ENV=production`, `VALO_ENVIRONMENT=production` |
| Database | the Replit development database | its own; identity row `staging` | its own; identity row `production-rehearsal` until the launch change |
| Private files | `valo/development/…` | `valo/staging/…`, under a root of its own | `valo/production/…` |
| Sign-in | the provider's test instance | an instance of its own, in test mode; only synthetic identities may sign in | the provider's live instance |
| Payments | Paystack test key with the sandbox switch | Paystack test key only; a live key refuses to start | none until the owner approves live payments |
| Messages | the development mailer for reminders; the stand-in or the Resend sender, to the test recipient or the allowed domains | the stand-in, or the Resend sender to the allowed domains | none until the owner approves live email, then the Resend sender |
| Customer AI | the owner's standing allowance (decision 0021) | off, unless the owner records an allowance for staging | off until the owner approves a budget |
| Who can reach it | the development site | everything, behind sign-in, kept out of search engines | the health check only, until the launch change |

The private production rehearsal becomes the production profile before launch: the same checks, and the
same health check only. The launch change (its own row, applied only on the owner's approval) is what
opens it: [its design](launch-change.md) gives production its launch capabilities, past the table's, only
once the owner's approval of the launch is in the code (`LAUNCH_APPROVAL`).

## What each guard becomes

Each product guard asks for one capability, and one table says which profile allows which. Development
keeps everything it has today.

| Capability | What it covers | Development | Staging | Production |
| --- | --- | --- | --- | --- |
| Development tooling | the operator scripts outside the API image, the schema push, the development backup cycle, the development migration appliers, the crash harness, `/api/development/*` | yes | no | no |
| Customer features | reading the catalogue, saved templates, documents, files and exports, the workspace's data download, tasks and reminders, support, the requirements check | yes | yes | after the launch change |
| Privacy | starting, resuming and reconciling an erasure | yes | the owner's decision (below) | from the launch change, before any customer signs up |
| Payments | checkout, payment events, refunds, disputes and reconciliation | test mode | test mode | live, only after the owner approves live payments |
| Messages | the outbox and its dispatcher | mailer, stand-in or Resend | stand-in or Resend, to the allowed domains | the Resend sender, only after the owner approves live email |
| Customer AI | the drafting assistant | the standing allowance | only under an allowance the owner records for staging | only after the owner approves a budget |
| Operational jobs | the eleven jobs above, on the queue's schedule | yes | yes, with the providers above; the sources', the guidance's and the preparations' jobs only with the content tools | only those whose provider the owner approved, from the launch change |
| Content and owner tools | the publisher, the staff library, the owner's sign-offs and checks, prices, bundles and settings, the source register and reviews, acceptance reviews, retained drafts | yes | the owner's decision (below) | the owner's decision (below) |
| Page timing | counting the timings the public pages report of real visits, where `VALO_PAGE_TIMING` is on too ([page timing](page-timing.md)) | yes | no | from the launch change, once the owner turns it on |

Content stays development-only because the owner's decisions 0014, 0017, 0018 and 0020 scope its gates
to development, and changing where content may be released is the owner's to decide.

## How content reaches staging and production (the owner's decision)

- **A. Carry what development released** (proposed). A release package names exact versions with their
  digests, their approvals and their source checks. Development exports it; staging or production imports
  it on the publisher's own connection, which checks each digest and approval again and records where the
  version came from. It adds a way to carry an approved version, not a way to approve one.
- **B. Run the gates in each environment.** The staff library and the owner's sign-offs in staging and
  production too, each with its own source checks and approvals: every piece of content is approved two
  or three times.
- **C. Production only through the reviewed route.** Decision 0014's publisher command in production,
  with its AI reviews under a budget the owner approves.

Until the owner decides, staging and production publish nothing and show an empty catalogue.

## The scheduled jobs (OPS-002)

In staging the worker runs the exports and the operational jobs on the queue's schedule, as in
development, with the providers staging allows: eight of the eleven, since the sources' captures and
checks, the guidance's daily check and the preparations are content tools, which follow the owner's
decision on content. Before launch, production keeps the rehearsal's exports
only; the launch change adds each job whose provider the owner has approved. The worker's restarts and
the web app's scaling are already tested apart from the profile (the supervisor's crash and drain tests);
the staging slice runs each job once in the staging profile.

## One migration owner (OPS-003)

- **Outside development, the API and the worker do not log in as the schema's owner.** They use a login
  of their own, `valo_service_login`, through a role that holds what they use and owns nothing: insert,
  update, delete and select on the tables they write, select only on the tables written only through
  functions (the inference ledger among them), the functions they call, and default privileges so that
  later tables follow. A reviewed migration creates it; each environment enables the login with a
  password, as it does the other logins.
- **Start-up refuses** a `DATABASE_URL` whose login is a superuser, owns the `public` schema or owns a
  table, in staging and in production. The migration command refuses a connection whose login does not
  own the `public` schema, unless the database is empty, where its login becomes the owner.
- **Development is unchanged.** The Replit database's login owns the tables, and its migrations stay by
  hand (`docs/valo/phase1-migration-plan.md`). The schema push already refuses outside development, so
  the migration command is the one way to change a staging or production schema.

## Each environment's own identity keys (OPS-001)

The identity row records the environment's sign-in instance (the host its publishable key names) and its
payment mode when the environment is first set up. Start-up refuses a configuration whose sign-in
instance is not the one recorded, a live key in staging and, once launched, a test key in production. So
a staging process pointed at production's sign-in instance, or the reverse, does not start.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The profile: `VALO_ENVIRONMENT`, one helper for the profile and the deployment markers that every guard's check goes through, the identity row's `staging`, staging's start-up checks (its own database and private files, test keys only, AI and the sandbox switches off) and the gate, open in staging and closed in production | Built (below) |
| 1b | Staging's sign-in for synthetic identities only, the host supervisor's staging mode, and the web app's staging notice | Built (below) |
| 2a | The guards: the capability table in one module, each product guard in the API asking for its capability, and a repository rule against any other check of the profile in the API's code; no profile is given anything new | Built (below) |
| 2b | Staging given payments in test mode, messages to the stand-in and the request counts, and the guards that still read `NODE_ENV` given their capabilities; privacy waits for the owner | Built (below) |
| 2c | The API image carries the repository files its readers check against (the publication policies), and staging is given the customer features | Built (below) |
| 3 | The scheduled jobs in staging (the operational jobs' capability), each run once in a test of the staging profile | Built (below) |
| 4 | One migration owner: the service login's migration, start-up's refusal of an owning login, the migration command's check, and the production rehearsal and a staging check run on the service login | Built (below) |
| 5 | Each environment's own identity keys: the record and start-up's refusal | Built (below) |

Content in staging and production waits for the owner's decision above.

## Slice 1, as built

- **The profile.** `runtimeProfile()` (`platform/valo-development-runtime.ts`) reads `VALO_ENVIRONMENT`
  with `NODE_ENV` and the deployment markers: development, staging or production, and an unnamed
  production build is production. An empty value is no name. Development is development only when the
  profile says so too. Every check of a deployment in the API goes through `deploymentMarked`, which reads
  every `REPLIT_DEPLOYMENT` variable; the repository rule `deployment-marker` refuses code that reads one
  by its name.
- **Staging's start-up** (`platform/valo-runtime-activation.ts`). `stagingConfiguration` requires the
  rehearsal's own checks of a deployed build (a pinned release, one supervised worker, its own health port,
  monitoring, trusted proxies, a signing key), staging's own database identifier and private files
  (`VALO_STAGING_DATABASE_ID`, `VALO_STAGING_PRIVATE_OBJECT_DIR`, apart from any other environment's), no
  live key of Paystack or the sign-in provider, customer AI and the sandbox switches off, and none of
  production's own settings, its activation included. Production refuses staging's settings in turn.
  `verifyStagingDatabase` requires the database's identity row to be staging's, with those files'
  fingerprint, and its export queues. The API and the worker run these at start, and the worker checks the
  database again on each round, as the rehearsal's does.
- **The identity row** may say `staging` (migration `20261128204230_runtime_identity_staging`), and the
  empty-database bootstrap marks a fresh database as staging's with `--assign-empty-staging` and
  `VALO_EMPTY_DATABASE_BOOTSTRAP=approved-empty-staging`, once.
- **The gate** (`platform/production-gate.ts`) stays shut for a production build unless it names staging; the request counts
  are written in staging as in development.
- **Not yet:** customer features, payments, messages and the operational jobs stay development-only in
  staging until slices 2 and 3 give them their capabilities, so staging serves sign-in, the health check
  and a catalogue that lists the repository's services and industries but no released template or guide.

Tests: the profile's and the markers' unit tests; staging's configuration and database checks, each
requirement refusing on its own; the migration's upgrade check; the rules' tests; and a drill
(`src/scripts/staging-rehearsal-drill.ts`, the foundation job) that migrates an empty database with the
release's command, refuses to start staging on it until the operator's bootstrap command marks it (the
command refuses the rehearsal's option in staging, and a second run), then starts the built API and worker
as staging, finds them serving past the health check, and finds the worker out of service while the
database's identity row is not staging's.

## Slice 1b, as built

- **Test accounts only.** In staging, a customer's or a member of staff's sign-in is refused (403) unless
  the account's verified main address is at a domain reserved for testing (RFC 2606 and RFC 6761: the
  `example` domains, `.test`, `.example`, `.invalid` and `localhost`), the same domains the tests and
  fixtures must use (`platform/synthetic-identities.ts`, through the customers' session check and the
  staff's). The identity provider's test instance gives such accounts a fixed code, so staging needs no
  real mailbox. Every other profile lets in whoever the provider verified, as before. A refusal is never
  kept, so the same session passes once its address is a test one.
- **The host supervisor's staging mode** (`scripts/ops/runtime_host.py`). The host's `mode` may be
  `staging`, and each mode must be the profile its environment names: development with
  `NODE_ENV=development`, staging with `NODE_ENV=production` and `VALO_ENVIRONMENT=staging`, production
  with `NODE_ENV=production` and no other profile named. Staging verifies the built release as production
  does, then runs its own activation, `production-preflight --activate-staging`, which checks staging's
  configuration and binds its database before anything starts. Each activation now refuses a process of
  the other profile (`PREFLIGHT_PROFILE_MISMATCH`), so a production host cannot start staging's processes
  through the rehearsal's gate, or the reverse.
- **The web app's notice.** A web build names its profile as it names its sign-in key, from
  `VALO_ENVIRONMENT` when it is built: staging's banner says "Staging" and asks for a test account and
  made-up details, and leaves out the developer notes; every other build keeps the development banner.

Tests: the session check's and the staff check's tests in staging, with test and real addresses; the
built preflight's refusal of the other profile; the supervisor's modes and gates; and the banner's.

## Slice 2a, as built

- **One table.** `platform/profile-capabilities.ts` names eight capabilities and the profiles that have
  each: development tooling (the test fixtures and crash harnesses, the stand-ins a test puts in place of
  a provider, the isolated recovery drill, the editorial proof and the development site's own address),
  customer features (reading the catalogue and the library's released entries, and what a customer can
  buy from them), privacy (an erasure), test payments (checkout and the payment provider's events in test
  mode), the development mailer, customer AI (the drafting assistant), finite AI (the finite allocation's
  packages, the owner's approvals and its dispatcher) and content tools. Each is development's alone for
  now: `allows` is true exactly where `isDevelopmentRuntime` was, and `assertCapability` refuses as
  `assertDevelopmentRuntime` did, so nothing changes in any profile. Production has none until the
  launch change, and a test refuses a table that gives it one.
- **Every guard asks for its capability.** The 68 checks in 45 files of the API's code that called
  `assertDevelopmentRuntime` or `isDevelopmentRuntime` now ask `allows` or `assertCapability`; the
  sources' captures and checks and the guidance's daily check are content tools, so staging runs none of
  them when it is given the operational jobs.
- **A repository rule**, `profile-capability`: outside the files it lists, each with why, the API's code
  calls neither `assertDevelopmentRuntime`, `isDevelopmentRuntime` nor `runtimeProfile`, and reads
  neither `NODE_ENV` nor `VALO_ENVIRONMENT`. The list holds the profile's own helpers, start-up, the gate,
  the private files' roots, the sign-in check and proxy, the logger and the request counts, and five
  guards that read `NODE_ENV` as they always have until slice 2b gives each its capability: the
  development pages, the reconciliation of erased files, the operational jobs' schedule, the stand-in
  sender and the development site's address over http. A listed file that no longer reads the profile
  comes off the list. The operator scripts and the web app keep their own checks. (This said the scripts
  were all outside the API image, but the image holds some of them. Since 17 December 2026 this rule and
  `deployment-marker` also read the operator commands the image holds, as its build names them, and the
  list names the four that check their own profile: the empty database's bootstrap, the preflight, the
  host's checks and the export retention inventory.)

Tests: the table's (development keeps every capability and production none; until staging is given
one, each is allowed exactly where development's own check allows it; settings that name no profile
are refused every capability) and the rule's.

## Slice 2b, as built

- **Staging's first capabilities.** The table gives staging three: payments in test mode; the stand-in
  sender, a new capability, which records a message as sent and sends nothing; and the request counts
  that the alerts read, a capability of their own, which staging kept counting as before. A capability
  that staging has is refused in production with `PROFILE_CAPABILITY_REQUIRED`; one that only development
  has, as before.
- **Payments in test mode.** Staging sets each of its three sandbox switches to `true` or `false`, and
  one that is on needs Paystack's test key; a live key refuses to start, as in slice 1. With checkout's
  switch on, staging asks Paystack for a checkout as development does. Customer AI stays off.
- **The guards that read `NODE_ENV`** now ask for their capability: the development pages (development
  tooling, so staging and production answer 404), the reconciliation of erased files (privacy), the
  stand-in sender, the development site's address over http (development tooling) and the request
  counts. Each answers as before in development, staging and production; settings that name no profile,
  such as a test's, now get none of them. The operational jobs' schedule waits for slice 3.
- **The customer features wait for slice 2c.** Given to staging, they made the drill's catalogue answer
  503: the catalogue and the library check each released version against the publication policies' files
  (`docs/specification/master-execution-prompt.txt` and `docs/valo/policies/`), which 14 of the API's files
  read from the repository at run time, and the API image carries no `docs/` folder. A deployed API needs
  them before it serves any content, staging now and production at launch.
- **Privacy stays development's.** Staging's accounts are the identity provider's, whose identifiers do
  not start `synthetic-` or `privacy-fixture-`, and an erasure refuses any other (AGENTS.md section 8), so
  an erasure in staging needs the owner's decision (point 6).

Tests: the table's (staging has exactly these three, and each refusal names its kind); staging's start-up
with its switches and keys; a checkout in staging, refused with a live key, the switch off or in
production; the stand-in in staging; and the drill's development pages, which staging does not serve.

## Slice 2c, as built

- **The API image carries the repository's documents** (`Dockerfile`): the `docs/` folder, beside the
  migrations, so that the API, which starts in `artifacts/api-server`, finds the publication policies and
  the files beside them in the folder above its own, as it does in development. The image check
  (`scripts/ops/check-container-images.sh`, CI's container images job) compares every file of the image's
  `docs/` with the repository's, as it compares the migrations, and the release manifest
  (`scripts/ops/release_manifest.py`), which a host checks before it starts staging or production, pins
  the documents as one digest, as it pins the web app's build.
- **Staging is given the customer features**, so it reads what its own database has released, as
  development does, each version checked against those files. Nothing is released there yet: content
  reaches staging only by the owner's decision (point 1).
- **The drill starts the API and the worker where the image does**, in the API's own folder below the
  repository's documents, and staging's catalogue answers with nothing released.

Tests: the table's (staging has the customer features too); the library search in staging, which lists
what its own database has released, and in production, which lists none of it; the release manifest's
(a changed, added, removed, renamed or linked document, or none, is not the release); and the image
check.

## Slice 3, as built

- **The operational jobs' capability.** The table gives development and staging a capability of its own,
  the operational jobs' schedule. Each of the eleven tasks names what else it needs, the capability its own
  code asks for (`OPERATIONAL_DOMAIN_NEEDS`, `modules/operations`): the sources' captures and checks, the
  guidance's daily check and the preparations need the content tools; refunds, disputes, dispute actions,
  payment events and payment reconciliation, payments in test mode; reminders, the history count and
  messages, nothing more. A profile schedules a task only where it has both (`scheduledDomains`), so
  development schedules all eleven, staging eight, and production none.
- **The worker** asks for its profile's tasks, not for development: with any, it runs the schedule's
  timekeeper and works the operations queue, with as many of them at once as it has tasks. Each round it
  checks that every task it schedules has its schedule and that no other task has one
  (`WORKER_SCHEDULES_UNEXPECTED`), since that task's job would ask for a capability the profile lacks and
  fail each minute; a job for a task it does not schedule runs nothing and fails. It came off the
  repository rule's list of files that read the profile.
- **Staging's bootstrap installs them.** In the same transaction that installs the queue's schema and the
  export queues, the operator's bootstrap writes the operations queue through the schema's own function
  and a schedule for each task staging schedules, as the rows the reviewed development setup's
  `schedule` writes. Production's bootstrap writes none.
- **Each runs once in staging.** The drill's staging worker runs each of the eight on its schedule, on
  the bootstrapped database, and each succeeds; none of the three content tools has a schedule or a job,
  and the history count finds every history's digest whole. With nothing to do on an empty database, the
  jobs show that staging schedules and runs them, not what each does with real work, which their own
  tests show in development. Reminders there are held with no mailer, as in a development without one.

Tests: the table's (staging has the operational jobs too); which tasks each profile schedules, and that a
task needs both capabilities; the worker's check of the schedules and its refusal of a job it does not
schedule; the bootstrap's queue and schedules against those the reviewed setup writes, in the database;
and the staging drill.

## Slice 4, as built

- **The service login** (migrations `20261128233056_service_login` and `20261128233320_service_rows`).
  `valo_service` holds what the API and the worker use and owns nothing: reading and writing the rows of
  every table in `public`, except the inference ledger's two tables and the database's identity row, which
  it only reads, since the ledger is written through its functions, which run as their owner, and the row
  only by the bootstrap; the sequences; calling every function, as the owner can; and, by default
  privileges, the same on what later migrations create. `valo_service_login` is a member of it and of
  nothing else, uses its privileges without switching roles, and cannot log in until an environment gives
  it a password with `lib/db/scripts/service-login.mjs`; with `--check` that script changes nothing and
  lists every way the login could administer the database, own or change the schema, or miss what the API
  and the worker use. The migration stops if either role exists already: roles belong to the whole
  cluster, and one environment's service login must not be another's. Row security lets the role reach
  every row through a policy of its own beside each
  workspace policy, `serviceRowPolicy` in the schema, rather than by bypassing row security, which not
  every provider lets a role do. The scoped role of customer requests is no member of it, and the
  row-security check now refuses a table with row security that lacks that policy, and any policy other
  than the workspace one and the service role's own.
- **Start-up refuses an owning login** in staging and production (`verifyRuntimeLogin`,
  `platform/valo-runtime-activation.ts`): one that administers the database or bypasses row security,
  can create schemas or objects in `public`, or is a member of the owner of `public` or of any table, with
  `STAGING_DATABASE_LOGIN_OWNS_SCHEMA` or `PRODUCTION_DATABASE_LOGIN_OWNS_SCHEMA`. The API checks it before
  the database's identity row, and the worker each round. Development keeps its owning login.
- **The migration command refuses a login that does not own every table there is**
  (`MIGRATION_LOGIN_NOT_OWNER`), before it reads the ledger, so the API's own login never migrates; on an
  empty database its login becomes the owner. The design above named the `public` schema; every table is
  the closer test, since PostgreSQL 15 and later give `public` to the database's owner, whoever owns the
  tables.
- **The bootstrap runs on the migration's login** (`VALO_MIGRATION_DATABASE_URL`, refused while unset)
  and, in the transaction that installs the queue's schema, gives the service role the rows, sequences and
  functions of `valo_jobs`, and the same on the tables later made there by that login.
- **The drills run on it.** The production rehearsal and the staging drill enable the login with its
  script and start the built API and worker on its connection string; each first starts the API on the
  owning login and finds it refused with its profile's code. The staging worker runs its eight jobs on it,
  and goes out of service once the login is let create databases, until that right is taken away.
- **Its password reaches no serving process.** The host supervisor keeps `VALO_SERVICE_LOGIN_PASSWORD`,
  and the workspace login's password, which it did not before, from the API, the worker and the web app,
  as it does the other logins' passwords.
- **Not changed:** development and its login, the other logins, and the Replit development database,
  which takes the two migrations by hand ([their note](../valo/migration-service-login.md)).

Tests: the two migrations' upgrade checks, tracked and unjournalled, which find the service login reading
every row the owner reads, writing a workspace's rows, reading the ledger and the identity row and
writing neither, and unable to create a table or a schema, switch a trigger or row security off, drop a
policy, skip the triggers in replica mode or become another role; the service login's check against
eighteen differences, and the row-security check against a dropped, a narrowed and a widened service
policy; start-up's refusal, and the plan's, as unit tests; the migration command's refusal of a login that
does not own the tables, against PostgreSQL; the login's rotation, revocation and restoring; the host
supervisor's; the postgres job's check of its own database; and the two drills.

## Slice 5, as built

- **The record** (migration `20261129011235_runtime_identity_keys`). The identity row has two more
  columns: `signin_instance`, the sign-in provider's instance the configuration signs in with
  (`signinInstance`, `platform/valo-runtime-activation.ts`), and `payment_mode`, `test` or `live` from
  Paystack's secret key (`paymentMode`, which refuses any other key, `PAYMENT_KEY_INVALID`); each is empty
  without its key. A test key's instance is the host it names, read with the provider's own parser; a live
  key's is the one the provider derives from the site's own host, `clerk.` and the host of
  `VALO_TRUSTED_ORIGIN`, as the API's identity middleware and the web app do, whatever host the configured
  key names. A key that is not a publishable key or names no host is refused (`SIGNIN_KEY_INVALID`), and so
  is a live key without the site's https origin (`SIGNIN_SITE_ORIGIN_REQUIRED`).
  The row's new check takes only a lower-case host name and those two modes, keeps both empty on a
  development row and refuses `live` on a staging row. The empty-database bootstrap fills both when it
  marks a database as staging's or the rehearsal's.
- **Start-up refuses another instance or mode.** `verifyStagingDatabase` and `verifyRehearsalDatabase`
  compare the row's two keys with the configuration's, after its identity, with
  `STAGING_SIGNIN_INSTANCE_MISMATCH` and `STAGING_PAYMENT_MODE_MISMATCH` (`PRODUCTION_…` for the
  rehearsal). The API checks them at start and the worker on each round, as it checks the rest of the
  row, so a staging process given production's sign-in key, or the reverse, does not start, and neither
  does one whose payment key was added, taken away or moved to the other mode, nor production once its
  site has moved to another host, until the new instance is recorded.
- **The operator records a key added or changed later**, with the bootstrap command on the migration's
  login: `--record-staging-keys` with `VALO_IDENTITY_KEYS_RECORD=approved-staging-keys`, or
  `--record-rehearsal-keys` with `approved-rehearsal-keys`. It checks the configuration as start-up does,
  so a live key never reaches staging's record, records its two keys only on a database already marked as
  that environment's own, with its files, and verifies the database as start-up will, in one transaction;
  it prints the keys it replaced and the ones it recorded. A failure prints the command's own reason after
  its code, for the bootstrap's options too, and never a driver's message.
- **Not done here:** refusing a test key in production once launched belongs to the reviewed launch
  change; until then production serves only the health check, and the rehearsal records the mode it is
  given. A key rotated within the same instance and mode needs nothing recorded.

Tests: the keys' parsing and start-up's refusals, each on its own, for staging and the rehearsal; the
bootstrap's record and the operator's command, refused without its approval word or with the other
environment's, with a live key, with a key that names no instance and on a database that is not the
environment's own; the migration's upgrade check, tracked and unjournalled, which finds every row kept,
each malformed or forbidden pair refused and the service login reading the keys and changing neither; and
the staging drill, which finds the bootstrap's record, staging refused at start on another sign-in
instance, and a payment key added later refused until the command records it, and recorded as none once
taken away.

## The owner's points

1. **How content reaches staging and production:** A, B or C above. A is proposed.
2. **Hosting staging is a cost** (AGENTS.md section 1). Every slice is built and tested in CI without it;
   running staging anywhere needs the owner's approval of the host.
3. **A sign-in instance for staging**, in test mode, with its keys in staging's secret store; and
   production's live instance for launch. Both are accounts only the owner can create.
4. **Who acts as the owner in staging and in production**, for prices and settings: a staff account with
   the system role and a second factor in each, once the owner decides how content and owner tools reach
   those environments.
5. **Whether staging may use AI** under a small allowance of its own, counted apart from development's.
6. **Whether an erasure may run in staging.** Its accounts are the identity provider's test accounts,
   whose identifiers are not synthetic, and an erasure refuses any identifier that is not; letting it
   erase them needs the owner to widen that rule for staging.
