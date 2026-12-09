import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { releaseEvidence } from "@workspace/valo-core";
import { ValoProblem } from "../../platform/valo-problem";
export type SourceTx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type SourceReader = Pick<SourceTx, "execute">;
export const sourceTime = (value: unknown) =>
  value instanceof Date ? value.getTime() : Date.parse(String(value));
export type SourceTarget = "content" | "rule";
/** All final source-dependent actions share this lock; a committed hold wins
 * against a later dispatch. Already-started external work cannot be recalled. */
export async function lockSourceState(tx: SourceReader, write = false) {
  await tx.execute(
    write ? sql`select pg_advisory_xact_lock(7502601)` : sql`select pg_advisory_xact_lock_shared(7502601)`,
  );
}
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type BindingWatchRow = {
  target_id: string;
  source_id: string;
  bundle_source_id: string;
  source_hash: string;
  raw_hash: string;
  url: string;
  last_raw_hash: string | null;
  checked_at: Date | string | null;
  failure_code: string | null;
  stopped_at: Date | string | null;
};

/**
 * Evaluates current source holds and source-watch freshness across a batch of content versions or
 * rule releases in at most two SQL round-trips (instead of 2 * N per-item queries), while preserving
 * exact real-time EDP-011 hold and withdrawal semantics.
 */
export async function sourceTargetsAllowed(
  tx: SourceReader,
  kind: SourceTarget,
  items: ReadonlyArray<{ id: string; raw: unknown }>,
  now = new Date(),
): Promise<Set<string>> {
  const fresh: Array<{
    id: string;
    raw: unknown;
    bundle: NonNullable<ReturnType<typeof releaseEvidence>>;
  }> = [];
  for (const item of items) {
    // A reviewed bundle or an owner-signed rule's (decision 0020).
    const b = releaseEvidence(item.raw);
    if (!b) continue;
    const checked = Date.parse(b.candidate.sourceCheckDate);
    const cadence = b.candidate.risk === "general" ? 90 : 30;
    if (!Number.isFinite(checked) || checked > +now || checked + cadence * 86400000 <= +now) continue;
    fresh.push({ id: item.id, raw: item.raw, bundle: b });
  }
  if (!fresh.length) return new Set();
  if (fresh.length === 1) {
    const only = fresh[0]!;
    return (await sourceTargetAllowed(tx, kind, only.id, only.raw, now)) ? new Set([only.id]) : new Set();
  }

  const targetIds = fresh.map((entry) => entry.id);
  const heldIds = new Set<string>();
  if (kind === "content") {
    const held = await tx.execute<{ target_id: string }>(
      sql`select distinct target_id::text as target_id
          from valo_source_impacts
          where target_kind = 'content'
            and target_id = any(array[${sql.join(
              targetIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )}])`,
    );
    for (const row of held.rows) heldIds.add(row.target_id.toLowerCase());
  } else {
    const candidateKeys = [...new Set(fresh.map((entry) => entry.bundle.candidate.id))];
    const candidateUuids = candidateKeys.filter((key) => UUID_PATTERN.test(key));
    const uuidClause = candidateUuids.length
      ? sql`target_id = any(array[${sql.join(
          candidateUuids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}]) or `
      : sql``;
    const held = await tx.execute<{
      target_kind: string;
      target_id: string | null;
      target_key: string | null;
      target_version: number | null;
    }>(
      sql`select target_kind, target_id::text as target_id, target_key, target_version
          from valo_source_impacts
          where (target_kind = 'rule' and target_id = any(array[${sql.join(
            targetIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )}]))
             or (target_kind = 'content' and (${uuidClause}target_key = any(array[${sql.join(
               candidateKeys.map((key) => sql`${key}`),
               sql`, `,
             )}]::text[])))`,
    );
    for (const entry of fresh) {
      const entryIdLower = entry.id.toLowerCase();
      const candidateId = entry.bundle.candidate.id;
      const candidateIdLower = candidateId.toLowerCase();
      const candidateVersion = entry.bundle.candidate.version;
      const impacted = held.rows.some(
        (row) =>
          (row.target_kind === "rule" && row.target_id?.toLowerCase() === entryIdLower) ||
          (row.target_kind === "content" &&
            (row.target_id?.toLowerCase() === candidateIdLower ||
              (row.target_key === candidateId && row.target_version === candidateVersion))),
      );
      if (impacted) heldIds.add(entryIdLower);
    }
  }

  const allowed = new Set<string>();
  const needingBindings: Array<{ id: string; bundle: NonNullable<ReturnType<typeof releaseEvidence>> }> = [];
  for (const entry of fresh) {
    if (heldIds.has(entry.id.toLowerCase())) continue;
    if (!entry.bundle.sources.length) {
      if (entry.bundle.candidate.evidenceMode === "original_operational") allowed.add(entry.id);
      continue;
    }
    needingBindings.push(entry);
  }
  if (!needingBindings.length) return allowed;

  const bindingIds = needingBindings.map((entry) => entry.id);
  const result = await tx.execute<BindingWatchRow>(
    sql`select b.target_id::text as target_id, b.source_id, b.bundle_source_id, b.source_hash, b.raw_hash,
               w.url, w.last_raw_hash, w.checked_at, w.failure_code, w.stopped_at
        from valo_source_release_bindings b
        join valo_source_watches w using(source_id)
        where b.target_kind = ${kind}
          and b.target_id = any(array[${sql.join(
            bindingIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )}])`,
  );
  const byTarget = new Map<string, BindingWatchRow[]>();
  for (const row of result.rows) {
    const key = row.target_id.toLowerCase();
    const group = byTarget.get(key);
    if (group) group.push(row);
    else byTarget.set(key, [row]);
  }
  for (const { id, bundle: b } of needingBindings) {
    const rows = byTarget.get(id.toLowerCase()) ?? [];
    if (rows.length !== b.sources.length) continue;
    const allFresh = b.sources.every((source) =>
      rows.some(
        (row) =>
          row.bundle_source_id === source.id &&
          row.source_hash === source.hash &&
          row.url === source.url &&
          row.raw_hash === row.last_raw_hash &&
          !row.failure_code &&
          // A source the register retired is no longer watched (source-register.md, slice 2).
          !row.stopped_at &&
          row.checked_at &&
          sourceTime(row.checked_at) <= +now &&
          sourceTime(row.checked_at) + 86400000 > +now,
      ),
    );
    if (allFresh) allowed.add(id);
  }
  return allowed;
}

export async function sourceTargetAllowed(
  tx: SourceReader,
  kind: SourceTarget,
  id: string,
  raw: unknown,
  now = new Date(),
) {
  // A reviewed bundle or an owner-signed rule's (decision 0020).
  const b = releaseEvidence(raw);
  if (!b) return false;
  const checked = Date.parse(b.candidate.sourceCheckDate);
  const cadence = b.candidate.risk === "general" ? 90 : 30;
  if (!Number.isFinite(checked) || checked > +now || checked + cadence * 86400000 <= +now) return false;
  const candidateId = b.candidate.id;
  const candidateUuid = UUID_PATTERN.test(candidateId);
  const held = await tx.execute(
    kind === "content"
      ? sql`select id from valo_source_impacts where target_kind = 'content' and target_id = ${id}::uuid limit 1`
      : candidateUuid
        ? sql`select id from valo_source_impacts
              where (target_kind = 'rule' and target_id = ${id}::uuid)
                 or (target_kind = 'content' and (target_id = ${candidateId}::uuid or (target_key = ${candidateId} and target_version = ${b.candidate.version})))
              limit 1`
        : sql`select id from valo_source_impacts
              where (target_kind = 'rule' and target_id = ${id}::uuid)
                 or (target_kind = 'content' and target_key = ${candidateId} and target_version = ${b.candidate.version})
              limit 1`,
  );
  if (held.rows.length) return false;
  if (!b.sources.length) return b.candidate.evidenceMode === "original_operational";
  const result = await tx.execute<Omit<BindingWatchRow, "target_id">>(
    sql`select b.source_id, b.bundle_source_id, b.source_hash, b.raw_hash,
               w.url, w.last_raw_hash, w.checked_at, w.failure_code, w.stopped_at
        from valo_source_release_bindings b
        join valo_source_watches w using(source_id)
        where b.target_kind = ${kind} and b.target_id = ${id}::uuid`,
  );
  if (result.rows.length !== b.sources.length) return false;
  return b.sources.every((source) =>
    result.rows.some(
      (row) =>
        row.bundle_source_id === source.id &&
        row.source_hash === source.hash &&
        row.url === source.url &&
        row.raw_hash === row.last_raw_hash &&
        !row.failure_code &&
        // A source the register retired is no longer watched (source-register.md, slice 2).
        !row.stopped_at &&
        row.checked_at &&
        sourceTime(row.checked_at) <= +now &&
        sourceTime(row.checked_at) + 86400000 > +now,
    ),
  );
}
/** Pause is independent of budget/merchant/release approval; resume never grants any of them. */
export async function assertSafetyActive(tx: SourceReader, key: "ai" | "checkout") {
  await lockSourceState(tx);
  const result = await tx.execute(
    sql`select key from valo_safety_switches where key=${key === "ai" ? "all_ai" : "checkout"} and enabled=false`,
  );
  if (result.rows.length)
    throw new ValoProblem(
      503,
      `${key === "ai" ? "AI assistance" : "Checkout"} is temporarily paused. Existing workspace records remain available.`,
    );
}
/**
 * Admits one external operation (a managed AI provider call or a new checkout start),
 * then runs it. A pause committed before admission refuses the operation. An admitted
 * operation cannot be recalled, and a pause does not wait for it.
 *
 * Nothing is held while `run` waits on the provider: no transaction, advisory lock or
 * pooled connection. Holding the shared source-state lock made every download that
 * queued behind a publication or hold wait for the slowest provider call, and holding
 * a connection let ten concurrent dispatches exhaust the pool and stop the API.
 */
export async function withSafetyDispatch<T>(key: "ai" | "checkout", run: () => Promise<T>) {
  const { db } = await import("@workspace/db");
  await db.transaction((tx) => assertSafetyActive(tx, key));
  return run();
}
