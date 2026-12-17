import test from "node:test";
import assert from "node:assert/strict";
import {
  browserSource,
  checkBrowser,
  checkDatabase,
  connectionBudget,
  OPERATOR_CONNECTIONS,
} from "./host-compatibility";
import { REPLIT_CHROMIUM } from "../../platform/chromium";

test("the one-machine Autoscale deployment budgets the API and operator with zero worker connections", () => {
  const paused = { VALO_WORKER_TOPOLOGY: "replit-autoscale-web", VALO_WORKER_REPLICAS: "0" };
  assert.deepEqual(connectionBudget(paused), { api: 26, worker: 0, workers: 0, operator: 5, total: 31 });
  for (const count of ["1", undefined]) {
    assert.throws(() => connectionBudget({ ...paused, VALO_WORKER_REPLICAS: count }), {
      code: "INVALID_WORKER_REPLICAS",
    });
  }
});

test("the connections a deployment may open are each pool at its maximum, in the API and each worker, with the operator's margin", () => {
  // The defaults: 10 and 10, the drafting and review logins' 2 each and the erasure's lock 2; the worker
  // has the queue's 3 too; the operator's commands, the migration's 1, the publisher's 2 and a backup's 2.
  assert.equal(OPERATOR_CONNECTIONS, 5);
  assert.deepEqual(connectionBudget({}), { api: 26, worker: 29, workers: 1, operator: 5, total: 60 });
  assert.deepEqual(
    connectionBudget({ VALO_DB_POOL_MAX: "20", VALO_CUSTOMER_DB_POOL_MAX: "5", VALO_WORKER_REPLICAS: "2" }),
    { api: 31, worker: 34, workers: 2, operator: 5, total: 31 + 2 * 34 + 5 },
  );
  for (const env of [{ VALO_DB_POOL_MAX: "0" }, { VALO_CUSTOMER_DB_POOL_MAX: "many" }])
    assert.throws(() => connectionBudget(env), /INVALID_DB_POOL_MAX/);
  for (const replicas of ["0", "-1", "1.5", "100"])
    assert.throws(() => connectionBudget({ VALO_WORKER_REPLICAS: replicas }), {
      code: "INVALID_WORKER_REPLICAS",
    });
  assert.deepEqual(connectionBudget({ VALO_API_REPLICAS: "2", VALO_WORKER_REPLICAS: "1" }), {
    api: 52,
    worker: 29,
    workers: 1,
    operator: 5,
    total: 52 + 29 + 5,
  });
  for (const apiReplicas of ["0", "-1", "1.5", "100"])
    assert.throws(() => connectionBudget({ VALO_API_REPLICAS: apiReplicas }), {
      code: "INVALID_API_REPLICAS",
    });
});

test("the database check passes when the limit, less its reserved slots, holds every connection the deployment may open", async () => {
  const settings = (row: Record<string, unknown>) => async () => ({ rows: [row] });
  const roomy = { max_connections: 100, superuser_reserved: 3, reserved: 0, open_now: 4 };
  const passed = await checkDatabase(settings(roomy), {});
  assert.equal(passed.passed, true);
  assert.deepEqual(passed.detail, {
    maxConnections: 100,
    reserved: 3,
    available: 97,
    needed: 60,
    api: 26,
    worker: 29,
    workers: 1,
    operator: 5,
    openNow: 4,
  });
  // Exactly enough passes; one slot short fails, PostgreSQL 16's reserved slots counted too.
  assert.equal((await checkDatabase(settings({ ...roomy, max_connections: 63 }), {})).passed, true);
  assert.equal((await checkDatabase(settings({ ...roomy, max_connections: 62 }), {})).passed, false);
  assert.equal(
    (await checkDatabase(settings({ ...roomy, max_connections: 63, reserved: 1 }), {})).passed,
    false,
  );
  // Settings it cannot read, a refused connection and a bad pool size each fail with their code alone.
  for (const [query, env, code] of [
    [
      settings({ max_connections: null, superuser_reserved: 3, reserved: 0 }),
      {},
      "DATABASE_SETTINGS_UNREADABLE",
    ],
    [async () => ({ rows: [] }), {}, "DATABASE_SETTINGS_UNREADABLE"],
    [
      async () => {
        throw Object.assign(Error("connect ECONNREFUSED 10.0.0.9:5432 for synthetic-login"), {
          code: "ECONNREFUSED",
        });
      },
      {},
      "ECONNREFUSED",
    ],
    [settings(roomy), { VALO_DB_POOL_MAX: "1000" }, "INVALID_DB_POOL_MAX"],
  ] as const) {
    const result = await checkDatabase(query, env);
    assert.equal(result.passed, false);
    assert.deepEqual(result.detail, { error: code });
  }
});

test("the browser check prints the synthetic page to PDF, names the Chromium this host would launch, and reports a failure by its code alone", async () => {
  assert.equal(browserSource({}), "playwright");
  assert.equal(browserSource({ executablePath: REPLIT_CHROMIUM }), "replit");
  assert.equal(browserSource({ executablePath: "/opt/synthetic/chromium" }), "configured");
  let closed = 0;
  const close = async () => {
    closed++;
  };
  let printed: unknown;
  const pdf = await checkBrowser(async (raw) => {
    printed = raw;
    return Buffer.from("%PDF-1.7 synthetic");
  }, close);
  assert.equal(pdf.passed, true);
  assert.equal(pdf.detail.bytes, 18);
  assert.equal(typeof pdf.detail.milliseconds, "number");
  assert.match(JSON.stringify(printed), /Synthetic text/);
  const html = await checkBrowser(async () => Buffer.from("<html>not a PDF</html>"), close);
  assert.equal(html.passed, false);
  const failed = await checkBrowser(async () => {
    throw Object.assign(Error("browserType.launch: Executable doesn't exist at /secret/path"), {
      code: "BROWSER_LAUNCH_FAILED",
    });
  }, close);
  assert.equal(failed.passed, false);
  assert.equal(failed.detail.error, "BROWSER_LAUNCH_FAILED");
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
  const unnamed = await checkBrowser(async () => {
    throw new TypeError("a message that names /secret/path");
  }, close);
  assert.equal(unnamed.detail.error, "TypeError");
  // The renderer's close hook is called after each check, whatever happened; it has no browser to close
  // since the PDF is drawn without one, but a renderer that holds something would close it here.
  assert.equal(closed, 4);
});
