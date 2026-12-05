# Applying the service login migrations to the development database

`20261128233056_service_login` and `20261128233320_service_rows` give the API and the worker a login of
their own for staging and production, one that owns nothing
([launch profiles](../architecture/launch-profiles.md), slice 4; OPS-003). They come after the staging
identity migration (`20261128204230_runtime_identity_staging`, [its note](migration-runtime-identity-staging.md))
in the journal. Neither has been applied to the Replit development database yet.

- The first creates two roles. `valo_service` holds what the API and the worker use and owns nothing:
  reading and writing the rows of every table in `public`, except the inference ledger's two tables and
  the database's identity row, which it only reads; the sequences; and calling every function, as the
  schema's owner can. `valo_service_login` is a member of it and of nothing else, and cannot log in until
  an environment gives it a password. Neither role can administer the database or bypass row security.
  If either already exists, the migration stops: roles belong to the whole PostgreSQL cluster, and one
  environment's service login must not be another's, so each environment's database needs a cluster of
  its own. It gives the service role the same rights on the tables, sequences and functions that later
  migrations create, as the login that runs them, and writes its policy on `valo_privacy_redactions`,
  whose policies are written only in SQL. On PostgreSQL 14 and earlier, which let every role create
  objects in `public`, the service login's check reports that, and start-up refuses the login, until an
  operator takes the right away (`REVOKE CREATE ON SCHEMA public FROM PUBLIC`).
- The second adds one policy to each of the other 51 tables with row security, `valo_service`, which
  lets that role reach every row, as the schema's owner does. The scoped role of customer requests is no
  member of it, so customer requests still reach only their own workspace's rows.
- Neither changes a row.

**Without these migrations, nothing changes in development.** Development keeps its owning login, and
nothing there connects as the service login. Staging and production refuse to start unless
`DATABASE_URL` logs in as a login that owns nothing, so their databases take these migrations through
the release's migration command before anything starts there.

The Replit development database has no Drizzle ledger. Follow the existing procedure in
[phase1-migration-plan.md](phase1-migration-plan.md), one file at a time:

1. Confirm the database is at the staging identity migration, and that neither role exists:
   - `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = 'valo_runtime_identity_environment_check'`
     names `staging`;
   - `SELECT count(*) FROM pg_roles WHERE rolname IN ('valo_service', 'valo_service_login')` returns 0.

   Confirm too that the application's login can create roles, as it did for the earlier logins.
2. Pause writes and the worker. Take a fresh encrypted backup.
3. Apply the first file inside a transaction, from the repository root:

   ```sh
   PGOPTIONS='-c lock_timeout=5s -c statement_timeout=60s' \
   psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 --single-transaction \
     -f lib/db/drizzle/20261128233056_service_login.sql
   ```

4. Apply the second the same way, `lib/db/drizzle/20261128233320_service_rows.sql`.
5. Check, with the same `DATABASE_URL`, that `node lib/db/scripts/service-login.mjs --check` prints
   `no gaps`, and that `node lib/db/scripts/workspace-row-security.mjs` passes as before. Do not give the
   login a password here: nothing in development uses it.
6. Record the target, commit, the files' hashes, operator, result and time outside customer logs. Do not
   add rows to `drizzle.__drizzle_migrations`.
7. Start the API and the worker again.

In staging and production, enable the login after the release's migration command has applied these
migrations: store a password of at least 24 printable ASCII characters as `VALO_SERVICE_LOGIN_PASSWORD`,
run `node lib/db/scripts/service-login.mjs --print-url` with the migration's own connection string as
`DATABASE_URL`, and store the printed string as the API's and the worker's `DATABASE_URL`. The migration's
connection string stays `VALO_MIGRATION_DATABASE_URL`, for the migration and bootstrap commands alone.

To undo them on the development database, drop the `valo_service` policy from each table that has one,
revoke what the first migration granted and the default privileges it set, revoke `valo_service` from
`valo_service_login` and drop both roles. Code from before these migrations never names either role.

Never run the full migrator against this database and never write ledger rows.
`lib/db/scripts/phase1-migrations.test.mjs` checks both on tracked and unjournalled databases: that an
interrupted migration leaves no role behind and keeps every row; that a role of either name already there
stops the first; that after them the service login reads every row the
schema's owner reads, writes a workspace's rows, reads the ledger and the identity row and writes neither,
cannot create a table or a schema, switch a trigger or row security off, drop a policy, skip the triggers
in replica mode or become another role, and is held to the guards as anyone is, a dispute action staying
immutable; that before the second it reaches none of a secured table's rows; and that customer requests
still reach only their own workspace's rows. Another test there gives the service role privileges it must
not have and takes some it needs, and the service login's check finds each of the eighteen differences.
