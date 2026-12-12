import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import {
  MIGRATION_LOCK,
  MigrationFailed,
  releaseMigrationsFolder,
  runMigrations,
  shippedMigrations,
} from "./database-migrations";
import { verifyRuntimeLogin } from "./valo-runtime-activation";

/**
 * Packaging, slice 3 (docs/architecture/packaging.md): the release's migration command against a
 * PostgreSQL cluster of its own, made empty for this file and removed after it. The release's migrations
 * create roles, which belong to the whole cluster, so only one database here takes them all; the others
 * stop before the first migration that creates one. Launch profiles, slice 4
 * (docs/architecture/launch-profiles.md): on that database, the API's own login owns nothing, and
 * start-up's check of the login refuses the schema's owner.
 */
const run = promisify(execFile);
const folder = releaseMigrationsFolder(import.meta.dirname);
const shipped = shippedMigrations(folder);
const ROLE_FREE = 7; // The first seven migrations create no role; the eighth does.
let directory = "",
  port = 0,
  started = false;
// Keep the cluster and CLI isolated from application/database settings. Windows needs its
// OS paths to launch PostgreSQL processes and load authentication libraries.
const systemEnv = {
  PATH: process.env.PATH,
  ...(process.platform === "win32"
    ? { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec, TEMP: tmpdir(), TMP: tmpdir() }
    : {}),
};

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((done) => server.once("listening", done));
  const address = server.address();
  await new Promise((done) => server.close(done));
  return typeof address === "object" && address ? address.port : 0;
}

before(async () => {
  assert.equal(
    process.env.VALO_RUN_DATABASE_MIGRATE,
    "synthetic-isolated-only",
    "Explicit isolated-cluster test opt-in required",
  );
  assert.notEqual(userInfo().uid, 0, "PostgreSQL's own tools refuse to run as root");
  directory = mkdtempSync(join(tmpdir(), "valo-database-migrate-"));
  port = await freePort();
  const tools = { cwd: directory, env: systemEnv };
  await run(
    "initdb",
    [
      "-D",
      join(directory, "data"),
      "-U",
      "synthetic_owner",
      "--auth-local=trust",
      "--auth-host=trust",
      "--no-locale",
      "--encoding=UTF8",
    ],
    tools,
  );
  const auth = join(directory, "data", "pg_hba.conf");
  writeFileSync(
    auth,
    "host all valo_service_login,valo_workspace_login 127.0.0.1/32 scram-sha-256\n" +
      readFileSync(auth, "utf8"),
  );
  // A Windows server can inherit pg_ctl's pipes after pg_ctl exits. Do not pipe its stdio.
  execFileSync(
    "pg_ctl",
    [
      "-D",
      join(directory, "data"),
      "-l",
      join(directory, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${port}${process.platform === "win32" ? "" : ` -k "${directory}"`}`,
      "-w",
      "start",
    ],
    { ...tools, stdio: "ignore", windowsHide: true },
  );
  started = true;
});

after(async () => {
  if (started)
    await run("pg_ctl", ["-D", join(directory, "data"), "-m", "fast", "-w", "stop"], {
      env: systemEnv,
    });
  if (directory) rmSync(directory, { recursive: true, force: true });
});

const urlOf = (database: string, username = "synthetic_owner") =>
  `postgresql://${username}@127.0.0.1:${port}/${database}`;

async function query<T extends pg.QueryResultRow>(url: string, sql: string) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return (await client.query<T>(sql)).rows;
  } finally {
    await client.end();
  }
}

/** A new, empty database of the cluster. */
async function database(name: string) {
  await query(urlOf("postgres"), `CREATE DATABASE "${name}"`);
  return urlOf(name);
}

/** The command as an operator runs it, with nothing in its environment but the connection and any
 * `extra` settings. */
async function command(url: string | undefined, args: string[] = [], extra: Record<string, string> = {}) {
  try {
    const { stdout, stderr } = await run(
      process.execPath,
      ["--import", "tsx", "src/scripts/database-migrate.ts", ...args],
      {
        cwd: resolve(import.meta.dirname, "../.."),
        env: { ...systemEnv, ...extra, ...(url ? { VALO_MIGRATION_DATABASE_URL: url } : {}) },
        timeout: 240_000,
      },
    );
    return { code: 0, stdout, stderr };
  } catch (error) {
    const failed = error as { code: number; stdout: string; stderr: string };
    return { code: failed.code, stdout: failed.stdout, stderr: failed.stderr };
  }
}

/** A copy of the release's migrations holding its first `count` only, then any synthetic ones given. */
function firstMigrations(count: number, synthetic: { tag: string; sql: string }[] = []) {
  const copy = mkdtempSync(join(directory, "migrations-"));
  mkdirSync(join(copy, "meta"));
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as {
    entries: { idx: number; tag: string; when: number }[];
  };
  const entries = journal.entries.slice(0, count);
  for (const { tag } of entries) copyFileSync(join(folder, `${tag}.sql`), join(copy, `${tag}.sql`));
  for (const { tag, sql } of synthetic) {
    const last = entries[entries.length - 1] ?? { ...journal.entries[0]!, idx: -1, when: 1_000 };
    entries.push({ ...last, idx: last.idx + 1, tag, when: last.when + 1 });
    writeFileSync(join(copy, `${tag}.sql`), sql);
  }
  writeFileSync(join(copy, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
  return copy;
}

const ledgerOf = (url: string) =>
  query<{ hash: string; created_at: string }>(
    url,
    "select hash, created_at from drizzle.__drizzle_migrations order by id",
  );
const hasLedgerSchema = async (url: string) =>
  (await query<{ present: boolean }>(url, "select to_regnamespace('drizzle') is not null as present"))[0]!
    .present;

test(
  "the release's migration command brings an empty database to every migration of the release, and finds nothing pending after",
  { timeout: 600_000 },
  async (t) => {
    // A managed PostgreSQL provider gives the migration operator a database and CREATEROLE,
    // but not superuser. Exercise that owner for every release migration.
    await query(urlOf("postgres"), "CREATE ROLE synthetic_migrator LOGIN CREATEROLE");
    await query(urlOf("postgres"), "CREATE DATABASE synthetic_full OWNER synthetic_migrator");
    const url = urlOf("synthetic_full", "synthetic_migrator");
    const preflight = await command(url, ["--preflight-empty"]);
    assert.equal(preflight.code, 0, preflight.stderr);
    assert.deepEqual(JSON.parse(preflight.stdout), {
      preflight: "empty database",
      ok: true,
      gaps: [],
      existingRoles: [],
    });
    await query(urlOf("postgres"), "CREATE ROLE synthetic_no_createrole LOGIN");
    await query(urlOf("postgres"), "CREATE DATABASE synthetic_no_createrole OWNER synthetic_no_createrole");
    const incapable = await command(urlOf("synthetic_no_createrole", "synthetic_no_createrole"), [
      "--preflight-empty",
    ]);
    assert.equal(incapable.code, 1);
    assert.deepEqual(JSON.parse(incapable.stdout).gaps, ["CREATEROLE_REQUIRED"]);
    assert.equal(await hasLedgerSchema(urlOf("synthetic_no_createrole")), false);
    // Without its own connection it refuses, and never falls back to the API's.
    const unset = await command(undefined, [], { DATABASE_URL: url });
    assert.equal(unset.code, 1);
    assert.match(unset.stderr, /VALO_MIGRATION_DATABASE_URL must be set/);
    assert.equal(await hasLedgerSchema(url), false);

    const before = await command(url, ["--check"]);
    assert.equal(before.code, 3, before.stderr);
    const pending = JSON.parse(before.stdout) as { migrations: string; pending: string[] };
    assert.equal(pending.migrations, "pending");
    assert.deepEqual(
      pending.pending,
      shipped.map((m) => m.tag),
    );
    assert.equal(await hasLedgerSchema(url), false, "the check changes nothing");

    const applied = await command(url);
    assert.equal(applied.code, 0, applied.stderr);
    const outcome = JSON.parse(applied.stdout) as { migrations: string; migrated: string[] };
    assert.equal(outcome.migrations, "migrated");
    assert.equal(outcome.migrated.length, shipped.length);
    assert.deepEqual(
      (await ledgerOf(url)).map((row) => [row.hash, Number(row.created_at)]),
      shipped.map((m) => [m.hash, m.when]),
    );
    // The release's newest table is there, and the connection is printed nowhere.
    const [latest] = await query<{ present: boolean }>(
      url,
      "select to_regclass('public.valo_drafting_attempts') is not null as present",
    );
    assert.equal(latest!.present, true);
    const [catalog] = await query(
      url,
      `SELECT
      EXISTS (SELECT FROM pg_class WHERE oid='public.valo_ai_drafts'::regclass AND relrowsecurity) AS rls,
      EXISTS (SELECT FROM pg_policies WHERE schemaname='public' AND tablename='valo_ai_drafts'
        AND policyname='valo_service' AND 'valo_service' = ANY(roles)) AS policy,
      EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.valo_content_versions'::regclass
        AND tgname='valo_version_publisher_login' AND tgenabled='O' AND NOT tgisinternal) AS trigger,
      to_regprocedure('public.valo_scope_workspace()') IS NOT NULL AS function`,
    );
    assert.deepEqual(catalog, { rls: true, policy: true, trigger: true, function: true });
    const [counts] = await query(
      url,
      `SELECT (SELECT count(*) FROM pg_tables WHERE schemaname='public') AS tables,
      (SELECT count(*) FROM pg_policies WHERE schemaname='public') AS policies,
      (SELECT count(*) FROM pg_proc WHERE pronamespace='public'::regnamespace) AS functions,
      (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
         WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal) AS triggers`,
    );
    t.diagnostic(
      `Applied ${shipped.length} migrations as a non-superuser owner. Public objects: ${JSON.stringify(counts)}`,
    );
    const usedTarget = await command(url, ["--preflight-empty"]);
    assert.equal(usedTarget.code, 1);
    assert.deepEqual(JSON.parse(usedTarget.stdout).gaps, [
      "EMPTY_DATABASE_REQUIRED",
      "RELEASE_ROLES_ALREADY_EXIST",
    ]);
    const secondDatabase = await command(urlOf("synthetic_no_createrole"), ["--preflight-empty"]);
    assert.deepEqual(JSON.parse(secondDatabase.stdout).gaps, ["RELEASE_ROLES_ALREADY_EXIST"]);
    assert.equal(JSON.parse(secondDatabase.stdout).existingRoles.length, 10);
    assert.ok(!`${applied.stdout}${applied.stderr}`.includes(String(port)));

    for (const args of [[], ["--check"]]) {
      const again = await command(url, args);
      assert.equal(again.code, 0, again.stderr);
      assert.equal((JSON.parse(again.stdout) as { migrations: string }).migrations, "up to date");
    }
    assert.equal((await ledgerOf(url)).length, shipped.length);
    assert.equal((await command(url, ["--apply"])).code, 1, "an unknown option is refused");
  },
);

test(
  "on the release's schema the API's own login owns nothing, and start-up refuses the schema's owner, a member of it or of a table's owner, a login that may create in public and one that may create roles or bypass row security, and lets the API's login in, in staging and in production",
  { timeout: 120_000 },
  async () => {
    // The database the test above brought to every migration: the roles belong to the whole cluster, so
    // only that database has them all.
    const url = urlOf("synthetic_full");
    const options = {
      cwd: resolve(import.meta.dirname, "../../../.."),
      env: { ...systemEnv, DATABASE_URL: urlOf("synthetic_full", "synthetic_migrator") },
    };
    const checkService = () =>
      run(process.execPath, ["lib/db/scripts/service-login.mjs", "--check"], options);
    const checkWorkspace = () =>
      run(process.execPath, ["lib/db/scripts/workspace-row-security.mjs"], options);
    const check = await checkService();
    assert.equal(check.stdout.trim(), "no gaps");
    assert.equal((await checkWorkspace()).stdout.trim(), "no gaps");
    await query(url, "CREATE ROLE synthetic_other_admin NOLOGIN CREATEROLE");
    await query(url, "GRANT valo_service TO synthetic_other_admin WITH ADMIN TRUE, INHERIT FALSE, SET FALSE");
    await assert.rejects(checkService(), { stderr: /synthetic_other_admin is a member of valo_service/ });
    await query(url, "REVOKE valo_service FROM synthetic_other_admin");
    await query(
      url,
      "GRANT valo_workspace_scope TO synthetic_other_admin WITH ADMIN TRUE, INHERIT FALSE, SET FALSE",
    );
    await assert.rejects(checkWorkspace(), {
      stderr: /synthetic_other_admin is a member of valo_workspace_scope/,
    });
    await query(url, "REVOKE valo_workspace_scope FROM synthetic_other_admin");
    assert.equal((await checkWorkspace()).stdout.trim(), "no gaps");
    await query(url, "GRANT valo_service TO synthetic_migrator WITH ADMIN TRUE, INHERIT FALSE, SET TRUE");
    await assert.rejects(checkService(), { stderr: /synthetic_migrator is a member of valo_service/ });
    await query(url, "GRANT valo_service TO synthetic_migrator WITH ADMIN TRUE, INHERIT FALSE, SET FALSE");
    assert.equal((await checkService()).stdout.trim(), "no gaps");
    const servicePassword = randomBytes(32).toString("hex"),
      workspacePassword = randomBytes(32).toString("hex");
    await run(process.execPath, ["lib/db/scripts/service-login.mjs"], {
      ...options,
      env: { ...options.env, VALO_SERVICE_LOGIN_PASSWORD: servicePassword },
    });
    await run(process.execPath, ["lib/db/scripts/workspace-login.mjs"], {
      ...options,
      env: { ...options.env, VALO_WORKSPACE_LOGIN_PASSWORD: workspacePassword },
    });
    assert.equal((await checkService()).stdout.trim(), "no gaps");
    await query(url, "CREATE ROLE synthetic_owner_member LOGIN IN ROLE synthetic_migrator");
    // A login that belongs to the owner of one table, and one that may create objects in public: neither
    // owns the schema or administers the database, so only those conditions refuse them.
    await query(url, "CREATE ROLE synthetic_table_owner NOLOGIN");
    await query(url, "CREATE TABLE public.synthetic_owned (id integer)");
    await query(url, "ALTER TABLE public.synthetic_owned OWNER TO synthetic_table_owner");
    await query(url, "CREATE ROLE synthetic_table_member LOGIN IN ROLE synthetic_table_owner");
    await query(url, "CREATE ROLE synthetic_creator LOGIN");
    await query(url, "GRANT CREATE ON SCHEMA public TO synthetic_creator");
    // And logins that own nothing but may administer: create roles, or read past row security.
    await query(url, "CREATE ROLE synthetic_role_maker LOGIN CREATEROLE");
    await query(url, "CREATE ROLE synthetic_row_bypasser LOGIN BYPASSRLS");
    const as = (login: string) => {
      const other = new URL(url);
      other.username = login;
      if (login === "valo_service_login") other.password = servicePassword;
      if (login === "valo_workspace_login") other.password = workspacePassword;
      return other.toString();
    };
    const workspace = new pg.Client({ connectionString: as("valo_workspace_login") });
    await workspace.connect();
    try {
      await workspace.query("BEGIN");
      await workspace.query("SET LOCAL ROLE valo_workspace_scope");
      const { rows } = await workspace.query(
        "SELECT current_user AS scope, public.valo_scope_workspace() AS workspace",
      );
      assert.deepEqual(rows, [{ scope: "valo_workspace_scope", workspace: null }]);
      await assert.rejects(workspace.query("SET LOCAL ROLE valo_service"), { code: "42501" });
      await workspace.query("ROLLBACK");
    } finally {
      await workspace.end();
    }
    const profiles = [
      [{ NODE_ENV: "production", VALO_ENVIRONMENT: "staging" }, "STAGING_DATABASE_LOGIN_OWNS_SCHEMA"],
      [{ NODE_ENV: "production" }, "PRODUCTION_DATABASE_LOGIN_OWNS_SCHEMA"],
    ] as const;
    for (const [login, owns] of [
      [url, true],
      [as("synthetic_migrator"), true],
      [as("synthetic_owner_member"), true],
      [as("synthetic_table_member"), true],
      [as("synthetic_creator"), true],
      [as("synthetic_role_maker"), true],
      [as("synthetic_row_bypasser"), true],
      [as("valo_service_login"), false],
      [as("valo_workspace_login"), false],
    ] as const) {
      const client = new pg.Client({ connectionString: login });
      await client.connect();
      try {
        for (const [profile, code] of profiles) {
          const verified = verifyRuntimeLogin((sql) => client.query(sql), profile);
          if (owns) await assert.rejects(verified, { code }, login);
          else assert.deepEqual(await verified, { ownsNothing: true });
        }
      } finally {
        await client.end();
      }
    }
  },
);

test(
  "the release's migration command applies only what a database lacks, and refuses an untracked, changed, newer or busy database, or a login that does not own its tables, without changing it",
  { timeout: 120_000 },
  async () => {
    // A database an earlier release migrated, here to its first three migrations, takes only what it
    // lacks of a later release's, here the next four.
    const url = await database("synthetic_earlier");
    const three = firstMigrations(3),
      seven = firstMigrations(ROLE_FREE);
    assert.deepEqual(await runMigrations({ url, folder: three, check: false }), {
      ok: true,
      applied: 3,
      pending: [],
      shipped: 3,
      migrated: shipped.slice(0, 3).map((m) => m.tag),
    });
    assert.deepEqual(await runMigrations({ url, folder: seven, check: false }), {
      ok: true,
      applied: ROLE_FREE,
      pending: [],
      shipped: ROLE_FREE,
      migrated: shipped.slice(3, ROLE_FREE).map((m) => m.tag),
    });
    // An earlier release finds a migration in the ledger that it does not have.
    assert.deepEqual(await runMigrations({ url, folder: three, check: false }), {
      ok: false,
      refusal: "UNKNOWN_MIGRATION_APPLIED",
      shipped: 3,
      migrated: [],
    });
    // A migration whose file changed after it was applied refuses the release, and nothing is applied.
    const [first] = await ledgerOf(url);
    await query(
      url,
      "update drizzle.__drizzle_migrations set hash = 'synthetic-changed' where id = (select min(id) from drizzle.__drizzle_migrations)",
    );
    assert.deepEqual(await runMigrations({ url, folder, check: false }), {
      ok: false,
      refusal: "APPLIED_MIGRATION_CHANGED",
      at: shipped[0]!.tag,
      shipped: shipped.length,
      migrated: [],
    });
    assert.equal((await ledgerOf(url)).length, ROLE_FREE);
    await query(
      url,
      `update drizzle.__drizzle_migrations set hash = '${first!.hash}' where id = (select min(id) from drizzle.__drizzle_migrations)`,
    );
    // While another migration holds the lock, a second refuses; once it lets go, the check runs.
    const holder = new pg.Client({ connectionString: url });
    await holder.connect();
    await holder.query("select pg_advisory_lock($1::bigint)", [MIGRATION_LOCK.toString()]);
    assert.deepEqual(await runMigrations({ url, folder, check: false }), {
      ok: false,
      refusal: "MIGRATION_ALREADY_RUNNING",
      shipped: shipped.length,
      migrated: [],
    });
    await holder.end();
    assert.equal((await ledgerOf(url)).length, ROLE_FREE);
    assert.deepEqual(await runMigrations({ url, folder, check: true }), {
      ok: true,
      applied: ROLE_FREE,
      pending: shipped.slice(ROLE_FREE).map((m) => m.tag),
      shipped: shipped.length,
      migrated: [],
    });
    assert.equal((await ledgerOf(url)).length, ROLE_FREE);

    // A login that does not own every table, as the API's and the worker's own login is outside
    // development, is refused before it reads the ledger, and nothing is applied: the schema keeps one
    // owner (docs/architecture/launch-profiles.md, slice 4).
    await query(url, "CREATE ROLE synthetic_not_owner LOGIN");
    const notOwner = new URL(url);
    notOwner.username = "synthetic_not_owner";
    assert.deepEqual(await runMigrations({ url: notOwner.toString(), folder, check: false }), {
      ok: false,
      refusal: "MIGRATION_LOGIN_NOT_OWNER",
      shipped: shipped.length,
      migrated: [],
    });
    const notOwnerCommand = await command(notOwner.toString());
    assert.equal(notOwnerCommand.code, 1);
    assert.equal(
      (JSON.parse(notOwnerCommand.stdout) as { refusal: string }).refusal,
      "MIGRATION_LOGIN_NOT_OWNER",
    );
    assert.equal((await ledgerOf(url)).length, ROLE_FREE);

    // A database with tables but no ledger, as the Replit development database is, is never migrated.
    const untracked = await database("synthetic_untracked");
    await query(untracked, "create table public.synthetic_untracked (id integer)");
    const refused = await command(untracked);
    assert.equal(refused.code, 1);
    assert.equal((JSON.parse(refused.stdout) as { refusal: string }).refusal, "UNTRACKED_DATABASE_REFUSED");
    assert.equal(await hasLedgerSchema(untracked), false);
    // Nor one whose tables sit beside an empty ledger, as a first migration that failed leaves it.
    await query(
      untracked,
      "create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint)",
    );
    const refusedAgain = await command(untracked);
    assert.equal(refusedAgain.code, 1);
    assert.equal(
      (JSON.parse(refusedAgain.stdout) as { refusal: string }).refusal,
      "UNTRACKED_DATABASE_REFUSED",
    );
    assert.equal((await ledgerOf(untracked)).length, 0);

    // A journal whose times do not rise refuses before anything is applied.
    const disordered = firstMigrations(2);
    const journal = JSON.parse(readFileSync(join(disordered, "meta/_journal.json"), "utf8")) as {
      entries: { when: number }[];
    };
    journal.entries[1]!.when = journal.entries[0]!.when;
    writeFileSync(join(disordered, "meta/_journal.json"), JSON.stringify(journal));
    const empty = await database("synthetic_disordered");
    assert.deepEqual(await runMigrations({ url: empty, folder: disordered, check: false }), {
      ok: false,
      refusal: "MIGRATION_ORDER_INVALID",
      at: shipped[1]!.tag,
      shipped: 2,
      migrated: [],
    });
    assert.equal(await hasLedgerSchema(empty), false);
  },
);

test(
  "when a migration fails, the release's migration command undoes it alone, keeps those before it applied and recorded, and says which failed",
  { timeout: 120_000 },
  async () => {
    // A database changed outside its migrations, here missing a table the release's sixth migration
    // refers to: the fourth and fifth are applied and recorded, the sixth fails and is undone whole, and
    // the command says so.
    const changed = await database("synthetic_changed");
    assert.equal((await runMigrations({ url: changed, folder: firstMigrations(3), check: false })).ok, true);
    await query(changed, "drop table public.valo_workspaces cascade");
    const failed = await command(changed);
    assert.equal(failed.code, 1);
    assert.deepEqual(JSON.parse(failed.stdout), {
      migrations: "failed",
      at: shipped[5]!.tag,
      recorded: 5,
      shipped: shipped.length,
    });
    assert.match(
      failed.stderr,
      /^DATABASE_MIGRATION_FAILED 42P01: relation "(public\.)?valo_workspaces" does not exist\n$/,
    );
    assert.ok(!`${failed.stdout}${failed.stderr}`.includes(String(port)));
    assert.deepEqual(
      (await ledgerOf(changed)).map((row) => row.hash),
      shipped.slice(0, 5).map((m) => m.hash),
    );
    const [present] = await query<{ fourth: boolean; sixth: boolean }>(
      changed,
      `select to_regclass('public.valo_source_snapshots') is not null as fourth,
              to_regclass('public.valo_assessments') is not null as sixth`,
    );
    assert.deepEqual(present, { fourth: true, sixth: false });

    // A migration that holds its own transaction, as two of the release's do, is recorded when it
    // commits, and undone whole when it fails; a first migration that fails leaves no ledger.
    const own = await database("synthetic_own_transaction");
    const ownFolder = firstMigrations(0, [
      {
        tag: "9001_synthetic_own_transaction",
        sql: "BEGIN;\nCREATE TABLE public.synthetic_committed (id integer);\nCOMMIT;\n",
      },
      {
        tag: "9002_synthetic_own_transaction_failing",
        sql: "BEGIN;\nCREATE TABLE public.synthetic_undone (id integer);\nSELECT 1 / 0;\nCOMMIT;\n",
      },
    ]);
    await assert.rejects(runMigrations({ url: own, folder: ownFolder, check: false }), (error) => {
      assert.ok(error instanceof MigrationFailed);
      assert.deepEqual(
        [error.at, error.recorded, error.shipped],
        ["9002_synthetic_own_transaction_failing", 1, 2],
      );
      assert.equal((error.cause as { code?: string }).code, "22012");
      return true;
    });
    const [kept] = await query<{ committed: boolean; undone: boolean }>(
      own,
      `select to_regclass('public.synthetic_committed') is not null as committed,
              to_regclass('public.synthetic_undone') is not null as undone`,
    );
    assert.deepEqual(kept, { committed: true, undone: false });
    const first = await database("synthetic_first_failing");
    await assert.rejects(
      runMigrations({
        url: first,
        folder: firstMigrations(0, [{ tag: "9003_synthetic_failing", sql: "SELECT 1 / 0;\n" }]),
        check: false,
      }),
      (error) => error instanceof MigrationFailed && error.recorded === 0,
    );
    assert.equal(await hasLedgerSchema(first), false);

    // A migration that waits on a lock past its timeout, or runs a statement past its own, fails rather
    // than waiting, and is undone; once the lock is released the rest applies.
    const locked = await database("synthetic_locked");
    assert.equal((await runMigrations({ url: locked, folder: firstMigrations(3), check: false })).ok, true);
    const holder = new pg.Client({ connectionString: locked });
    await holder.connect();
    await holder.query("begin; lock table public.valo_workspaces in access exclusive mode");
    // Held to a deadline of its own, so a migration that waits for the lock fails here, not at the
    // test's limit.
    let deadline: NodeJS.Timeout | undefined;
    const waited = new Promise<never>((_, reject) => {
      deadline = setTimeout(() => reject(new Error("the migration waited for the lock")), 30_000);
    });
    try {
      await assert.rejects(
        Promise.race([
          runMigrations({
            url: locked,
            folder: firstMigrations(ROLE_FREE),
            check: false,
            timeouts: { lockMs: 500, statementMs: 600_000 },
          }),
          waited,
        ]),
        (error) => {
          assert.ok(error instanceof MigrationFailed, String(error));
          assert.deepEqual([error.at, error.recorded], [shipped[5]!.tag, 5]);
          assert.equal((error.cause as { code?: string }).code, "55P03");
          return true;
        },
      );
    } finally {
      clearTimeout(deadline);
    }
    await holder.query("rollback");
    await holder.end();
    assert.deepEqual(await runMigrations({ url: locked, folder: firstMigrations(ROLE_FREE), check: false }), {
      ok: true,
      applied: ROLE_FREE,
      pending: [],
      shipped: ROLE_FREE,
      migrated: shipped.slice(5, ROLE_FREE).map((m) => m.tag),
    });
    const slow = await database("synthetic_slow");
    await assert.rejects(
      runMigrations({
        url: slow,
        folder: firstMigrations(0, [{ tag: "9004_synthetic_slow", sql: "SELECT pg_sleep(5);\n" }]),
        check: false,
        timeouts: { lockMs: 10_000, statementMs: 200 },
      }),
      (error) => error instanceof MigrationFailed && (error.cause as { code?: string }).code === "57014",
    );
    assert.equal(await hasLedgerSchema(slow), false);
  },
);
