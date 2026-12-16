import { performance } from "node:perf_hooks";
import {
  configuredPoolMax,
  ERASURE_LOCK_POOL_MAX,
  PUBLISHER_POOL_MAX,
  QUEUE_POOL_MAX,
  SERVICE_LOGIN_POOL_MAX,
} from "@workspace/db/pool-sizes";
import { closeRenderer, renderDocument } from "../../lib/valo-render";
import { chromiumLaunchPath, REPLIT_CHROMIUM } from "../../platform/chromium";
import { codeOf } from "./error-code";
import { workerPaused } from "../../platform/worker-topology";

/**
 * OPS-007's checks of a host (docs/architecture/host-compatibility.md), each answered with numbers,
 * names and codes only: never a key, a password, a connection string or a page's text.
 */
export const COMPATIBILITY_CHECKS = ["browser", "database", "domain", "sign-in", "providers"] as const;
export type CompatibilityCheck = (typeof COMPATIBILITY_CHECKS)[number];
export type CheckResult = {
  check: CompatibilityCheck;
  passed: boolean;
  detail: Record<string, string | number>;
};
type Environment = Record<string, string | undefined>;
type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/** A page the renderer prints, with nothing of a customer's in it. */
const PROBE_DOCUMENT = {
  title: "Host compatibility check",
  content: {
    fields: { issuerName: "", recipientName: "", documentNumber: "", issueDate: "", dueDate: "", notes: "" },
    blocks: [
      {
        id: "probe-1",
        type: "paragraph",
        text: "Synthetic text, printed to check this host's PDF renderer.",
        rows: [],
      },
    ],
    selectedClauses: [],
    formatting: { font: "sans", accent: "forest" },
  },
};

/** Which Chromium this host would launch for the source reader and the browser tests: the configured one,
 * Replit's, or Playwright's. The PDF renderer launches none. */
export function browserSource(launch: { executablePath?: string } = chromiumLaunchPath()) {
  if (!launch.executablePath) return "playwright";
  return launch.executablePath === REPLIT_CHROMIUM ? "replit" : "configured";
}

/** Prints the synthetic page to PDF with the export renderer, which the API and the worker both use and
 * which draws it in Node without a browser. */
export async function checkBrowser(
  render: (raw: unknown, format: "pdf", revision: number) => Promise<Buffer> = renderDocument,
  close: () => Promise<void> = closeRenderer,
): Promise<CheckResult> {
  const browser = browserSource();
  const started = performance.now();
  try {
    const bytes = await render(PROBE_DOCUMENT, "pdf", 1);
    return {
      check: "browser",
      passed: bytes.subarray(0, 5).toString("latin1") === "%PDF-",
      detail: { browser, bytes: bytes.length, milliseconds: Math.round(performance.now() - started) },
    };
  } catch (error) {
    return { check: "browser", passed: false, detail: { browser, error: codeOf(error) } };
  } finally {
    await close();
  }
}

/** The release's migration or bootstrap (one connection), the publisher's pool and a backup's dump. */
export const OPERATOR_CONNECTIONS = 1 + PUBLISHER_POOL_MAX + 2;

/**
 * The connections the serving processes may hold at once, each pool at its maximum: the application's
 * and the customer requests' pools, the drafting and review logins' and the erasure's lock, in the API
 * (one machine maximum on Autoscale) and in each worker replica, which has the queue's own pool too,
 * with the margin for the operator's commands.
 */
export function connectionBudget(env: Environment) {
  const pools =
    configuredPoolMax(env.VALO_DB_POOL_MAX) +
    configuredPoolMax(env.VALO_CUSTOMER_DB_POOL_MAX) +
    2 * SERVICE_LOGIN_POOL_MAX +
    ERASURE_LOCK_POOL_MAX;
  const rawApiReplicas = env.VALO_API_REPLICAS ?? "1";
  if (!/^[1-9][0-9]?$/.test(rawApiReplicas)) throw Object.assign(Error(), { code: "INVALID_API_REPLICAS" });
  const apiReplicas = Number(rawApiReplicas);
  const replicas = env.VALO_WORKER_REPLICAS ?? "1";
  const valid = workerPaused(env) ? replicas === "0" : /^[1-9][0-9]?$/.test(replicas);
  if (!valid) throw Object.assign(Error(), { code: "INVALID_WORKER_REPLICAS" });
  const workers = Number(replicas);
  const api = pools * apiReplicas;
  const worker = workers ? pools + QUEUE_POOL_MAX : 0;
  return {
    api,
    worker,
    workers,
    operator: OPERATOR_CONNECTIONS,
    total: api + workers * worker + OPERATOR_CONNECTIONS,
  };
}

/** Whether the database's connection limit leaves room for every connection the deployment may open. */
export async function checkDatabase(query: Query, env: Environment): Promise<CheckResult> {
  try {
    const budget = connectionBudget(env);
    const { rows } = await query(`SELECT current_setting('max_connections')::int AS max_connections,
      current_setting('superuser_reserved_connections')::int AS superuser_reserved,
      COALESCE(NULLIF(current_setting('reserved_connections', true), '')::int, 0) AS reserved,
      (SELECT count(*)::int FROM pg_stat_activity WHERE backend_type = 'client backend') AS open_now`);
    const row = rows[0];
    const count = (value: unknown) => (typeof value === "number" && Number.isInteger(value) ? value : NaN);
    const max = count(row?.max_connections);
    const reserved = count(row?.superuser_reserved) + count(row?.reserved);
    if (!Number.isInteger(max) || !Number.isInteger(reserved))
      throw Object.assign(Error(), { code: "DATABASE_SETTINGS_UNREADABLE" });
    const available = max - reserved;
    return {
      check: "database",
      passed: budget.total <= available,
      detail: {
        maxConnections: max,
        reserved,
        available,
        needed: budget.total,
        api: budget.api,
        worker: budget.worker,
        workers: budget.workers,
        operator: budget.operator,
        openNow: count(row?.open_now),
      },
    };
  } catch (error) {
    return { check: "database", passed: false, detail: { error: codeOf(error) } };
  }
}
