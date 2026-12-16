import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { sourceReference } from "./source-reference";
import { lockSourceState, sourceTime, type SourceTx } from "./valo-source-state";
import {
  impactSourceDependants,
  processSourceDependencyJob,
  processSourceImpact,
  queueExpiredSourceReviews,
  recordSourceImpact,
} from "./valo-source-corrections";
import { assertCapability } from "../../platform/profile-capabilities";
import { logger } from "../../platform/logger";
import {
  compareAt,
  compareRulePdf,
  comparisonInterval,
  developmentChecksEnabled,
  sameWatch,
  signedRuleWatches,
  type RuleWatch,
} from "./development-rule-pdfs";
import { ndpcComparisonUrl, referenceFor } from "./source-fetch";
export async function registerSourceWatch(tx: SourceTx, id: string) {
  // A lead kept in the repository, or a source a Content editor added to the register at an address on
  // a policy host. No request URL or newly discovered domain is fetched.
  const source = await sourceReference(tx, id);
  // A source the register retired starts stopped (docs/architecture/source-register.md, slice 2).
  await tx.execute(
    sql`insert into valo_source_watches(source_id,url,risk,stopped_at) values(${source.id},${source.url},'high',
     case when (select status from valo_source_register where source_id=${source.id} order by version desc limit 1)='retired' then now() end)
     on conflict(source_id) do nothing`,
  );
}
async function queueSourceCheck(tx: SourceTx, sourceId: string, now: Date, deferScheduleAdvance = false) {
  // Re-arm a completed same-day slot when next_check_at is due again (for example after a retained
  // official PDF's 24h observation window expires on the same UTC date or an owner re-checks).
  // Never disturb an active pending/running job, and never advance next_check_at if nothing queued
  // or when a daily comparison will record its own next_check_at upon completion.
  const queued = await tx.execute(
    sql`insert into valo_source_check_jobs(id,source_id,day,status)
        values(${randomUUID()}::uuid,${sourceId},${now.toISOString().slice(0, 10)}::date,'pending')
        on conflict(source_id,day) do update
          set status='pending',attempts=0,result=null,snapshot_id=null,lease_token=null,lease_until=null,created_at=now()
          where valo_source_check_jobs.status='complete'
        returning id`,
  );
  if (queued.rows.length && !deferScheduleAdvance) {
    await tx.execute(
      sql`update valo_source_watches set next_check_at=${new Date(+now + 86400000)} where source_id=${sourceId}`,
    );
  }
}
export async function scheduleSourceChecks(now = new Date()) {
  // The database client loads when a check runs, not with every reader of the source code.
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    const sources = await tx.execute(
      sql`select source_id from valo_source_watches where next_check_at<=${now} and stopped_at is null order by next_check_at,source_id for update skip locked limit 10`,
    );
    for (const source of sources.rows) await queueSourceCheck(tx, String(source.source_id), now);
  });
}
type Claim = { id: string; source_id: string; token: string };
type Capture = {
  raw_checksum?: unknown;
  text_checksum?: unknown;
  mime?: unknown;
  extraction_version?: unknown;
};
const isPage = (capture: Capture) => capture.mime === "text/html" || capture.mime === "application/xhtml+xml";
/**
 * What a successful new capture means for a watched source.
 *
 * A file is compared by its bytes: a different file is a different text until someone has read it.
 * A web page is compared by the words read from it, because a page can return different bytes on
 * every request (an email-protection or anti-bot code) while saying the same words. A page counts
 * as saying the same words only when the watch's current capture and the new one are both pages,
 * were read by the same version of the extractor, and the words read are identical.
 */
export function captureOutcome(
  lastRawHash: unknown,
  current: Capture | undefined,
  next: Capture,
): "first" | "same_file" | "same_words" | "changed" {
  if (!lastRawHash) return "first";
  if (!next.raw_checksum || !next.text_checksum) return "changed";
  if (lastRawHash === next.raw_checksum) return "same_file";
  return current &&
    current.raw_checksum === lastRawHash &&
    isPage(current) &&
    isPage(next) &&
    current.text_checksum === next.text_checksum &&
    !!next.extraction_version &&
    current.extraction_version === next.extraction_version
    ? "same_words"
    : "changed";
}
export async function claimSourceCheck(now = new Date()): Promise<Claim | null> {
  return claimNext(now);
}

async function claimNext(now: Date, requested?: string, daily?: RuleWatch): Promise<Claim | null> {
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7502602)`);
    if (
      (
        await tx.execute(
          sql`select id from valo_source_check_jobs where status='running' and lease_until>${now} limit 1`,
        )
      ).rows.length
    )
      return null;
    // A manual check may claim only this source's own due work, never the next
    // unrelated item. Use the same global lease, daily key, retry and stop rules.
    if (requested !== undefined) {
      const watch = (
        await tx.execute(sql`select w.source_id, w.next_check_at, w.checked_at, w.failure_code,
          s.fetched_at as snapshot_fetched_at
        from valo_source_watches w
        left join valo_source_snapshots s on s.id = w.last_snapshot_id and s.source_id = w.source_id
        where w.source_id=${requested} and w.stopped_at is null for update of w skip locked`)
      ).rows[0];
      if (!watch) return null;
      const needsFreshPrimary =
        !daily &&
        requested === "S04" &&
        (!watch.snapshot_fetched_at || sourceTime(watch.snapshot_fetched_at) <= +now - 86_400_000);
      if (daily) {
        if (!developmentChecksEnabled() || daily.source_id !== requested) return null;
        const live = (await signedRuleWatches(tx, now)).find((w) => sameWatch(daily, w));
        if (!live || !(compareAt(live) <= +now)) return null;
      } else if (
        !needsFreshPrimary &&
        watch.checked_at &&
        !watch.failure_code &&
        sourceTime(watch.checked_at) > +now - 86_400_000
      )
        return null;
      const outstanding = (
        await tx.execute(sql`select id from valo_source_check_jobs
        where source_id=${requested} and status in ('pending','running') limit 1`)
      ).rows.length;
      if (!outstanding && (daily || needsFreshPrimary || sourceTime(watch.next_check_at) <= +now))
        await queueSourceCheck(tx, requested, now, Boolean(daily));
    }
    const row = (
      await tx.execute(sql`select j.id,j.source_id,j.attempts,w.stopped_at from valo_source_check_jobs j
   join valo_source_watches w on w.source_id=j.source_id
   where ((j.status='pending' and (j.lease_until is null or j.lease_until<=${now}))
      or (j.status='running' and j.lease_until<=${now}))
   ${requested === undefined ? sql`` : sql`and j.source_id=${requested}`}
   order by j.created_at,j.id for update of j skip locked limit 1`)
    ).rows[0];
    if (!row) return null;
    // A job queued before its source was retired fetches nothing.
    if (row.stopped_at) {
      await tx.execute(
        sql`update valo_source_check_jobs set status='complete',result='SOURCE_WATCH_STOPPED',lease_token=null,lease_until=null where id=${String(row.id)}::uuid`,
      );
      return null;
    }
    if (Number(row.attempts) >= 3) {
      await tx.execute(
        sql`update valo_source_check_jobs set status='complete',result='SOURCE_ATTEMPT_LIMIT',lease_token=null,lease_until=null where id=${String(row.id)}::uuid`,
      );
      await tx.execute(
        sql`update valo_source_watches set failure_code='SOURCE_ATTEMPT_LIMIT' where source_id=${String(row.source_id)}`,
      );
      return null;
    }
    const token = randomUUID();
    // Source fetch/extraction/storage has its own finite transport limits. The
    // five-minute lease bounds abandoned jobs; late results cannot win a new lease.
    await tx.execute(
      sql`update valo_source_check_jobs set status='running',attempts=attempts+1,lease_token=${token}::uuid,lease_until=${new Date(+now + 300000)} where id=${String(row.id)}::uuid`,
    );
    return { id: String(row.id), source_id: String(row.source_id), token };
  });
}
// Rechecking a retained document never renews its original 24-hour observation window.
function snapshotCheckTime(snapshot: Record<string, unknown> | null | undefined, now: Date) {
  const metadata = snapshot?.metadata;
  if (
    !metadata ||
    typeof metadata !== "object" ||
    !("retrieval" in metadata) ||
    metadata.retrieval !== "retained_official_pdf"
  )
    return now;
  const obtained = sourceTime(snapshot?.fetched_at);
  if (
    snapshot?.source_id !== "S04" ||
    snapshot.http_status !== 200 ||
    !("directStatus" in metadata) ||
    metadata.directStatus !== 403 ||
    !("retrievedAt" in metadata) ||
    sourceTime(metadata.retrievedAt) !== obtained ||
    !Number.isFinite(obtained) ||
    obtained > +now ||
    obtained + 86_400_000 <= +now
  )
    return null;
  return new Date(obtained);
}
export async function completeSourceCheck(claim: Claim, snapshotId: string | null, now = new Date()) {
  const { db } = await import("@workspace/db");
  return db.transaction((tx) => completeSourceCheckIn(tx, claim, snapshotId, now));
}
async function lockedJob(tx: SourceTx, claim: Claim, now: Date) {
  await lockSourceState(tx, true);
  const job = (
    await tx.execute(sql`select * from valo_source_check_jobs where id=${claim.id}::uuid for update`)
  ).rows[0];
  if (
    !job ||
    job.source_id !== claim.source_id ||
    job.status !== "running" ||
    job.lease_token !== claim.token ||
    !job.lease_until ||
    sourceTime(job.lease_until) <= +now
  )
    return null;
  return job;
}

async function retryTransient(
  tx: SourceTx,
  claim: Claim,
  attempts: number,
  failure: string | null,
  snapshotId: string | null,
  now: Date,
) {
  if (
    !failure ||
    attempts >= 3 ||
    !(
      failure === "SOURCE_DNS_TIMEOUT" ||
      failure.startsWith("SOURCE_TRANSPORT_") ||
      /^SOURCE_HTTP_(?:429|5\d\d)$/.test(failure)
    )
  )
    return false;
  await tx.execute(sql`update valo_source_check_jobs set status='pending',snapshot_id=${snapshotId}::uuid,
     result=${failure},lease_token=null,lease_until=${new Date(+now + attempts * 300_000)} where id=${claim.id}::uuid`);
  return true;
}

/** The completion itself, on the caller's transaction. Only `completeSourceCheck` and tests call it. */
export async function completeSourceCheckIn(
  tx: SourceTx,
  claim: Claim,
  snapshotId: string | null,
  now = new Date(),
) {
  const job = await lockedJob(tx, claim, now);
  if (!job) return false;
  const prior = (
    await tx.execute(sql`select * from valo_source_watches where source_id=${claim.source_id} for update`)
  ).rows[0]!;
  const snapshot = snapshotId
    ? (
        await tx.execute(
          sql`select * from valo_source_snapshots where id=${snapshotId}::uuid and source_id=${claim.source_id}`,
        )
      ).rows[0]
    : null;
  const checkedAt = snapshotCheckTime(snapshot, now);
  const okay =
    !!checkedAt &&
    !!snapshot &&
    snapshot.status === "retrieved_unreviewed" &&
    snapshot.raw_checksum &&
    snapshot.text_checksum &&
    snapshot.raw_object_key &&
    snapshot.text_object_key;
  const failure = okay ? null : String(snapshot?.failure_code ?? "SOURCE_CAPTURE_UNCONFIRMED");
  // Transient .gov.ng network/DNS/5xx/429 hiccups retry up to 3 attempts with backoff before marking the
  // watch failed and holding live dependants.
  if (
    await retryTransient(tx, claim, Number(job.attempts), failure, snapshot ? String(snapshot.id) : null, now)
  )
    return true;
  const current =
    okay && prior.last_snapshot_id
      ? (
          await tx.execute(
            sql`select raw_checksum,text_checksum,mime,extraction_version from valo_source_snapshots
   where id=${String(prior.last_snapshot_id)}::uuid and source_id=${claim.source_id}`,
          )
        ).rows[0]
      : undefined;
  const outcome = okay ? captureOutcome(prior.last_raw_hash, current, snapshot!) : null;
  const changed = outcome === "changed";
  // A page that says the same words under different bytes: the watch goes on naming the capture
  // it already holds, so whatever is bound to that capture stays bound. Only the time of the
  // check moves. The new capture is kept, and this job's record names it.
  const moveToNew = Boolean(okay) && outcome !== "same_words";
  await tx.execute(sql`update valo_source_check_jobs set status='complete',snapshot_id=${snapshot ? String(snapshot.id) : null}::uuid,
   result=${failure ?? (changed ? "SOURCE_CHANGED" : outcome === "same_words" ? "SOURCE_SAME_WORDS" : "SOURCE_CAPTURED")},lease_token=null,lease_until=null where id=${claim.id}::uuid`);
  const observed = okay && checkedAt ? checkedAt : now;
  await tx.execute(sql`update valo_source_watches set checked_at=${observed},failure_code=${failure},
   next_check_at=case when ${observed !== now} then least(next_check_at,${new Date(+observed + 86_400_000)}) else next_check_at end,
   last_snapshot_id=case when ${moveToNew} then ${snapshot ? String(snapshot.id) : null}::uuid else last_snapshot_id end,
   last_raw_hash=case when ${moveToNew} then ${snapshot ? String(snapshot.raw_checksum) : null} else last_raw_hash end where source_id=${claim.source_id}`);
  if (!okay || changed)
    await impactSourceDependants(
      tx,
      claim.source_id,
      okay
        ? "The official source bytes changed; claims require fresh review."
        : "The official source could not be verified by the daily check.",
      `check:${claim.id}`,
      snapshot ? String(snapshot.id) : null,
    );
  return true;
}
/** The comparison write itself, on the caller's transaction. Only `compareAndRecord` and tests call it. */
export async function compareAndRecordIn(
  tx: SourceTx,
  claim: Claim,
  watch: RuleWatch,
  read: Awaited<ReturnType<typeof compareRulePdf>>,
  start: Date,
  observed: Date,
  now = new Date(),
) {
  const job = await lockedJob(tx, claim, now);
  if (!job) return "SOURCE_LEASE_LOST";
  await tx.execute(
    sql`select source_id from valo_source_watches where source_id=${claim.source_id} for update`,
  );
  const recordedAt = +observed <= +now ? observed : now;
  const live =
    developmentChecksEnabled() &&
    +recordedAt > sourceTime(watch.checked_at) &&
    sourceTime(job.lease_until) > +now &&
    (await signedRuleWatches(tx, now)).some((w) => sameWatch(watch, w));
  if (!live) {
    await tx.execute(sql`update valo_source_check_jobs set status='complete',result='SOURCE_SCOPE_CHANGED',
      lease_token=null,lease_until=null where id=${claim.id}::uuid`);
    return "SOURCE_SCOPE_CHANGED";
  }
  const { failure, backup } = read;
  const result = failure ?? (backup ? "SOURCE_NCC_MATCH_AFTER_NDPC_403" : "SOURCE_SAME_PDF");
  let receipt = failure ? null : watch.last_snapshot_id;
  if (backup || (failure && read.digest)) {
    receipt = randomUUID();
    const url = referenceFor(watch.source_id).url;
    const metadata = {
      retrieval: "development_rule_comparison",
      directStatus: backup ? 403 : 200,
      comparedWith: watch.last_snapshot_id,
      ruleRelease: watch.target_id,
    };
    const state = !failure ? "confirmed_rule_copy" : read.digest ? "held_changed" : "held_unconfirmed";
    await tx.execute(sql`insert into valo_source_snapshots
      (id,source_id,url,final_url,attempted_at,fetched_at,status,http_status,mime,raw_checksum,bytes,
       extraction_version,failure_code,metadata)
      values(${receipt}::uuid,${watch.source_id},${url},${backup ? ndpcComparisonUrl : url},${start},${read.digest ? recordedAt : null},
        ${state},${read.status ?? null},${read.digest ? "application/pdf" : null},${read.digest ?? null},${read.size ?? null},
        'sha256-only',${failure},${JSON.stringify(metadata)}::jsonb)`);
  }
  if (await retryTransient(tx, claim, Number(job.attempts), failure, receipt, now)) return "SOURCE_RETRY";
  await tx.execute(sql`update valo_source_check_jobs set status='complete',snapshot_id=${receipt}::uuid,
    result=${result},lease_token=null,lease_until=null where id=${claim.id}::uuid`);
  if (failure) {
    await tx.execute(
      sql`update valo_source_watches set failure_code=${failure} where source_id=${watch.source_id}`,
    );
    // The general worker is paused during development daily checks, so record the sticky impact
    // and Staff review item directly for the exclusive signed rule release. Customer task/notice
    // fan-out stays in phase='tasks' for the worker when active.
    const reason =
      failure === "SOURCE_CHANGED"
        ? "The official PDF changed. Review the signed rule."
        : failure === "SOURCE_NCC_MISMATCH"
          ? "The Nigerian Communications Commission copy did not match the signed NDPC PDF. Review the signed rule."
          : "The daily development check could not confirm the official PDF.";
    await recordSourceImpact(tx, {
      kind: "rule",
      id: watch.target_id,
      sourceId: watch.source_id,
      oldSnapshotId: watch.last_snapshot_id,
      newSnapshotId: receipt,
      reason,
      actor: "service:source-monitor",
      causeKey: `dev-rule:${claim.id}:${+now}`,
      dedupe: `dev-rule:${claim.id}:${+now}:rule:${watch.target_id}`,
    });
  } else {
    await tx.execute(sql`update valo_source_watches set checked_at=${recordedAt},
      next_check_at=${new Date(+recordedAt + comparisonInterval)} where source_id=${watch.source_id}`);
  }
  return result;
}
/** A comparison cannot publish or replace evidence. The job points to the existing document for
 * an identical direct read. A different document or the specific NCC fallback gets a separate,
 * immutable receipt with no storage keys: it can never be mistaken for a publishable capture. */
async function compareAndRecord(claim: Claim, watch: RuleWatch) {
  const { db } = await import("@workspace/db");
  const start = new Date();
  const read = await compareRulePdf(watch);
  const observed = new Date();
  return db.transaction((tx) => compareAndRecordIn(tx, claim, watch, read, start, observed, new Date()));
}

/** Use the API's existing maintenance minute. A sleeping preview catches up on start.
 * No new timer, queue drain, storage operation or worker. At most one PDF per pass. */
export function developmentRuleChecks() {
  let stopped = false,
    next = 0,
    running: Promise<void> | undefined;
  async function turn() {
    const { db } = await import("@workspace/db");
    const now = new Date();
    const rows = await signedRuleWatches(db, now);
    // Wake promptly for a retry or another due file, but do not poll PostgreSQL every minute.
    next = Math.min(+now + 3_600_000, ...rows.map(compareAt));
    const due = rows.find((w) => compareAt(w) <= +now);
    if (stopped || !due) return;
    const claim = await claimNext(now, due.source_id, due);
    if (!claim) return;
    const result = await compareAndRecord(claim, due);
    const fields = { event: "source_monitor.development_rule", sourceId: due.source_id, result };
    if (result === "SOURCE_NCC_MATCH_AFTER_NDPC_403" || result === "SOURCE_SAME_PDF") logger.info(fields);
    else logger.warn(fields);
  }
  function tick() {
    if (stopped || Date.now() < next || !developmentChecksEnabled()) return;
    return (running ??= turn()
      .catch(() => {
        next = Date.now() + 300_000;
        logger.warn({ event: "source_monitor.development_rule_unconfirmed" });
      })
      .finally(() => {
        running = undefined;
      }));
  }
  return {
    tick,
    async stop() {
      stopped = true;
      await running;
    },
  };
}

const SOURCE_CAPTURE_TIMEOUT_MS = 180_000;
const ON_DEMAND_SOURCE_CAPTURE_TIMEOUT_MS = 25_000;
const SOURCE_CAPTURE_SUPERSEDE_MS = 360_000;
let captureInFlight: { promise: Promise<string>; startedAt: number } | null = null;
type ReadSnapshot = (leadId: string) => Promise<string>;
const readSnapshot: ReadSnapshot = async (id) =>
  (await (await import("./source-capture")).captureReference(id)).id;

async function checkOneSource(
  requested?: string,
  read: ReadSnapshot = readSnapshot,
  timeoutMs = SOURCE_CAPTURE_TIMEOUT_MS,
) {
  if (captureInFlight && Date.now() - captureInFlight.startedAt >= SOURCE_CAPTURE_SUPERSEDE_MS) {
    logger.warn({ event: "source_monitor.capture_superseded" });
    captureInFlight = null;
  }
  // One bounded source fetch per wake-up. No provider review or external message
  // is performed; required review work remains explicitly held for authorization.
  const claim = captureInFlight ? null : await claimNext(new Date(), requested);
  if (claim) {
    let id: string | null = null,
      timer: ReturnType<typeof setTimeout> | undefined;
    const capture = (async () => read(claim.source_id))();
    const tracked = { promise: capture, startedAt: Date.now() };
    captureInFlight = tracked;
    // The race below handles the capture's outcome; this chain only clears the in-flight marker.
    void capture
      .finally(() => {
        if (captureInFlight === tracked) captureInFlight = null;
      })
      .catch(() => {});
    try {
      id = await Promise.race([
        capture,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("SOURCE_CAPTURE_TIMEOUT")), timeoutMs);
        }),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === "SOURCE_CAPTURE_TIMEOUT")
        logger.warn({ event: "source_monitor.capture_timeout", sourceId: claim.source_id });
      /* Unconfirmed capture is held; a late artifact cannot complete this job. */
    } finally {
      if (timer) clearTimeout(timer);
    }
    // A late result can lose its lease. It still consumed this request's one read.
    await completeSourceCheck(claim, id);
    return true;
  }
  return false;
}

/** One manual attempt. The owner service chooses the registered lead after
 * authorisation. No queue drain, recurring schedule or other worker job. */
export async function checkRuleSourceNow(leadId: string, read?: ReadSnapshot) {
  assertCapability("content-tools");
  if (!leadId) throw new Error("A rule source id is required.");
  return checkOneSource(leadId, read, ON_DEMAND_SOURCE_CAPTURE_TIMEOUT_MS);
}
export async function reconcileSourceMonitoring() {
  assertCapability("content-tools");
  await scheduleSourceChecks();
  await checkOneSource();
  await queueExpiredSourceReviews();
  for (let n = 0; n < 8; n++) {
    const dependencies = await processSourceDependencyJob(),
      impact = await processSourceImpact();
    if (!dependencies && !impact) break;
  }
}
