import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { reviewWindow, maintenanceTarget } from "./maintenance-report";
test("web maintenance refuses implicit writes and marks early source deadlines", () => {
  const sha = "a".repeat(40),
    id = "11111111-1111-4111-8111-111111111111";
  assert.equal(maintenanceTarget(["report", id, sha], sha).apply, false);
  assert.equal(maintenanceTarget(["apply-expired-exports", id, sha], sha).apply, true);
  assert.throws(() => maintenanceTarget(["apply-expired-exports", id, sha], "b".repeat(40)));
  assert.throws(() => maintenanceTarget(["report", id, sha, "extra"], sha));
  const denied = invoke("web-maintenance", {}, []);
  assert.equal(denied.status, 1);
  assert.equal(denied.stdout, "");
  const row = {
    slug: "example",
    kind: "regulatory_article",
    candidate: null,
    version: 1,
    due: null,
    held: false,
    changed: false,
  };
  assert.equal(reviewWindow(row), "missing-deadline");
  assert.equal(reviewWindow({ ...row, held: true }), "held");
  assert.equal(reviewWindow({ ...row, changed: true }), "check-evidence");
  assert.deepEqual(
    [0, 1, 7, 14, 15].map((day) => reviewWindow({ ...row, due: new Date(day * 86400000) }, 0)),
    ["expired", "within-1-day", "within-7-days", "within-14-days", "current"],
  );
});
const candidate = {
  NODE_ENV: "production",
  PRIVATE_OBJECT_DIR: "/synthetic-bucket/development",
  VALO_PRODUCTION_PRIVATE_OBJECT_DIR: "/synthetic-bucket/production",
  VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
  VALO_WORKER_REPLICAS: "1",
  VALO_RELEASE_SHA: "a".repeat(40),
  VALO_WORKER_HEALTH_PORT: "8082",
  PORT: "8080",
};
function invoke(file: string, env: Record<string, string>, args: string[] = []) {
  const child = spawnSync(process.execPath, [resolve("dist", file + ".mjs"), ...args], {
    env,
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(child.error, undefined);
  return child;
}
test("built preflight distinguishes configuration from launch and never echoes storage roots", () => {
  const pending = invoke("production-preflight", candidate);
  assert.equal(pending.status, 2, pending.stderr);
  const report = JSON.parse(pending.stdout);
  assert.equal(report.configurationValid, true);
  assert.equal(report.launchReady, false);
  assert.ok(!pending.stdout.includes("synthetic-bucket"));
  const configuration = invoke("production-preflight", candidate, ["--configuration-only"]);
  assert.equal(configuration.status, 0, configuration.stderr);
  assert.equal(invoke("production-preflight", { NODE_ENV: "production" }).status, 1);
});
test("each built activation is for its own profile, and refuses the other before it connects", () => {
  const staging = {
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    VALO_STAGING_PRIVATE_OBJECT_DIR: "/synthetic-bucket/staging",
    VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
    VALO_WORKER_REPLICAS: "1",
    VALO_RELEASE_SHA: "a".repeat(40),
    VALO_WORKER_HEALTH_PORT: "8082",
    PORT: "8080",
    DATABASE_URL: "postgresql://synthetic@127.0.0.1:1/must_not_connect",
  };
  // The host supervisor's production mode runs the rehearsal's activation: a staging process refuses it.
  const rehearsal = invoke("production-preflight", staging, ["--activate-rehearsal"]);
  assert.equal(rehearsal.status, 1);
  assert.match(rehearsal.stderr, /PREFLIGHT_PROFILE_MISMATCH/);
  // And its staging mode runs staging's: a production process refuses that.
  const production = invoke("production-preflight", { ...candidate, DATABASE_URL: staging.DATABASE_URL }, [
    "--activate-staging",
  ]);
  assert.equal(production.status, 1);
  assert.match(production.stderr, /PREFLIGHT_PROFILE_MISMATCH/);
  // Staging's own activation reads staging's configuration, finds its files apart, and refuses here only
  // for what this configuration lacks; nothing it prints names the files' root.
  const own = invoke("production-preflight", staging, ["--activate-staging"]);
  assert.equal(own.status, 1);
  assert.match(own.stderr, /STAGING_PREFLIGHT_FAILED/);
  assert.equal(JSON.parse(own.stdout).configurationValid, true);
  assert.ok(!own.stdout.includes("synthetic-bucket"));
});
test("shipped worker still refuses production before starting work and probe requires explicit opt-in", () => {
  const worker = invoke("export-worker", {
    ...candidate,
    DATABASE_URL: "postgresql://synthetic@127.0.0.1:1/must_not_connect",
    SESSION_SECRET: "synthetic-only-no-external-calls",
  });
  assert.equal(worker.status, 1);
  assert.match(worker.stderr, /PRODUCTION_REHEARSAL_CONFIGURATION_REQUIRED/);
  assert.doesNotMatch(worker.stdout, /worker_started|worker_ready/);
  const supervisor = invoke("export-supervisor", candidate);
  assert.equal(supervisor.status, 1);
  assert.match(supervisor.stderr, /PRODUCTION_REHEARSAL_CONFIGURATION_REQUIRED/);
  assert.doesNotMatch(supervisor.stdout, /worker_supervisor.started/);
  const probe = invoke("production-storage-probe", candidate, ["--start"]);
  assert.equal(probe.status, 1);
  assert.match(probe.stderr, /EXPLICIT_STORAGE_PROBE_REQUIRED/);
  assert.equal(probe.stdout, "");
});

test("built monitoring probe requires explicit intent and reports only allowlisted failures", () => {
  const hidden = "https://hc-ping.com/private-capability-must-not-appear";
  const vars = { VALO_EXTERNAL_MONITORING: "healthchecks", VALO_WORKER_MONITOR_URL: hidden };
  const guarded = invoke("monitoring-probe", vars, ["worker", "failure"]);
  assert.equal(guarded.status, 1);
  assert.equal(guarded.stdout, "");
  assert.equal(guarded.stderr.trim(), "EXPLICIT_MONITORING_PROBE_REQUIRED");
  const invalid = invoke(
    "monitoring-probe",
    { ...vars, VALO_MONITORING_PROBE: "synthetic-notification-only" },
    ["worker", "failure"],
  );
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stderr.trim(), "EXTERNAL_MONITOR_CONFIGURATION_INVALID");
  assert.ok(!invalid.stderr.includes(hidden));
});

test("shipped retention inspector requires read-only intent before database access", () => {
  const denied = invoke("export-retention-inventory", { NODE_ENV: "development" }, [
    "inventory",
    "11111111-1111-4111-8111-111111111111",
  ]);
  assert.equal(denied.status, 1);
  assert.equal(denied.stdout, "");
  assert.equal(denied.stderr.trim(), "RETENTION_INSPECTION_USAGE_REQUIRED");
  const missing = invoke(
    "export-retention-inventory",
    { NODE_ENV: "development", VALO_RETENTION_INSPECTION: "read-only" },
    ["inventory", "11111111-1111-4111-8111-111111111111"],
  );
  assert.equal(missing.status, 1);
  assert.equal(missing.stdout, "");
  assert.equal(missing.stderr.trim(), "RETENTION_DATABASE_REQUIRED");
  // A development build on a host that marks a deployment, by any of its markers, is refused before it
  // connects.
  for (const marker of ["REPLIT_DEPLOYMENT", "REPLIT_DEPLOYMENT_ID"]) {
    const deployed = invoke(
      "export-retention-inventory",
      { NODE_ENV: "development", VALO_RETENTION_INSPECTION: "read-only", [marker]: "1" },
      ["inventory", "11111111-1111-4111-8111-111111111111"],
    );
    assert.equal(deployed.status, 1, marker);
    assert.equal(deployed.stdout, "", marker);
    assert.equal(deployed.stderr.trim(), "RETENTION_INSPECTION_CONTEXT_INVALID", marker);
  }
});

test("the built host probe runs only in a deployed profile's own configuration, and a failed check fails it, named by its code alone", async () => {
  const hidden = "postgresql://synthetic-probe-login@127.0.0.1:1/must_not_connect";
  // Staging's own configuration, valid in every respect but its database, which cannot be reached.
  const staging = {
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    VALO_STAGING_PRIVATE_OBJECT_DIR: "/synthetic-bucket/staging",
    VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
    VALO_WORKER_REPLICAS: "1",
    VALO_RELEASE_SHA: "b".repeat(40),
    VALO_WORKER_HEALTH_PORT: "8082",
    PORT: "8080",
    VALO_STAGING_DATABASE_ID: "33333333-3333-4333-8333-333333333333",
    VALO_EXTERNAL_MONITORING: "healthchecks",
    VALO_WORKER_MONITOR_URL: "https://hc-ping.com/" + "33333333-3333-4333-8333-333333333333",
    VALO_OPERATIONS_MONITOR_URL: "https://hc-ping.com/" + "44444444-4444-4444-8444-444444444444",
    VALO_TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
    SESSION_SECRET: "synthetic-staging-only-signing-key",
    VALO_CUSTOMER_AI_ENABLED: "false",
    VALO_SANDBOX_CHECKOUT_ENABLED: "false",
    VALO_SANDBOX_REFUNDS_ENABLED: "false",
    VALO_SANDBOX_DISPUTES_ENABLED: "false",
    DATABASE_URL: hidden,
  };
  for (const [env, args, code] of [
    [{ NODE_ENV: "development", DATABASE_URL: hidden }, [], "HOST_COMPATIBILITY_DEPLOYED_ONLY"],
    [staging, ["--only", "everything"], "HOST_COMPATIBILITY_USAGE"],
    [staging, ["--all"], "HOST_COMPATIBILITY_USAGE"],
    [{ ...staging, SESSION_SECRET: "short" }, ["--only", "database"], "STAGING_SIGNING_KEY_REQUIRED"],
  ] as const) {
    const refused = invoke("host-compatibility", env, [...args]);
    assert.equal(refused.status, 1, code);
    assert.equal(refused.stdout, "", code);
    assert.equal(refused.stderr.trim(), code);
  }
  const failed = invoke("host-compatibility", staging, ["--only", "database"]);
  assert.equal(failed.status, 1, failed.stderr);
  assert.deepEqual(
    failed.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
    [
      { check: "database", passed: false, detail: { error: "ECONNREFUSED" } },
      { checks: 1, passed: 0 },
    ],
  );
  assert.doesNotMatch(failed.stdout + failed.stderr, /synthetic-probe-login|must_not_connect/);
  // The network checks: a site origin where nothing answers, on a port just closed (fetch refuses some
  // ports outright, such as 1, before it connects), and no sign-in key, each fail by their code.
  const closed = await new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
  const unanswered = invoke(
    "host-compatibility",
    { ...staging, VALO_TRUSTED_ORIGIN: `https://127.0.0.1:${closed}` },
    ["--only", "domain,sign-in"],
  );
  assert.equal(unanswered.status, 1, unanswered.stderr);
  assert.deepEqual(
    unanswered.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line)),
    [
      { check: "domain", passed: false, detail: { host: `127.0.0.1:${closed}`, error: "ECONNREFUSED" } },
      { check: "sign-in", passed: false, detail: { error: "SIGNIN_KEY_REQUIRED" } },
      { checks: 2, passed: 0 },
    ],
  );
});

test("the built page timing report refuses any other usage by its code alone, and a database it cannot reach by the error's code, never the connection", async () => {
  // A port nothing listens on, just closed: the report's database is unreachable.
  const closed = await new Promise<number>((done) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => done(port));
    });
  });
  const env = {
    DATABASE_URL: `postgresql://synthetic-report-login:must_not_connect@127.0.0.1:${closed}/none`,
  };
  for (const args of [
    ["--from", "2026-11-01"],
    ["--from", "2026-11-31", "--to", "2026-12-02"],
    ["--from", "2026-11-02", "--to", "2026-11-01"],
    ["--from", "2025-01-01", "--to", "2026-11-01"],
    ["--days", "28"],
    ["--from", "2026-11-01", "--from", "2026-11-02"],
  ]) {
    const refused = invoke("page-timing-report", env, args);
    assert.equal(refused.status, 1, args.join(" "));
    assert.equal(refused.stdout, "", args.join(" "));
    assert.equal(refused.stderr.trim(), "PAGE_TIMING_REPORT_USAGE", args.join(" "));
  }
  const unreachable = invoke("page-timing-report", env, ["--from", "2026-11-01", "--to", "2026-11-28"]);
  assert.equal(unreachable.status, 1, unreachable.stderr);
  assert.equal(unreachable.stdout, "");
  assert.equal(unreachable.stderr.trim(), "ECONNREFUSED");
  assert.doesNotMatch(unreachable.stderr, /synthetic-report-login|must_not_connect/);
});
