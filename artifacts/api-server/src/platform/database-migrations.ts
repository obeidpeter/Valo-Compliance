import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { readMigrationFiles } from "drizzle-orm/migrator";
import pg from "pg";

/**
 * The release's own migrations, applied or checked by the command a release carries
 * (docs/architecture/packaging.md, slice 3). It reads them as Drizzle's migrator does, keeps the same
 * ledger, and applies each migration in a transaction of its own with its ledger row, under lock and
 * statement timeouts, so a failure undoes that migration alone. Drizzle's migrator would apply them all
 * in one transaction, which two of the release's migrations end themselves, leaving every later statement
 * to commit on its own. Before anything is applied it checks that the journal's migrations are in time
 * order, so that none is skipped for being older than the last one applied; that each migration the
 * database recorded is the release's own and unchanged; that a database with tables but no ledger, as the
 * Replit development database is, is never migrated from the start; that its login owns the tables there
 * are, so that the API's own login, which owns nothing outside development, never migrates, and the schema
 * keeps one owner (docs/architecture/launch-profiles.md, slice 4); and that no other migration runs.
 */
export type ShippedMigration = { tag: string; when: number; hash: string };
export type AppliedMigration = { hash: string; created_at: string | number | null };
export type MigrationRefusal =
  | "MIGRATION_ORDER_INVALID"
  | "UNTRACKED_DATABASE_REFUSED"
  | "UNKNOWN_MIGRATION_APPLIED"
  | "APPLIED_MIGRATION_CHANGED"
  | "MIGRATION_ALREADY_RUNNING"
  | "MIGRATION_LOGIN_NOT_OWNER";
export type MigrationPlan =
  { ok: true; applied: number; pending: string[] } | { ok: false; refusal: MigrationRefusal; at?: string };
export type MigrationOutcome = MigrationPlan & { shipped: number; migrated: string[] };

/** A migration failed and was undone; those before it stay applied and recorded, and `recorded` says how
 * many the ledger holds (null when it could not be read). */
export class MigrationFailed extends Error {
  constructor(
    readonly at: string,
    readonly recorded: number | null,
    readonly shipped: number,
    options: { cause: unknown },
  ) {
    super("MIGRATION_FAILED", options);
  }
}

/** How long a migration may wait for a lock, and run one statement, before it fails and is undone. */
export const MIGRATION_TIMEOUTS = { lockMs: 10_000, statementMs: 600_000 };

// Drizzle's own ledger, so drizzle-kit and the release record read what this command records.
const LEDGER = [
  'CREATE SCHEMA IF NOT EXISTS "drizzle"',
  'CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations" (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)',
];
const RECORD = 'INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at") VALUES ($1, $2)';

/** One lock for every migration of a database, across processes (PostgreSQL advisory lock). */
export const MIGRATION_LOCK = 0x56414c4f4d494752n; // "VALOMIGR"

/** The folder of the release's migrations: `lib/db/drizzle` in the nearest folder above `from` that holds
 * its journal, as in the repository and in the API image. */
export function releaseMigrationsFolder(from: string): string {
  for (let folder = from; ; folder = dirname(folder)) {
    const candidate = join(folder, "lib/db/drizzle");
    if (existsSync(join(candidate, "meta/_journal.json"))) return candidate;
    if (dirname(folder) === folder) throw new Error("RELEASE_MIGRATIONS_NOT_FOUND");
  }
}

/** The journal's migrations in its order, each with its time, its hash and its statements as the migrator
 * reads and records them. */
function releaseMigrations(folder: string) {
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  const files = readMigrationFiles({ migrationsFolder: folder });
  if (files.length !== journal.entries.length) throw new Error("RELEASE_MIGRATIONS_UNREADABLE");
  return files.map((file, i) => ({
    tag: journal.entries[i]!.tag,
    when: file.folderMillis,
    hash: file.hash,
    statements: file.sql,
  }));
}

export function shippedMigrations(folder: string): ShippedMigration[] {
  return releaseMigrations(folder).map(({ tag, when, hash }) => ({ tag, when, hash }));
}

// PostgreSQL roles belong to the cluster, including those in the release that begin with NOLOGIN.
// An empty database in the development cluster is not an independent production target.
const RELEASE_ROLES = [
  "valo_content_drafter_dev",
  "valo_content_publisher_dev",
  "valo_content_reviewer_dev",
  "valo_drafter_login",
  "valo_publisher_login",
  "valo_reviewer_login",
  "valo_workspace_scope",
  "valo_workspace_login",
  "valo_service",
  "valo_service_login",
];

/** Read-only first-publish check, before the operator runs any schema or role changes. */
export async function preflightEmptyDatabase(url: string) {
  const client = new pg.Client({
    connectionString: url,
    application_name: "valo-empty-preflight",
    connectionTimeoutMillis: 10_000,
    statement_timeout: 10_000,
  });
  await client.connect();
  try {
    const {
      rows: [target],
    } = await client.query<{
      version: number;
      owner: boolean;
      writable: boolean;
      schemaOwner: boolean;
      roleCreation: boolean;
      publicCreate: boolean;
      selfGrant: boolean;
      sharedCreate: boolean;
      empty: boolean;
      roles: string[];
    }>(
      `SELECT current_setting('server_version_num')::int AS version,
        (r.rolsuper OR r.oid = d.datdba) AND current_user = session_user AS owner,
        NOT pg_is_in_recovery() AND NOT current_setting('transaction_read_only')::boolean AS writable,
        r.rolsuper OR n.nspowner = r.oid OR
          (pg_get_userbyid(n.nspowner) = 'pg_database_owner' AND d.datdba = r.oid) AS "schemaOwner",
        r.rolsuper OR r.rolcreaterole AS "roleCreation",
        has_schema_privilege(r.oid, n.oid, 'CREATE') AS "publicCreate",
        NOT r.rolsuper AND coalesce(current_setting('createrole_self_grant', true), '') <> '' AS "selfGrant",
        EXISTS (SELECT FROM aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
                WHERE a.grantee = 0 AND a.privilege_type = 'CREATE')
          OR EXISTS (SELECT FROM aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
                     WHERE a.grantee = 0 AND a.privilege_type = 'CREATE') AS "sharedCreate",
        to_regnamespace('drizzle') IS NULL AND to_regnamespace('pgboss') IS NULL
          AND NOT EXISTS (SELECT FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema'))
          AND NOT EXISTS (SELECT FROM pg_class WHERE relnamespace = n.oid)
          AND NOT EXISTS (SELECT FROM pg_proc WHERE pronamespace = n.oid)
          AND NOT EXISTS (SELECT FROM pg_type WHERE typnamespace = n.oid) AS empty,
        ARRAY(SELECT rolname::text FROM pg_roles WHERE rolname = ANY($1) ORDER BY rolname) AS roles
      FROM pg_roles r CROSS JOIN pg_database d CROSS JOIN pg_namespace n
      WHERE r.rolname = current_user AND d.datname = current_database() AND n.nspname = 'public'`,
      [RELEASE_ROLES],
    );
    const gaps: string[] = [];
    if (!target) gaps.push("PUBLIC_SCHEMA_MISSING");
    else {
      if (target.version < 160000) gaps.push("POSTGRESQL_16_REQUIRED");
      if (!target.owner) gaps.push("DATABASE_OWNER_REQUIRED");
      if (!target.writable) gaps.push("WRITABLE_DATABASE_REQUIRED");
      if (!target.schemaOwner) gaps.push("PUBLIC_SCHEMA_OWNER_REQUIRED");
      if (!target.roleCreation) gaps.push("CREATEROLE_REQUIRED");
      if (!target.publicCreate) gaps.push("PUBLIC_SCHEMA_CREATE_REQUIRED");
      if (target.selfGrant) gaps.push("CREATEROLE_SELF_GRANT_MUST_BE_EMPTY");
      if (target.sharedCreate) gaps.push("PUBLIC_MAY_CREATE_OBJECTS");
      if (!target.empty) gaps.push("EMPTY_DATABASE_REQUIRED");
      if (target.roles.length) gaps.push("RELEASE_ROLES_ALREADY_EXIST");
    }
    return { ok: !gaps.length, empty: target?.empty ?? false, gaps, existingRoles: target?.roles ?? [] };
  } finally {
    await client.end();
  }
}

/** What a migration would do to a database, from the release's migrations, the database's ledger (null
 * when it has none) and how many tables it holds outside PostgreSQL's own schemas and the ledger's. */
export function planMigrations(
  shipped: readonly ShippedMigration[],
  ledger: readonly AppliedMigration[] | null,
  tables: number,
  foreignTables = 0,
): MigrationPlan {
  for (let i = 1; i < shipped.length; i++)
    if (!(shipped[i]!.when > shipped[i - 1]!.when))
      return { ok: false, refusal: "MIGRATION_ORDER_INVALID", at: shipped[i]!.tag };
  // Tables this login does not own, itself or through a role it uses, are another owner's schema.
  if (foreignTables > 0) return { ok: false, refusal: "MIGRATION_LOGIN_NOT_OWNER" };
  // An empty ledger is what a first migration that failed leaves; tables beside it are not the release's.
  if (ledger === null || ledger.length === 0)
    return tables > 0
      ? { ok: false, refusal: "UNTRACKED_DATABASE_REFUSED" }
      : { ok: true, applied: 0, pending: shipped.map((m) => m.tag) };
  if (ledger.length > shipped.length) return { ok: false, refusal: "UNKNOWN_MIGRATION_APPLIED" };
  for (let i = 0; i < ledger.length; i++) {
    const applied = ledger[i]!,
      own = shipped[i]!;
    if (applied.hash !== own.hash || Number(applied.created_at) !== own.when)
      return { ok: false, refusal: "APPLIED_MIGRATION_CHANGED", at: own.tag };
  }
  return { ok: true, applied: ledger.length, pending: shipped.slice(ledger.length).map((m) => m.tag) };
}

async function inspect(client: pg.Client) {
  const [counted] = (
    await client.query<{ tables: number; foreign: number }>(
      `select count(*)::int as tables,
          count(*) filter (where not pg_has_role(current_user, t.tableowner, 'USAGE'))::int as foreign
        from pg_catalog.pg_tables t
        where t.schemaname not in ('pg_catalog', 'information_schema', 'drizzle')`,
    )
  ).rows;
  const tables = counted?.tables ?? 0,
    foreign = counted?.foreign ?? 0;
  // A login that does not own every table is refused (planMigrations) before it reads the ledger, which
  // such a login, as the API's own is outside development, may not read.
  if (foreign > 0) return { ledger: null, tables, foreign };
  const [present] = (
    await client.query<{ present: boolean }>(
      "select to_regclass('drizzle.__drizzle_migrations') is not null as present",
    )
  ).rows;
  const ledger = present?.present
    ? (
        await client.query<AppliedMigration>(
          "select hash, created_at from drizzle.__drizzle_migrations order by id",
        )
      ).rows
    : null;
  return { ledger, tables, foreign };
}

/** Applies the release's pending migrations to the database at `url`, each in a transaction of its own,
 * or with `check` only says what is pending. Nothing is applied unless the whole plan holds, and the
 * ledger is read again afterwards. */
export async function runMigrations({
  url,
  folder,
  check,
  timeouts = MIGRATION_TIMEOUTS,
}: {
  url: string;
  folder: string;
  check: boolean;
  timeouts?: { lockMs: number; statementMs: number };
}): Promise<MigrationOutcome> {
  const migrations = releaseMigrations(folder);
  const shipped = migrations.length;
  const client = new pg.Client({
    connectionString: url,
    application_name: "valo-database-migrate",
    lock_timeout: timeouts.lockMs,
    statement_timeout: timeouts.statementMs,
  });
  await client.connect();
  try {
    const [lock] = (
      await client.query<{ locked: boolean }>("select pg_try_advisory_lock($1::bigint) as locked", [
        MIGRATION_LOCK.toString(),
      ])
    ).rows;
    if (!lock?.locked) return { ok: false, refusal: "MIGRATION_ALREADY_RUNNING", shipped, migrated: [] };
    const before = await inspect(client);
    const plan = planMigrations(migrations, before.ledger, before.tables, before.foreign);
    if (!plan.ok || check || plan.pending.length === 0) return { ...plan, shipped, migrated: [] };
    let ledger = before.ledger !== null;
    for (const migration of migrations.slice(plan.applied)) {
      try {
        await client.query("BEGIN");
        if (!ledger) for (const statement of LEDGER) await client.query(statement);
        // As Drizzle's migrator runs them. Two of the release's migrations end this transaction with
        // their own COMMIT; their ledger row then commits on its own, right after them.
        for (const statement of migration.statements) await client.query(statement);
        await client.query(RECORD, [migration.hash, migration.when]);
        await client.query("COMMIT");
        ledger = true;
      } catch (error) {
        // The failing migration is undone. If the rollback itself fails, ending the session below ends
        // the transaction too, so there is nothing more to undo here.
        await client.query("ROLLBACK").catch(() => undefined);
        // A ledger that cannot be read now is reported as unknown; the migration's own error is the one
        // the operator needs, and it is kept as the cause.
        const failed = await inspect(client).catch(() => null);
        throw new MigrationFailed(migration.tag, failed ? (failed.ledger?.length ?? 0) : null, shipped, {
          cause: error,
        });
      }
    }
    const after = await inspect(client);
    const confirmed = planMigrations(migrations, after.ledger, after.tables, after.foreign);
    if (!confirmed.ok || confirmed.pending.length > 0) throw new Error("MIGRATION_NOT_CONFIRMED");
    return { ...confirmed, shipped, migrated: plan.pending };
  } finally {
    // Ending the session releases its advisory lock.
    await client.end();
  }
}
