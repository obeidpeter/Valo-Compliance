import { sql, type SQL } from "drizzle-orm";
import type { db } from "@workspace/db";
import { logger } from "../platform/logger";
import { quotaLimit, quotaPolicy, type QuotaBucket, type QuotaDecision } from "./valo-quota-policy";
export { quotaLimit, quotaPolicy, quotaSubjectHash } from "./valo-quota-policy";

export type QuotaCheckInput = {
  bucket: QuotaBucket;
  subjectHash: string;
  limit?: number;
  window?: "minute" | "day";
};

let cachedDb: typeof db | undefined;
async function sharedDb(): Promise<typeof db> {
  cachedDb ??= (await import("@workspace/db")).db;
  return cachedDb;
}

function validateQuotaInput(
  bucket: QuotaBucket,
  subjectHash: string,
  limit: number,
  window: "minute" | "day",
) {
  if (
    !Object.hasOwn(quotaPolicy, bucket) ||
    !/^[a-f0-9]{64}$/.test(subjectHash) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 10000
  )
    throw new Error("InvalidQuotaConfiguration");
  if (!["minute", "day"].includes(window)) throw new Error("InvalidQuotaConfiguration");
}

function cteNames(): readonly SQL[] {
  return [sql`c0`, sql`c1`, sql`c2`, sql`c3`, sql`c4`, sql`c5`, sql`c6`, sql`c7`];
}

/**
 * Evaluates one or more quota buckets sequentially in a single PostgreSQL round-trip using chained
 * short-circuiting CTEs: if bucket k is refused, buckets > k are not incremented. Returns the first
 * refused decision (with its index), or the final decision when all pass.
 */
export async function consumeQuotas(
  checks: readonly QuotaCheckInput[],
  executor?: Pick<typeof db, "execute">,
): Promise<{ decision: QuotaDecision; deniedIndex: number }> {
  const names = cteNames();
  if (!checks.length || checks.length > names.length) throw new Error("InvalidQuotaConfiguration");
  const normalized = checks.map((item) => {
    const limit = item.limit ?? quotaLimit(item.bucket);
    const window = item.window ?? "minute";
    validateQuotaInput(item.bucket, item.subjectHash, limit, window);
    return { bucket: item.bucket, subjectHash: item.subjectHash, limit, window };
  });
  if (normalized.length === 1) {
    const only = normalized[0]!;
    const decision = await consumeQuota(only.bucket, only.subjectHash, only.limit, only.window, executor);
    return { decision, deniedIndex: decision.allowed ? -1 : 0 };
  }
  const run = executor ?? (await sharedDb());
  const ctes: SQL[] = [
    sql`stamps AS (
      SELECT
        date_trunc('minute', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS min_started,
        date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS day_started
    )`,
  ];
  const selects: SQL[] = [];
  for (const [index, item] of normalized.entries()) {
    const name = names[index]!;
    const prev = index > 0 ? names[index - 1] : undefined;
    const started = item.window === "day" ? sql`day_started` : sql`min_started`;
    const duration = item.window === "day" ? sql`interval '1 day'` : sql`interval '1 minute'`;
    const retention = item.window === "day" ? sql`interval '2 days'` : sql`interval '2 minutes'`;
    const guard = prev ? sql`WHERE EXISTS (SELECT 1 FROM ${prev})` : sql``;
    ctes.push(sql`${name} AS (
      INSERT INTO valo_rate_buckets (bucket, subject_hash, window_started_at, used_count, expires_at)
      SELECT ${item.bucket}, ${item.subjectHash}, ${started}, 1, ${started} + ${retention}
      FROM stamps ${guard}
      ON CONFLICT (bucket, subject_hash, window_started_at)
      DO UPDATE SET used_count = valo_rate_buckets.used_count + 1
      WHERE valo_rate_buckets.used_count < ${item.limit}
      RETURNING used_count
    )`);
    selects.push(sql`SELECT
      ${index}::integer AS idx,
      EXISTS(SELECT 1 FROM ${name}) AS allowed,
      COALESCE((SELECT used_count FROM ${name}), ${item.limit})::integer AS used,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (${started} + ${duration} - statement_timestamp()))))::integer AS "retryAfter",
      (${started} + ${duration}) AS "resetAt"
      FROM stamps`);
  }
  const result = await run.execute<{
    idx: number;
    allowed: boolean;
    used: number;
    retryAfter: number;
    resetAt: Date;
  }>(sql`WITH ${sql.join(ctes, sql`, `)} ${sql.join(selects, sql` UNION ALL `)} ORDER BY idx`);
  if (result.rows.length !== normalized.length) throw new Error("QuotaStorageUnavailable");
  for (const row of result.rows) {
    const spec = normalized[row.idx]!;
    if (!row.allowed) {
      return {
        deniedIndex: row.idx,
        decision: {
          allowed: false,
          used: Number(row.used),
          retryAfter: Number(row.retryAfter),
          resetAt: new Date(row.resetAt),
          limit: spec.limit,
        },
      };
    }
  }
  const lastRow = result.rows[result.rows.length - 1]!;
  const lastSpec = normalized[normalized.length - 1]!;
  return {
    deniedIndex: -1,
    decision: {
      allowed: true,
      used: Number(lastRow.used),
      retryAfter: Number(lastRow.retryAfter),
      resetAt: new Date(lastRow.resetAt),
      limit: lastSpec.limit,
    },
  };
}

/** One DB-clock window across processes; no per-process in-memory fallback. */
export async function consumeQuota(
  bucket: QuotaBucket,
  subjectHash: string,
  limit: number = quotaLimit(bucket),
  window: "minute" | "day" = "minute",
  executor?: Pick<typeof db, "execute">,
): Promise<QuotaDecision> {
  validateQuotaInput(bucket, subjectHash, limit, window);
  const duration = window === "day" ? sql`interval '1 day'` : sql`interval '1 minute'`;
  const retention = window === "day" ? sql`interval '2 days'` : sql`interval '2 minutes'`;
  // The shared database unless the caller passes its own transaction.
  const run = executor ?? (await sharedDb());
  const result = await run.execute<{
    allowed: boolean;
    used: number;
    retryAfter: number;
    resetAt: Date;
  }>(sql`
    WITH stamp AS (SELECT date_trunc(${window}, statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS started),
    consumed AS (
      INSERT INTO valo_rate_buckets (bucket, subject_hash, window_started_at, used_count, expires_at)
      SELECT ${bucket}, ${subjectHash}, started, 1, started + ${retention} FROM stamp
      ON CONFLICT (bucket, subject_hash, window_started_at)
      DO UPDATE SET used_count = valo_rate_buckets.used_count + 1
      WHERE valo_rate_buckets.used_count < ${limit}
      RETURNING used_count
    )
    SELECT EXISTS(SELECT 1 FROM consumed) AS allowed,
      COALESCE((SELECT used_count FROM consumed), ${limit}) AS used,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (started + ${duration} - statement_timestamp()))))::integer AS "retryAfter",
      started + ${duration} AS "resetAt" FROM stamp
  `);
  const row = result.rows[0];
  if (!row) throw new Error("QuotaStorageUnavailable");
  return { ...row, resetAt: new Date(row.resetAt), limit };
}

/** Request-driven expiry only; not a claim of an independently running scheduler. */
export async function purgeExpiredQuotaBuckets(): Promise<void> {
  const database = await sharedDb();
  await database.execute(sql`DELETE FROM valo_rate_buckets WHERE expires_at < CURRENT_TIMESTAMP`);
}

const PURGE_INTERVAL_MS = 30_000;
let lastPurgeStartedAt = 0;
/**
 * Expired buckets never affect a decision (windows are keyed by their start), so
 * cleanup runs at most every 30 seconds per process and never delays a request.
 */
export function schedulePurgeExpiredQuotaBuckets(now = Date.now()): void {
  if (now - lastPurgeStartedAt < PURGE_INTERVAL_MS) return;
  lastPurgeStartedAt = now;
  void purgeExpiredQuotaBuckets().catch((error) => logger.warn({ event: "quota.purge_failed", err: error }));
}
