/** The real API and worker started as staging (docs/architecture/launch-profiles.md, slice 1) on a disposable
 * Linux database of their own: the release's migrations, the operator's staging bootstrap command, and a
 * production build that serves past the health check because it names the staging profile, with a worker
 * that checks its database each round and runs each operational task staging schedules (slice 3). No
 * provider credentials. */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, writeFile, rm, open } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import assert from "node:assert/strict";
import {
  stagingConfiguration,
  verifyRehearsalDatabase,
  verifyStagingDatabase,
} from "../platform/valo-runtime-activation";
const exec = promisify(execFile),
  root = resolve(import.meta.dirname, "../../../..");
assert.equal(process.platform, "linux");
const directory = await mkdtemp(join(tmpdir(), "valo-staging-drill-")),
  data = join(directory, "data"),
  user = userInfo().username,
  pgPort = 58474,
  apiPort = 8097,
  workerPort = 8098;
assert.match(user, /^[a-z_][a-z0-9_-]*$/);
const env: NodeJS.ProcessEnv = {
  PATH: process.env.PATH,
  HOME: directory,
  NODE_ENV: "development",
  PGHOST: directory,
  PGPORT: String(pgPort),
  PGUSER: user,
  PGDATABASE: "postgres",
  DATABASE_URL: `postgresql://${user}@localhost:${pgPort}/valo_staging?host=${encodeURIComponent(directory)}`,
};
// The Chromium this machine would launch, for the probe to name, and nothing else of the drill's own
// environment. The renderer itself draws the PDF without a browser.
const browserEnv = Object.fromEntries(
  ["CHROMIUM_EXECUTABLE_PATH", "PLAYWRIGHT_BROWSERS_PATH"].flatMap((name) =>
    process.env[name] ? [[name, process.env[name]]] : [],
  ),
);
// No command the drill runs may hang it: each has two minutes.
const options = { env, cwd: root, maxBuffer: 2000000, timeout: 120000 };
const report: Record<string, unknown> = {
  scope: "disposable-staging-runtime",
  managedDatabaseRead: false,
  providerCalls: 0,
};
let running = false,
  database: Client | undefined,
  api: ChildProcess | undefined,
  worker: ChildProcess | undefined;
const logs: Awaited<ReturnType<typeof open>>[] = [];
async function child(name: string, vars: NodeJS.ProcessEnv) {
  const log = await open(join(directory, name + ".log"), "w", 0o600);
  logs.push(log);
  // Each starts where the API image starts it, in the API's own folder, below the repository's documents
  // that its readers check each released version against (launch-profiles.md, slice 2c).
  return spawn(process.execPath, [join(root, "artifacts/api-server/dist", name + ".mjs")], {
    cwd: join(root, "artifacts/api-server"),
    env: vars,
    stdio: ["ignore", log.fd, log.fd],
  });
}
async function exited(child: ChildProcess) {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
}
/** The promise's value, or "timed-out" once `ms` have passed. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | "timed-out"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<"timed-out">((done) => {
        timer = setTimeout(() => done("timed-out"), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
async function stop(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      exited(child),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(Error("RUNTIME_DRAIN_FAILED"));
        }, 85000);
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(child.exitCode, 0);
}
/** Waits until the process answers `path` with `wanted` (200 when ready, 503 once out of service). */
async function ready(port: number, path: string, runtime: ChildProcess, wanted = 200) {
  for (let n = 0; n < 120; n++) {
    if (runtime.exitCode !== null) throw Error("RUNTIME_EXITED_BEFORE_READY");
    try {
      const r = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(500) });
      await r.body?.cancel();
      if (r.status === wanted) return;
    } catch {
      // Expected while the process is still starting; keep polling.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw Error(wanted === 200 ? "RUNTIME_READY_TIMEOUT" : "RUNTIME_STAYED_READY");
}
try {
  report.phase = "fresh-schema";
  await exec("initdb", ["-D", data, "--auth=trust", "--no-locale"], options);
  await exec(
    "pg_ctl",
    [
      "-D",
      data,
      "-l",
      join(directory, "postgres.log"),
      "-o",
      `-k ${directory} -h '' -p ${pgPort}`,
      "-w",
      "start",
    ],
    options,
  );
  running = true;
  const admin = new Client({ host: directory, port: pgPort, user, database: "postgres" });
  try {
    await admin.connect();
    await admin.query("CREATE DATABASE valo_staging");
  } finally {
    await admin.end();
  }
  // The release's own migration command migrates staging's empty database, as it would on a host.
  const migration = { ...options, env: { PATH: env.PATH, VALO_MIGRATION_DATABASE_URL: env.DATABASE_URL } };
  const migrated = JSON.parse(
    (await exec(process.execPath, [join(root, "artifacts/api-server/dist/database-migrate.mjs")], migration))
      .stdout,
  ) as { migrations: string; shipped: number; migrated: string[] };
  assert.equal(migrated.migrations, "migrated");
  assert.equal(migrated.migrated.length, migrated.shipped);
  // The API and the worker log in as the service login, which owns nothing (launch-profiles.md, slice 4);
  // the migration command and the bootstrap use the owner's.
  const serviceUrl = (
    await exec(process.execPath, [join(root, "lib/db/scripts/service-login.mjs"), "--print-url"], {
      ...options,
      env: {
        PATH: env.PATH,
        DATABASE_URL: env.DATABASE_URL,
        VALO_SERVICE_LOGIN_PASSWORD: randomBytes(24).toString("hex"),
      },
    })
  ).stdout.trim();
  assert.match(serviceUrl, /^postgresql:\/\/valo_service_login:/);
  database = new Client({ host: directory, port: pgPort, user, database: "valo_staging" });
  database.on("error", () => {
    report.databaseConnectionFailed = true;
    process.exitCode = 1;
  });
  await database.connect();
  const marker = (await database.query("SELECT * FROM valo_runtime_identity")).rows[0];
  assert.equal(marker.environment, "development");
  const stage: NodeJS.ProcessEnv = {
    ...env,
    DATABASE_URL: serviceUrl,
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    PORT: String(apiPort),
    VALO_WORKER_HEALTH_PORT: String(workerPort),
    SESSION_SECRET: randomBytes(32).toString("hex"),
    VALO_STAGING_PRIVATE_OBJECT_DIR: "/synthetic-bucket/staging",
    VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
    VALO_WORKER_REPLICAS: "1",
    VALO_RELEASE_SHA: "b".repeat(40),
    VALO_STAGING_DATABASE_ID: marker.instance_id,
    VALO_EXTERNAL_MONITORING: "healthchecks",
    VALO_WORKER_MONITOR_URL: "https://hc-ping.com/" + "33333333-3333-4333-8333-333333333333",
    VALO_OPERATIONS_MONITOR_URL: "https://hc-ping.com/" + "44444444-4444-4444-8444-444444444444",
    VALO_TRUSTED_PROXY_CIDRS: "127.0.0.1/32",
    VALO_CUSTOMER_AI_ENABLED: "false",
    VALO_SANDBOX_CHECKOUT_ENABLED: "false",
    VALO_SANDBOX_REFUNDS_ENABLED: "false",
    VALO_SANDBOX_DISPUTES_ENABLED: "false",
    VALO_EMPTY_DATABASE_BOOTSTRAP: "approved-empty-staging",
    // Sign-in in test mode, for a host that cannot exist (.invalid), with a key that is no credential: with
    // no session, nothing is asked of the provider.
    CLERK_PUBLISHABLE_KEY: "pk_test_" + Buffer.from("clerk.example.invalid$").toString("base64"),
    CLERK_SECRET_KEY: "sk_test_synthetic-staging-drill",
  };
  report.phase = "database-binding";
  // Before its bootstrap, the database is development's, and staging refuses it.
  await assert.rejects(
    verifyStagingDatabase((s) => database!.query(s), stage),
    /STAGING_DATABASE_IDENTITY_MISMATCH/,
  );
  // Staging refuses at start a database that is not its own: the process exits, and promptly.
  const unbound = await child("index", stage);
  const outcome = await within(exited(unbound), 30000);
  if (outcome === "timed-out") {
    unbound.kill("SIGKILL");
    throw Object.assign(Error("UNBOUND_DATABASE_ACCEPTED"), { code: "UNBOUND_DATABASE_ACCEPTED" });
  }
  assert.notEqual(outcome, 0, "staging started on a database that is not its own");
  report.unboundDatabaseRefused = true;
  report.phase = "bootstrap";
  // The operator's own command marks the database, as it would on a host: only with staging's option in a
  // staging process, and only once.
  const bootstrap = (option: string) =>
    exec(process.execPath, [join(root, "artifacts/api-server/dist/production-bootstrap.mjs"), option], {
      ...options,
      env: { ...stage, VALO_MIGRATION_DATABASE_URL: env.DATABASE_URL },
    });
  const refused = (code: string) => (error: { stderr?: string }) => (error.stderr ?? "").includes(code);
  await assert.rejects(bootstrap("--assign-empty-rehearsal"), refused("EMPTY_REHEARSAL_BOOTSTRAP_FAILED"));
  assert.equal(
    (await database.query("SELECT environment FROM valo_runtime_identity")).rows[0].environment,
    "development",
  );
  const assigned = JSON.parse((await bootstrap("--assign-empty-staging")).stdout.trim().split("\n").at(-1)!);
  assert.deepEqual(assigned, { assigned: true, environment: "staging", customerTrafficEnabled: false });
  await assert.rejects(bootstrap("--assign-empty-staging"), refused("EMPTY_STAGING_BOOTSTRAP_FAILED"));
  await verifyStagingDatabase((s) => database!.query(s), stage);
  assert.equal(
    (await database.query("SELECT environment, storage_fingerprint FROM valo_runtime_identity")).rows[0]
      .storage_fingerprint,
    stagingConfiguration(stage).storageFingerprint,
  );
  // A staging database is no production database.
  await assert.rejects(
    verifyRehearsalDatabase((s) => database!.query(s), {
      ...stage,
      VALO_ENVIRONMENT: undefined,
      VALO_STAGING_DATABASE_ID: undefined,
      VALO_STAGING_PRIVATE_OBJECT_DIR: undefined,
      PRIVATE_OBJECT_DIR: "/synthetic-bucket/development",
      VALO_PRODUCTION_PRIVATE_OBJECT_DIR: "/synthetic-bucket/production",
      VALO_RUNTIME_ACTIVATION: "private-rehearsal-v1",
      VALO_PRODUCTION_DATABASE_ID: marker.instance_id,
    }),
    /PRODUCTION_DATABASE_IDENTITY_MISMATCH/,
  );
  report.bootstrapVerified = true;
  report.phase = "owning-login";
  // Staging refuses to start as a login that owns the schema, as the owner's is, on its own database too.
  const owning = await child("index", { ...stage, DATABASE_URL: env.DATABASE_URL });
  const ownerOutcome = await within(exited(owning), 30000);
  if (ownerOutcome === "timed-out") {
    owning.kill("SIGKILL");
    throw Object.assign(Error("OWNING_LOGIN_ACCEPTED"), { code: "OWNING_LOGIN_ACCEPTED" });
  }
  assert.notEqual(ownerOutcome, 0, "staging started on a login that owns the schema");
  assert.match(await readFile(join(directory, "index.log"), "utf8"), /STAGING_DATABASE_LOGIN_OWNS_SCHEMA/);
  report.owningLoginRefused = true;
  report.phase = "identity-keys";
  // The bootstrap recorded the sign-in instance staging was set up with, and no payment mode, as its
  // configuration names no payment key (launch-profiles.md, slice 5).
  assert.deepEqual(
    (await database.query("SELECT signin_instance, payment_mode FROM valo_runtime_identity")).rows[0],
    { signin_instance: "clerk.example.invalid", payment_mode: null },
  );
  // Pointed at another sign-in instance, staging does not start, and says why.
  const elsewhere = await child("index", {
    ...stage,
    CLERK_PUBLISHABLE_KEY: "pk_test_" + Buffer.from("clerk.elsewhere.invalid$").toString("base64"),
  });
  const elsewhereOutcome = await within(exited(elsewhere), 30000);
  if (elsewhereOutcome === "timed-out") {
    elsewhere.kill("SIGKILL");
    throw Object.assign(Error("OTHER_SIGNIN_INSTANCE_ACCEPTED"), { code: "OTHER_SIGNIN_INSTANCE_ACCEPTED" });
  }
  assert.notEqual(elsewhereOutcome, 0, "staging started on another sign-in instance");
  assert.match(await readFile(join(directory, "index.log"), "utf8"), /STAGING_SIGNIN_INSTANCE_MISMATCH/);
  report.otherSigninInstanceRefused = true;
  // A payment key added later is refused until the operator's command records it, with staging's own
  // approval word, on the migration's login; taken away again, it is recorded as none.
  const record = (vars: NodeJS.ProcessEnv) =>
    exec(
      process.execPath,
      [join(root, "artifacts/api-server/dist/production-bootstrap.mjs"), "--record-staging-keys"],
      { ...options, env: { ...vars, VALO_MIGRATION_DATABASE_URL: env.DATABASE_URL } },
    );
  const paying = { ...stage, PAYSTACK_SECRET_KEY: "sk_test_synthetic-staging-drill" };
  await assert.rejects(
    verifyStagingDatabase((s) => database!.query(s), paying),
    /STAGING_PAYMENT_MODE_MISMATCH/,
  );
  await assert.rejects(
    record(paying),
    refused("STAGING_KEYS_RECORD_FAILED: EXPLICIT_IDENTITY_KEYS_RECORD_REQUIRED"),
  );
  const approved = { VALO_IDENTITY_KEYS_RECORD: "approved-staging-keys" };
  const recorded = JSON.parse((await record({ ...paying, ...approved })).stdout.trim().split("\n").at(-1)!);
  assert.deepEqual(recorded, {
    recorded: true,
    environment: "staging",
    before: { signinInstance: "clerk.example.invalid", paymentMode: null },
    after: { signinInstance: "clerk.example.invalid", paymentMode: "test" },
  });
  await verifyStagingDatabase((s) => database!.query(s), paying);
  await assert.rejects(
    verifyStagingDatabase((s) => database!.query(s), stage),
    /STAGING_PAYMENT_MODE_MISMATCH/,
  );
  await record({ ...stage, ...approved });
  await verifyStagingDatabase((s) => database!.query(s), stage);
  report.identityKeysRecorded = true;
  report.phase = "host-compatibility";
  // OPS-007's checks that need no network, by the built command on this machine, in this profile's own
  // configuration and on the API's login (docs/architecture/host-compatibility.md): the renderer prints a
  // PDF, and the database's limit holds every connection the deployment may open.
  const probe = await exec(
    process.execPath,
    [join(root, "artifacts/api-server/dist/host-compatibility.mjs"), "--only", "browser,database"],
    { ...options, env: { ...stage, DATABASE_URL: serviceUrl, ...browserEnv } },
  );
  const checks = probe.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { check?: string; passed?: boolean; checks?: number });
  assert.deepEqual(
    checks.slice(0, -1).map((line) => [line.check, line.passed]),
    [
      ["browser", true],
      ["database", true],
    ],
    probe.stdout,
  );
  assert.deepEqual(checks.at(-1), { checks: 2, passed: 2 });
  report.hostCompatibility = true;
  report.phase = "staging-runtime";
  api = await child("index", stage);
  worker = await child("export-worker", stage);
  await ready(apiPort, "/api/healthz", api);
  await ready(workerPort, "/readyz", worker);
  // A production build naming staging serves past the health check: the public catalogue answers, with no
  // released item, and a signed-in route asks for sign-in instead of the production rehearsal's refusal.
  const catalogue = await fetch(`http://127.0.0.1:${apiPort}/api/public/catalogue`);
  assert.equal(catalogue.status, 200);
  const listed = (await catalogue.json()) as { items: Record<string, unknown>[]; total: number };
  // Nothing is released in staging yet, so the catalogue holds no released template or guide: the
  // entries it lists come from the repository's own records of industries and services.
  report.catalogueTypes = Object.fromEntries(
    [...new Set(listed.items.map((item) => String(item.type)))].map((type) => [
      type,
      listed.items.filter((item) => item.type === type).length,
    ]),
  );
  for (const item of listed.items)
    for (const field of [
      "templateId",
      "templateNumber",
      "freeDownloadPath",
      "premiumDownloadPath",
      "priceId",
      "reviewedAt",
    ])
      assert.equal(item[field], undefined, `staging lists a released item: ${String(item.type)} ${field}`);
  for (const path of ["/api/workspace", "/api/admin/staff-roles"]) {
    const r = await fetch(`http://127.0.0.1:${apiPort}${path}`);
    const body = (await r.json()) as { code?: string };
    assert.notEqual(body.code, "PRODUCTION_REHEARSAL_ONLY", path);
    assert.ok([401, 403].includes(r.status), `${path} answered ${r.status}`);
  }
  // Staging is no copy of development: the development pages, which only development tooling serves,
  // are not there.
  for (const path of [
    "/api/development/requirements",
    "/api/development/proof",
    "/api/development/content",
    "/api/development/source-evidence",
  ]) {
    const r = await fetch(`http://127.0.0.1:${apiPort}${path}`);
    assert.equal(r.status, 404, `${path} answered ${r.status}`);
  }
  report.noDevelopmentPages = true;
  report.serviceLoginRuntime = true;
  report.apiReady = true;
  report.workerReady = true;
  report.servesPastHealthCheck = true;
  report.phase = "operational-jobs";
  // The bootstrap left a schedule for each of the eight tasks staging runs and for no other: the sources',
  // the guidance's and the preparations' are content tools, which staging does not have. The worker runs
  // each on its schedule, once a minute, and each succeeds. The drill names them itself, and loads no
  // database module of the API's (its own process has no DATABASE_URL).
  const OPERATIONS_QUEUE = "valo-operations-v1";
  const tasks = [
    "reminders",
    "paymentEvents",
    "refunds",
    "disputes",
    "disputeActions",
    "paymentReconciliation",
    "historyIntegrity",
    "messages",
  ];
  const schedules = await database.query("SELECT key FROM valo_jobs.schedule WHERE name=$1 ORDER BY key", [
    OPERATIONS_QUEUE,
  ]);
  assert.deepEqual(
    schedules.rows.map((row) => row.key),
    [...tasks].sort(),
  );
  const ran = new Set<string>();
  for (let n = 0; n < 300 && ran.size < tasks.length; n++) {
    const jobs = await database.query(
      "SELECT data->>'domain' AS domain, state FROM valo_jobs.job WHERE name=$1",
      [OPERATIONS_QUEUE],
    );
    for (const job of jobs.rows) {
      if (job.state === "failed") {
        report.failedTask = String(job.domain);
        throw Object.assign(Error("OPERATIONAL_JOB_FAILED"), { code: "OPERATIONAL_JOB_FAILED" });
      }
      if (job.state === "completed") ran.add(String(job.domain));
    }
    if (ran.size < tasks.length) await new Promise((r) => setTimeout(r, 500));
  }
  assert.deepEqual([...ran].sort(), [...tasks].sort(), "a task staging schedules did not run");
  const others = await database.query(
    "SELECT count(*)::int AS n FROM valo_jobs.job WHERE name=$1 AND NOT (data->>'domain' = ANY($2::text[]))",
    [OPERATIONS_QUEUE, tasks],
  );
  assert.equal(others.rows[0].n, 0);
  // The history count, one of the eight, found every history's digest whole.
  const counted = await database.query("SELECT mismatched FROM valo_history_checks");
  assert.equal(counted.rows.length, 1);
  assert.deepEqual(counted.rows[0].mismatched, []);
  report.operationalTasks = [...ran].sort();
  report.historiesWhole = true;
  // The worker checks its database again each round: once the row is no longer staging's, as on a copy of
  // another database, it is out of service, and back when the row is staging's again.
  const fingerprint = stagingConfiguration(stage).storageFingerprint;
  const mark = (value: string) =>
    database!.query("UPDATE valo_runtime_identity SET storage_fingerprint=$1 WHERE singleton", [value]);
  await mark("0".repeat(64));
  await ready(workerPort, "/readyz", worker, 503);
  await mark(fingerprint);
  await ready(workerPort, "/readyz", worker);
  report.workerRechecksDatabase = true;
  // And its login: once the login it runs as could change the schema, as after a grant that lets it create
  // databases, it is out of service, and back once the grant is taken away.
  await database.query("ALTER ROLE valo_service_login CREATEDB");
  await ready(workerPort, "/readyz", worker, 503);
  await database.query("ALTER ROLE valo_service_login NOCREATEDB");
  await ready(workerPort, "/readyz", worker);
  report.workerRechecksLogin = true;
  await stop(api);
  await stop(worker);
  report.cleanDrain = true;
  report.passed = true;
} catch (error) {
  const candidate = (error as { code?: string }).code ?? (error instanceof Error ? error.message : "");
  report.errorCode = /^[A-Z0-9_]{5,80}$/.test(candidate) ? candidate : "STAGING_DRILL_FAILED";
  report.failure = error instanceof assert.AssertionError ? error.message : undefined;
  report.passed = false;
  process.exitCode = 1;
} finally {
  try {
    await stop(api);
    await stop(worker);
  } catch {
    report.cleanDrain = false;
    process.exitCode = 1;
  }
  await database?.end();
  for (const log of logs) await log.close();
  if (running)
    await exec("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], options).catch(() => {
      report.clusterStopFailed = true;
      process.exitCode = 1;
    });
  // On failure retain only a fixed error code, never connection strings or child logs.
  if (!report.passed) {
    for (const name of ["index", "export-worker"]) {
      const log = await readFile(join(directory, name + ".log"), "utf8").catch(() => "");
      report[name + "FailureCode"] =
        /Error: ([A-Z_]{5,80})\b/.exec(log)?.[1] ?? /"code":"([A-Z_]{5,80})"/.exec(log)?.[1] ?? null;
    }
  }
  await rm(directory, { recursive: true, force: true });
  if (process.exitCode) report.passed = false;
  const output = join(root, "generated-artifacts/valo-staging-rehearsal");
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "runtime.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
}
