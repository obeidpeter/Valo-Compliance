import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { allows } from "../../platform/profile-capabilities";
import { environment } from "../../platform/settings";
import { workerPaused } from "../../platform/worker-topology";
import {
  readRulePdf,
  referenceFor,
  SourceFailure,
  sourceBodyLimit,
  type SourceTransport,
} from "./source-fetch";
import { sourceTime, type SourceReader } from "./valo-source-state";
import { ruleReviewDue } from "./valo-source-corrections";

// A new rule, edition or source needs its own decision. These are not a list of URLs supplied by a caller.
export const signedRulePdfs = [
  ["SV-010", "cac-business-name-814"],
  ["S04", "ndpa-27-collection-information"],
  ["NASS-NTAA-2025", "ntaa-11-company-return"],
  ["NAFDAC-CAP-F33", "nafdac-f33-product-registration"],
] as const;
const ndpcDigest = "5bfb22cf7b344e92ecca9b80decf73db694a0d1000c4f42188f46e047d8df075";
const ndpcSize = 658_393;
const day = 86_400_000;
const retryWindow = 30 * 60_000;
export const comparisonInterval = day - retryWindow;

export function developmentChecksEnabled(env: Record<string, string | undefined> = environment()) {
  return (
    env.VALO_DEVELOPMENT_RULE_CHECKS === "signed-v1" &&
    allows("content-tools", env) &&
    workerPaused(env) &&
    env.VALO_WORKER_REPLICAS === "0"
  );
}

export type RuleWatch = {
  source_id: string;
  target_id: string;
  last_snapshot_id: string;
  last_raw_hash: string;
  checked_at: Date | string;
  next_check_at: Date | string;
  pending: boolean;
  retry_at: Date | string | null;
};

export function signedRuleLeads() {
  const expected = signedRulePdfs.map(
    ([source, rule]) => sql`(${source}::text, ${rule}::text, ${referenceFor(source).url}::text)`,
  );
  return sql`(values ${sql.join(expected, sql`,`)})`;
}

/** The existing watch has to name a full capture of the edition the owner signed. Never
 * renew another release which has since started to share that source, nor a stopped/held watch.
 * The owner's 30-day review date is independent of the rolling daily comparison. */
export function signedRuleWatchQuery(now: Date) {
  return sql`
    select w.source_id,r.id::text as target_id,w.last_snapshot_id::text,w.last_raw_hash,
           w.checked_at,w.next_check_at,j.id is not null as pending,j.lease_until as retry_at
    from ${signedRuleLeads()} as wanted(source_id,rule_id,url)
    join valo_source_watches w on w.source_id=wanted.source_id and w.url=wanted.url
    join valo_rule_releases r on r.rule_id=wanted.rule_id and r.version=1 and r.status='published'
    join valo_rule_owner_signoffs o on o.rule_id=r.rule_id and o.version=r.version and o.manifest_hash=r.manifest_hash
    join valo_source_snapshots s on s.id=w.last_snapshot_id and s.source_id=w.source_id and s.url=w.url
    left join lateral (
      select id,lease_until from valo_source_check_jobs
      where source_id=w.source_id and status in ('pending','running') order by created_at,id limit 1
    ) j on true
    where exists (select from valo_runtime_identity where singleton and environment='development'
                  and signin_instance is null and payment_mode is null and storage_fingerprint is null)
      and r.rule->>'provenance'='owner_signoff' and r.publication_bundle->>'kind'='owner_signoff'
      and o.signed_at<=${now} and o.source_checked_at>${new Date(+now - 30 * day)}
      and not ${ruleReviewDue(now)}
      and w.stopped_at is null and w.failure_code is null and w.checked_at<=${now}
      and s.status='retrieved_unreviewed' and s.failure_code is null and s.final_url=w.url
      and s.mime='application/pdf' and s.http_status=200 and s.fetched_at<=w.checked_at
      and s.raw_checksum=w.last_raw_hash and s.raw_checksum ~ '^[0-9a-f]{64}$'
      and s.text_checksum ~ '^[0-9a-f]{64}$' and s.raw_object_key<>'' and s.text_object_key<>''
      and (w.source_id<>'S04' or (w.last_raw_hash=${ndpcDigest} and s.bytes=${ndpcSize}))
      and exists (select from valo_source_release_bindings b where b.source_id=w.source_id
                  and b.target_kind='rule' and b.target_id=r.id and b.raw_hash=w.last_raw_hash)
      and not exists (
        select from valo_source_release_bindings b
        left join valo_rule_releases rr on b.target_kind='rule' and rr.id=b.target_id
        left join valo_content_versions cv on b.target_kind='content' and cv.id=b.target_id
        where b.source_id=w.source_id
          and (b.target_kind<>'rule' or b.target_id<>r.id or b.raw_hash<>w.last_raw_hash)
          and (
            (b.target_kind='rule' and (b.target_id=r.id or rr.status='published'))
            or (b.target_kind='content' and cv.status='published')
            or b.target_kind not in ('rule','content')
          )
      )
      and not exists (select from valo_source_impacts i where i.target_kind='rule' and i.target_id=r.id)
    order by w.checked_at,w.source_id`;
}

export async function signedRuleWatches(reader: SourceReader, now: Date) {
  const rows = await reader.execute<RuleWatch>(signedRuleWatchQuery(now));
  return rows.rows;
}

// Leave time for the monitor's five- and ten-minute retries. Do not bring forward
// an operator's later date or an outstanding job's retry.
export type RuleSchedule = {
  checked_at: RuleWatch["checked_at"] | null;
  next_check_at: RuleWatch["next_check_at"] | null;
  pending: boolean;
  retry_at: RuleWatch["retry_at"];
};
export function compareAt(watch: RuleSchedule) {
  const expires = sourceTime(watch.checked_at) + day;
  if (watch.pending) return Math.max(expires - retryWindow, watch.retry_at ? sourceTime(watch.retry_at) : 0);
  const scheduled = sourceTime(watch.next_check_at);
  return scheduled > expires ? scheduled : expires - retryWindow;
}

export function sameWatch(a: RuleWatch, b: RuleWatch) {
  return (
    a.source_id === b.source_id &&
    a.target_id === b.target_id &&
    a.last_snapshot_id === b.last_snapshot_id &&
    a.last_raw_hash === b.last_raw_hash &&
    sourceTime(a.checked_at) === sourceTime(b.checked_at)
  );
}

/** Compare the whole, freshly downloaded binary. A network or MIME error is not proof of
 * a change, and no stored PDF, local receipt or HTTP validator can substitute for a fresh body. */
export async function compareRulePdf(watch: RuleWatch, send?: SourceTransport) {
  const id = watch.source_id;
  if (!signedRulePdfs.some(([lead]) => lead === id) || (id === "S04" && watch.last_raw_hash !== ndpcDigest))
    throw new SourceFailure("SOURCE_NOT_ALLOWLISTED");
  try {
    const { response, backup, failure } = await readRulePdf(id, send);
    if (!response) return { failure, backup };
    const { status, bytes, mime } = response;
    if (status !== 200) return { failure: `SOURCE_HTTP_${status}`, backup, status };
    if (
      mime !== "application/pdf" ||
      bytes.length > sourceBodyLimit(id) ||
      !bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))
    )
      return { failure: "SOURCE_INVALID_PDF", backup, status };
    const digest = createHash("sha256").update(bytes).digest("hex");
    const matches = digest === watch.last_raw_hash && (id !== "S04" || bytes.length === ndpcSize);
    return {
      failure: matches ? null : backup ? "SOURCE_NCC_MISMATCH" : "SOURCE_CHANGED",
      backup,
      status,
      digest,
      size: bytes.length,
    };
  } catch (error) {
    return {
      failure: error instanceof SourceFailure ? error.code : "SOURCE_TRANSPORT_FAILED",
      backup: false,
    };
  }
}
