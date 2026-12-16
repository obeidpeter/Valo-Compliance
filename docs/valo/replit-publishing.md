# Publishing Valo on Replit

The recommended path is a **clean, private release project using the existing production database**. Leave the new project's built-in development database empty. Point the running app at the original project's production database through Valo's two restricted connections. This avoids recreating the development database's schema for Replit to copy, provided the new project's Publish pane proposes no managed database creation, copy or migration. Verify that condition and the desired hostname before adopting this route.

Replit reported that build `475d4e47` of `53b1b1e8` stopped before its application build when a policy referenced the missing `valo_service` role. The provider reported rolling the copy back to an empty production database. Confirm the existing target in the database-owning project before making changes.

## Quickstart: $0-extra-cost live preview on Replit Autoscale (`VALO_ENVIRONMENT=staging`)

To publish a live, password-free or test-authenticated preview on `https://<your-app>.replit.app` at **$0 extra cost** (using Replit Autoscale scale-to-zero + a free external Neon PostgreSQL 16 database or clean Replit Postgres + your existing Replit App Storage bucket) without modifying `LAUNCH_APPROVAL` or merging into `main`:

1. **Provision an empty PostgreSQL 16 database** (for example a free [Neon](https://neon.tech) project, copying its **Direct** connection string, not `-pooler`) and note your Replit App Storage bucket ID (`replit-objstore-...` from `.replit`, if attached) and intended `https://<your-app>.replit.app` URL.
2. **Run the turnkey operator setup script** from a clean checkout of `feature/valo-p0-foundation` (keeping credentials in environment variables, never on the command line):

```sh
export VALO_MIGRATION_DATABASE_URL="postgresql://..."
# Optional Clerk test-mode keys for @example.com / .test sign-in on staging:
# export CLERK_PUBLISHABLE_KEY="pk_test_..."
# export CLERK_SECRET_KEY="sk_test_..."

python3 scripts/ops/replit_publish_setup.py \
  --profile staging \
  --trusted-origin "https://<your-app>.replit.app" \
  --default-bucket "replit-objstore-<your-bucket-uuid>" \
  --bundle-dir "/tmp/valo-autoscale-bundle" \
  --secrets-out "$HOME/.local/state/valo-replit/deployment-secrets.env"
```

The script automatically:
- Exports the verified Autoscale release bundle (`.replit` + `.valo-release-source.json`) into `--bundle-dir`.
- Hardens default `PUBLIC` `CREATE` privileges if needed on a fresh empty database, runs `database-migrate.mjs --preflight-empty`, applies all release SQL migrations, and verifies `--check`.
- Generates distinct random SCRAM-SHA-256 passwords for `valo_service_login` and `valo_workspace_login`, verifies row-level security and advisory-lock target equivalence, bootstraps the database as `staging`, and runs `production-preflight.mjs --activate-staging` as `valo_service_login`.
- Writes the exact Replit Deployment Secrets to `--secrets-out` (`0600`) without printing any secret to the terminal.

3. **Upload and publish on Replit Autoscale:**
   - Sync `/tmp/valo-autoscale-bundle` into a clean Replit project (leaving Replit's built-in development database unused so Replit's Publish pane proposes zero database copy/diff).
   - In **Tools → Publishing → Autoscale**, set **Max machines = `1`**, Build command `python3 scripts/ops/replit_release.py build`, Run command `python3 scripts/ops/launch_rehearsal.py --replit-autoscale`, and paste the key-value pairs from `$HOME/.local/state/valo-replit/deployment-secrets.env` into **Deployment Secrets**.
   - Click **Publish**. Replit's `GET /` probe receives HTTP `200` from the Next.js web app (`X-Robots-Tag: noindex, nofollow, noarchive`), `/api/healthz` returns HTTP `200` with `X-Valo-Worker: paused`, custom edited documents render and download inline as **Word (`.docx`)** and **PDF (`.pdf`)** files (with **Print preview** also available), and Autoscale scales to zero when idle.

**Operational notes for `staging` vs. `$0` public launch on Autoscale:**
- **Sign-in keys & test-email scope:** Supply a matching Clerk test pair (`CLERK_PUBLISHABLE_KEY=pk_test_...` and `CLERK_SECRET_KEY=sk_test_...`) before building so `/workspace/*` loads cleanly. In `staging`, `admitsIdentity()` intentionally restricts workspace sign-in to RFC 2606 / `.test` synthetic emails (`@example.com`, `@example.org`, `.test`) so real personal emails never enter staging.
- **Catalogue scope:** An empty `staging` database serves all 12 built-in guided document starters, the Requirements Checker, Tasks & Reminders, built-in industries/services, and inline Word (`.docx`) and PDF exports immediately, while `/library` holds 0 promoted articles/templates (because `valo_import_catalogue_release` is restricted to `production-rehearsal`).
- **Moving to `$0` public Production Autoscale:** When ready to serve real emails and the signed 122-item catalogue (82 guides + 40 templates) at `$0` extra cost (with paid checkout, Customer AI, email, and the Reserved VM worker still off), complete the 7 checks in [launch-checklist.md](launch-checklist.md), record `LAUNCH_APPROVAL`, run `production-bootstrap --launch-production`, and republish on Autoscale with `VALO_ENVIRONMENT=production`.

## 1. Select the release and the host

Record the approved full Git commit, intended Replit project, public hostname, database, region, access setting and operator. Choose Autoscale to serve the website and API with the background worker paused, or Reserved VM to run the worker continuously. In Publishing, check the account's compute, transfer, database and storage allowances. For a release conditional on zero extra charges, require evidence that the account can enforce that condition for this project throughout its deployment. A remaining credit balance, a cost estimate and an alert each leave room for overages. [Hosting decision](../architecture/decisions/0005-hosting-without-spend.md) · [Replit publishing costs](https://docs.replit.com/billing/deployment-pricing) · [Replit spending controls](https://docs.replit.com/billing/managing-spend)

From the trusted checkout prepare the approved commit in a **new directory**. Supply absolute paths and substitute the full 40-character commit for `$release_sha`. Record the resulting `VALO_RELEASE_SHA` and `VALO_RELEASE_SOURCE_SHA256` outside the upload and configure the same values for build and run.

```sh
python3 scripts/ops/replit_source.py prepare "$checkout" "$release_sha" "$new_output"
```

For Autoscale, add `--profile autoscale` after `prepare`. The command writes the chosen profile as the root `.replit`. The source receipt covers this file, and the website build records whether the worker is paused. Use the two pins from this export when changing deployment type. Replit can remove deployment secrets on a type change, so confirm the new Publishing settings before building.

When Replit has attached App Storage, pass `--default-bucket` with the existing `objectStorage.defaultBucketID` shown in the workspace `.replit`. This binds that project setting to the source receipt. Use the resulting pins for the release build and startup. A different bucket or a changed deployment command fails verification.

The Autoscale workspace **Run** button starts the compiled website and API on the private development URL. It uses an isolated PostgreSQL database named `valo_preview` with a private Unix socket, its own development identity and local, digest-checked editorial evidence. The operator prepares these under `~/.local/state/valo-customer-preview`, records the source and database pins in `release.json`, and builds the verified source with the workspace's test sign-in key and development origin. The default build serves the preview with zero workers. The deployment command separately checks the production connections, database identity and launch approval. [Replit project configuration](https://docs.replit.com/references/project-setup/configuration)

For file exports while the private workspace is awake, back up the isolated database, then run the queue operator `src/scripts/queue-migration.ts apply-workspace-preview` from the API package with the preview operator's local socket connection, development environment and `VALO_WORKER_TOPOLOGY=replit-workspace-preview`. It checks the database identity against the private receipt and installs the reviewed queues in one transaction. Build the pinned source with `python3 -B scripts/ops/replit_preview.py build-with-worker`. **Run** then starts one supervised consumer. Verify its loopback readiness on port 8082 and download a sample Word and PDF export. Files are private to this workspace. The three recurring jobs handle reminders, queued messages with delivery disabled, and history integrity. Stopping the workspace stops the consumer. A standard Autoscale build selects zero workers again.

Replit can replace the workspace machine and its home directory. For a persistent private preview, prepare its `pgdata`, `release.json`, `publication` and `exports` in the owner-only project directory `.local/valo-private-preview/runtime`. Provision the preview's own owner-readable `privacy-keyring` in that directory and retain its versions with the database backup. The API and worker use it to verify the same privacy records across restarts. Git and the Replit publication bundle exclude this directory. The launcher creates the Unix socket directory and a fresh session secret under the machine's private home, verifies the pinned database identity, and starts the stored database. Use this profile for development data only.

The prepared directory supplies the release `.replit` and tracked release inputs. Import those files into the approved clean project. Remixing the original can bring its development data along. The original preview workspace holds development overrides, private operational material and separate secrets. Preserve that workspace and its paused worker. Confirm the approved source-only project can use restricted connections to the existing production database and the intended domain. Transferring an existing hostname may require action in the original project's Publishing settings.

## 2. Establish the database target

**Source-only project.** In the **original database-owning project's Database pane**, select **Production → Settings**. Record the provider's instance or branch identifier and database name. In the clean project, verify the built-in development database is unused and the intended hostname and deployment secrets are selected. Replit documents externally accessible production connection strings and creates managed production databases on current infrastructure when development contains data. Its public instructions do not establish a universal “None” option that detaches an existing managed pair. Confirm the Publishing plan for this project before continuing. [Replit connection details](https://docs.replit.com/features/data-and-storage/connection-details#connect-an-external-tool) · [Managed and external database connections](https://docs.replit.com/features/data-and-storage/development-and-production)

**Managed-pair fallback.** If Replit requires managing both sides of the intended deployment, verify the owning project, provider identifier, endpoint and database name for the **exact development and production pair displayed in Publishing**. These targets must have separate PostgreSQL role namespaces when the same Valo migrations create roles in both. Only production receives the rehearsal identity. Use the managed comparison in section 4. [Replit schema publishing](https://docs.replit.com/features/data-and-storage/publish-database-changes)

Connect through a trusted operator environment using the **direct** production connection from Settings. The migrator holds a session advisory lock, which requires the same server connection throughout. Record the provider project and target ID, database name, PostgreSQL version and authenticated owner role. Check that the database has no application tables, Valo roles or existing queue/ledger on a first installation. On a repeat installation require the expected migration ledger and known database identity. Pin a fresh recovery point and preserve the current database and private files before an upgrade. [Replit connection pooling](https://docs.replit.com/features/data-and-storage/development-and-production#connection-pooling) · [Release and rollback](release-and-rollback.md)

Rehearse the same release on an isolated empty PostgreSQL instance using the privileges the actual provider gives the operator. Confirm the operator can create Valo's roles, assign the reviewed memberships, install the functions, triggers and grants and initialise the queue. Replit documents publishing limitations and manual SQL access to production, but does not guarantee sufficient role privileges on every project. A permission failure requires a provider-supported migration owner or an approved compatible PostgreSQL target. [Replit's unsupported database objects](https://docs.replit.com/help/troubleshooting/databases#unsupported-database-objects)

## 3. Apply and verify the release's SQL

Build the pinned release on a trusted release machine using its frozen dependencies. In a separate operator shell set `VALO_MIGRATION_DATABASE_URL` to the confirmed production owner connection. Keep traces off and each credential in its intended secret store. For a **first installation**, run the following read-only check at the release root. Require exit 0. Repeat installations begin with the ledger check below.

```sh
node artifacts/api-server/dist/database-migrate.mjs --preflight-empty
```

This check requires PostgreSQL 16 or later, an empty writable target, the database owner with role-creation rights, and ownership and creation rights for the public schema under the release's checks. It also checks that the release roles do not already exist, that `PUBLIC` cannot create database or schema objects, and that the non-superuser owner's `createrole_self_grant` is empty. Record the returned gaps and resolve them with the database operator or provider before installing. An isolated PostgreSQL rehearsal can establish that the release works with those privileges. Only running the check with the intended Replit production connection verifies that host.

Inspect the ledger, apply the reviewed files and inspect it again.

```sh
node artifacts/api-server/dist/database-migrate.mjs --check
node artifacts/api-server/dist/database-migrate.mjs
node artifacts/api-server/dist/database-migrate.mjs --check
```

The first check returns 3 for pending migrations, 0 for a fully applied release and 1 for a refusal or failure. Apply only after the target, backup and preflight pass. Require the last check to return 0. If a file fails, preserve its name, error code and recorded count, identify the cause and resume through the same command. An untracked nonempty database or a changed migration digest requires investigation. [Migration command and ledger](../architecture/packaging.md)

Read `SELECT instance_id, environment FROM public.valo_runtime_identity` as the operator. An initial release migration creates a fresh instance UUID with a development placeholder marker. Set `VALO_PRODUCTION_DATABASE_ID` to **this UUID**. In the operator shell supply the rehearsal settings in section 5, including `PORT=8080`, `VALO_FRONTEND_PORT=20147` and `VALO_WORKER_HEALTH_PORT=8082` for the configuration check. Set `VALO_EMPTY_DATABASE_BOOTSTRAP=approved-empty-rehearsal`. Run the following once on the verified empty business database. Remove the bootstrap opt-in immediately afterwards.

```sh
node artifacts/api-server/dist/production-bootstrap.mjs --assign-empty-rehearsal
```

Require the same UUID and the `production-rehearsal` marker, expected storage fingerprint, identity binding and reviewed queue configuration. Record evidence with dates and release SHA. [Rehearsal bootstrap and key rotation](phase2-production-activation.md)

Enable the existing runtime roles with distinct randomly generated passwords meeting the login scripts' requirements. In the **operator shell only**, source `VALO_SERVICE_LOGIN_PASSWORD` and `VALO_WORKSPACE_LOGIN_PASSWORD` from the secret manager. Run the scripts without printing connection strings.

```sh
DATABASE_URL="$VALO_MIGRATION_DATABASE_URL" node lib/db/scripts/service-login.mjs --check
DATABASE_URL="$VALO_MIGRATION_DATABASE_URL" node lib/db/scripts/workspace-row-security.mjs
DATABASE_URL="$VALO_MIGRATION_DATABASE_URL" node lib/db/scripts/service-login.mjs
DATABASE_URL="$VALO_MIGRATION_DATABASE_URL" node lib/db/scripts/workspace-login.mjs
```

Construct the two deployment URLs in a secret manager from the confirmed target endpoint, database and provider TLS options, substituting the following usernames and their respective URL-encoded passwords. Test actual connections as each login. Confirm `current_user` and `current_database()` match their assignments, and that the service connection sees the UUID read through the operator connection.

| Binding | Expected login and use |
| --- | --- |
| `VALO_MIGRATION_DATABASE_URL` | Schema owner. Operator-only migrations and bootstrap. |
| `VALO_SERVICE_DATABASE_URL` | `valo_service_login`. Replit supervisor supplies the restricted connection to the API and worker. |
| `VALO_CUSTOMER_DATABASE_URL` | `valo_workspace_login`. Authenticated customer requests run with workspace row scope. |

Prove that all three connections reach the same running database, including through a provider pooler. Open a transaction in the operator session and take a PostgreSQL transaction advisory lock with `SELECT pg_advisory_xact_lock(:key_a, :key_b)`, substituting two freshly generated signed 32-bit integers. Hold it while a session using **each** deployment URL runs `SELECT pg_try_advisory_xact_lock(:key_a, :key_b)` with those exact integers. Both must return false. Roll back the operator transaction, then check each deployment URL again in turn, in autocommit. Both must now return true. Connection errors or different results leave the target unverified. This also works for a customer login whose privileges exclude the identity row. Check customer workspace isolation separately against synthetic fixtures on the isolated rehearsal target.

## 4. Inspect what Replit would change

**Source-only project.** In Publishing, confirm there is no managed database creation, development data copy or generated schema change. Verify the restricted app connections reach the existing production instance using section 3. Check the production functions, triggers, RLS policies and grants against the clean reference release and retain the ledger and queue evidence. With those conditions met, proceed to section 5. If the pane proposes a managed change, cancel and resolve the project binding or use the fallback below. Setting another runtime URL alone does not change a managed publish plan.

**Managed-pair fallback only.** Disable the option to seed production with current development data wherever it appears. Replit still compares the actual development and production `public` schemas. Require an empty comparison for this release because Valo's pinned migrator has already applied the release. [How Publish compares databases](https://docs.replit.com/features/data-and-storage/publish-database-changes)

1. Compare the supported public catalogues of the two databases displayed in the Publish pane. Check tables, columns/defaults, constraints, indexes, views, enums, sequences and RLS policy names and predicates. A practical starting point is to run `pg_dump --schema-only --schema=public --no-owner --no-privileges --no-comments` with the same client version for each connection, saving the output privately. Use ordinary PostgreSQL client settings or a private service file to select the database. Run the development side inside its project when the provider scopes access there. Compare the SQL as text, allowing for client headers and randomized dump restriction markers. Never execute either dump. Use a separately migrated reference database for the approved commit to identify which side diverges. Grants and role memberships need the independent checks below.
2. Independently verify the production functions, non-internal triggers, restricted-role memberships and grants, enabled/forced RLS flags and `USING` and `WITH CHECK` predicates against that reference. Check the migration ledger and bootstrap's queue schema as well. A clean public-schema diff or matching object counts cannot prove these controls survived. [Replit's comparison limits](https://docs.replit.com/help/troubleshooting/databases#unsupported-database-objects)
3. If the panel proposes SQL, cancel the deployment. Identify the specific difference. Development-only tables or columns can be genuine drift. Preserve the original development data. Either add an independently reviewed Valo migration for a product change, or use a **separate clean release-development database** migrated to the same commit to serve as the comparison source. This second choice needs a distinct cluster and confirmation of the production target in this project's Publish pane. Preview again. Cancel any proposed drop, rename, policy rewrite, schema overwrite or data copy.
4. If the project cannot pair the intended databases and produce an empty comparison, obtain Replit's supported project configuration, or obtain owner approval to use an independently managed PostgreSQL service and a release project without managed database synchronization. Confirm the selected host still supports Valo's roles, scripts and recovery before using that route. A new provider, workspace, public address or data transfer requires its own decision.

## 5. Configure and test the private rehearsal

### Autoscale with the worker paused

In the source-only project open **Tools → Publishing → Advanced settings** and select **Autoscale**. Use **one maximum machine** for the single-instance connection budget. Use the build command from the table below and set the run command to `python3 scripts/ops/launch_rehearsal.py --replit-autoscale`. Local port 3000 is the only external listener. The deployment starts the API, website and Caddy ingress. It never starts a worker, schedules jobs or applies migrations.

The launcher supplies `VALO_WORKER_TOPOLOGY=replit-autoscale-web` and `VALO_WORKER_REPLICAS=0`. Omit the worker health port and supervisor monitoring settings. Use the same restricted database logins, production storage, public and private sign-in settings, origin, proxy ranges and production identity checks as the rest of this runbook. The deployed API's health endpoint is the uptime probe. The private rehearsal keeps customer traffic closed until the recorded public launch approval and corresponding database identity pass verification.

Test visitors browsing the published catalogue, authenticated customers creating a draft and downloading inline Word (`.docx`) and PDF (`.pdf`) files or retrieving existing files, and the editor's print preview. With the worker paused, confirm that attempting a new background workspace archive export returns 503 without creating a queued worker job. Before choosing Public and pressing Publish, verify the account billing condition and the public launch checks in section 6.

### Reserved VM with an active worker

Use the prepared `.replit` in the clean workspace. Set Publishing to a Reserved VM **web server** with the approved access setting. Check the quoted access and cost in this account. Use the release build and run commands below. Each operates on the prepared source in the project root.

| Publishing setting | Value |
| --- | --- |
| Build | `python3 scripts/ops/replit_release.py build` |
| Run | `python3 scripts/ops/launch_rehearsal.py --replit` |
| Public port | Only local port `3000` maps to external port `80`. |
| Private ports | API `8080`, web `20147` and worker health `8082` are internal. |

Supply the recorded source and commit pins, both restricted database URLs and the verified database UUID. Set `VALO_TRUSTED_ORIGIN` and `VALO_TRUSTED_PROXY_CIDRS` for the actual HTTPS ingress. Give `VALO_PRODUCTION_PRIVATE_OBJECT_DIR` an independent private bucket/prefix, with `PRIVATE_OBJECT_DIR` naming the distinct development exclusion root. Provide a fresh `SESSION_SECRET` of at least 32 characters and separate `VALO_WORKER_MONITOR_URL` and `VALO_OPERATIONS_MONITOR_URL` capabilities. The browser needs `CLERK_PUBLISHABLE_KEY` at build time. At runtime the API needs the matching production identity instance and secret for sign-in. Retain database owner and bootstrap credentials only in the operator environment. [Runtime configuration registry](../../.env.example) · [Replit ports](https://docs.replit.com/features/project-setup/ports)

Set `NODE_ENV=production`, `VALO_ENVIRONMENT=production`, `VALO_RUNTIME_ACTIVATION=private-rehearsal-v1`, `VALO_WORKER_TOPOLOGY=replit-reserved-vm-same-app`, `VALO_WORKER_REPLICAS=1` and `VALO_EXTERNAL_MONITORING=healthchecks`. Set `VALO_CUSTOMER_AI_ENABLED`, `VALO_SANDBOX_CHECKOUT_ENABLED`, `VALO_SANDBOX_REFUNDS_ENABLED` and `VALO_SANDBOX_DISPUTES_ENABLED` explicitly to `false`. Review the production-only secret list before publishing and check for any settings inherited from development. [Production configuration and prerequisites](release-and-rollback.md#environment-profiles)

After the approved private publish, record the Replit deployment ID and commit. Request the deployed HTTPS `/api/healthz` through the approved private-access boundary. Expect HTTP 200, `mode: "production-rehearsal"` and `customerTrafficEnabled: false`. Request `/` and a customer API route and expect 503 from Valo. Replit makes an HTTP probe before marking an app live and warns that a homepage response exceeding five seconds can time out. Its guide gives neither the accepted HTTP status range nor a setting to change the probe path. Confirm Replit promotes the release with Valo's health-only policy in place. A Replit 404 or a rejected probe is a failed rehearsal. Inspect the Publish logs and resolve the routing/health configuration with Replit before opening traffic. [Replit startup health check](https://docs.replit.com/build/troubleshooting#check-health-check-timing)

Run the release's host compatibility probe with the restricted service connection, verify production private storage with the canary, exercise the production supervisor's restart/drain with synthetic activity, and confirm the worker/operations alerts reach the designated person. Verify a scheduled production backup on the approved destination and restore the database, files and subsequent erasure controls on an isolated host. Record the check results and snapshot IDs privately. [Production rehearsal checks](phase2-production-activation.md) · [Recovery and supervision](phase2-scheduled-recovery.md)

## 6. Open the website only after its launch decision

An empty migrated database holds schema and queues. The released guides, downloadable files, edition prices, licences and requirements shown on development need an approved production content process. Select and implement that process, then inspect the production catalogue, verify official sources and file digests, and test free and entitled downloads and denied access for an unentitled user. Migrations do not transfer development orders, customer workspaces, staff grants, review credentials or private files. [Content promotion decision](../architecture/launch-profiles.md#how-content-reaches-staging-and-production-the-owners-decision)

Complete the exact launch checklist, including the privacy read, accepted known issues, verified production recovery, host checks and human alert delivery. The owner's reviewed checklist approval is recorded in code against its exact digest. On that release, stop the production API and worker, confirm the verified rehearsal database is free of fixtures as required by bootstrap, and run the one-time command with `VALO_PRODUCTION_LAUNCH=approved-production-launch` in the operator shell. Remove the opt-in and confirm the database marker is `production`. [Launch checklist](launch-checklist.md) · [Launch command](../architecture/launch-change.md)

```sh
node artifacts/api-server/dist/production-bootstrap.mjs --launch-production
```

Republish the approved revision. Verify HTTP 200 from the homepage and `/api/healthz`, the homepage on desktop and mobile, the released catalogue, sign-in, scoped workspace access and private file delivery at the approved URL. Live payment, email and AI activation follow their own approvals. Keep the production deployment ID, time, release SHA and source digest, schema check results, instance UUID, redacted smoke results and recovery evidence with the release record.

## Recover from an interrupted release

For a pre-build Publish failure, confirm the actual target and current ledger before retrying. If Replit offers to overwrite production with development, cancel. After a Valo migration failure, hold writes and use the recorded ledger to fix forward. If only the serving code failed, select a prior compatible pinned release. A build without the launch approval rejects a database already marked `production`, so verify profile and database compatibility before reverting. For data damage, restore the pinned checkpoint into a new isolated target, replay newer erasure controls, verify the release and each restricted connection, then switch with explicit owner approval. [Release rollback procedure](release-and-rollback.md#rolling-back)
