import type { RuleSourceCheck } from "@workspace/api-zod";
import { sql } from "drizzle-orm";
import { allows } from "../../platform/profile-capabilities";
import {
  compareAt,
  developmentChecksEnabled,
  signedRuleLeads,
  signedRuleWatchQuery,
  type RuleSchedule,
} from "./development-rule-pdfs";
import { ndpcComparisonUrl, referenceFor } from "./source-fetch";
import { sourceTime, type SourceReader } from "./valo-source-state";

type Instant = string | Date;
export type RuleCheckRow = RuleSchedule & {
  source_id: string;
  rule_id: string;
  title: string;
  review_by: Instant;
  eligible: boolean;
  stopped: boolean;
  failure_code: string | null;
  changed: boolean;
  running: boolean;
  attempts?: number;
  verified_at: Instant | null;
  retained: boolean;
  ncc: boolean;
};

export function describeRuleCheck(row: RuleCheckRow, now: Date, enabled: boolean): RuleSourceCheck {
  const registeredUrl = referenceFor(row.source_id).url;
  const review = sourceTime(row.review_by);
  const verified = sourceTime(row.verified_at);
  const confirmed = Number.isFinite(verified) && verified <= +now;
  const via = !confirmed
    ? "unknown"
    : row.source_id === "S04" && row.ncc
      ? "ncc"
      : row.retained
        ? "retained"
        : "registered";
  const due = compareAt(row);
  const expired = !confirmed || verified + 86_400_000 <= +now;
  function status(): RuleSourceCheck["state"] {
    if (row.stopped) return "stopped";
    if (row.changed || row.failure_code === "SOURCE_CHANGED") return "changed";
    if (row.failure_code) return "unavailable";
    if (review <= +now) return "review_due";
    if (!row.eligible || !confirmed || !Number.isFinite(due)) return "held";
    if (enabled && row.running) return "checking";
    if (expired) return "overdue";
    if (!enabled) return "paused";
    if (row.pending && (row.attempts ?? 1) > 0 && due > +now) return "retrying";
    return due <= +now ? "due" : "current";
  }
  const state = status();
  const scheduled =
    enabled &&
    row.eligible &&
    !row.running &&
    due > +now &&
    due < review &&
    (state === "current" || state === "due" || state === "overdue" || state === "retrying");
  return {
    ruleId: row.rule_id,
    title: row.title,
    version: 1,
    sourceId: row.source_id,
    registeredUrl,
    via,
    verifiedUrl: !confirmed ? null : via === "ncc" ? ndpcComparisonUrl : registeredUrl,
    verifiedAt: confirmed ? new Date(verified).toISOString() : null,
    nextCheckAt: scheduled ? new Date(due).toISOString() : null,
    reviewBy: new Date(review).toISOString(),
    state,
  };
}

/** A read in the existing Content or designated owner transaction. The same eligibility query
 * drives the API pass. Keep an ineligible signed rule visible so staff can see what went wrong.
 * A backup match must identify this exact release, capture and successful watch time. A later
 * failed attempt cannot replace it. Never turn arbitrary metadata or redirect targets into links. */
export async function signedRuleChecks(reader: SourceReader, now = new Date()) {
  if (!allows("content-tools")) return [];
  const rows = await reader.execute<RuleCheckRow>(sql`
    with eligible as (${signedRuleWatchQuery(now)})
    select wanted.source_id,r.rule_id,r.rule->>'title' as title,
      least((r.rule->>'reviewBy')::timestamptz, o.source_checked_at + interval '720 hours') as review_by,
      e.target_id is not null as eligible, w.stopped_at is not null as stopped, w.failure_code,
      w.last_raw_hash is not null and not exists (
        select from valo_source_release_bindings b where b.target_kind='rule' and b.target_id=r.id
          and b.source_id=wanted.source_id and b.raw_hash=w.last_raw_hash
      ) as changed,
      w.checked_at, w.next_check_at,coalesce(e.pending,false) as pending,e.retry_at,
      coalesce(active_job.status='running' and active_job.lease_until>${now},false) as running,
      coalesce(active_job.attempts,0)::int as attempts,
      v.verified_at, coalesce(s.metadata->>'retrieval'='retained_official_pdf' and s.fetched_at=v.verified_at,false) as retained,
      coalesce(backup.fetched_at=v.verified_at,false) as ncc
    from ${signedRuleLeads()} as wanted(source_id,rule_id,url)
    join valo_rule_releases r on r.rule_id=wanted.rule_id and r.version=1 and r.status='published'
    join valo_rule_owner_signoffs o on o.rule_id=r.rule_id and o.version=r.version and o.manifest_hash=r.manifest_hash
    left join valo_source_watches w on w.source_id=wanted.source_id and w.url=wanted.url
    left join eligible e on e.target_id=r.id::text and e.source_id=w.source_id
    left join valo_source_snapshots s on s.id=w.last_snapshot_id and s.source_id=w.source_id
      and s.url=wanted.url and s.final_url=wanted.url and s.raw_checksum=w.last_raw_hash
      and s.status='retrieved_unreviewed' and s.failure_code is null and s.fetched_at<=w.checked_at
      and exists (select from valo_source_release_bindings b where b.target_kind='rule'
                  and b.target_id=r.id and b.source_id=w.source_id and b.raw_hash=s.raw_checksum)
    left join lateral (select status,attempts,lease_until from valo_source_check_jobs
      where source_id=w.source_id and status in ('pending','running')
      order by created_at,id limit 1) active_job on true
    left join lateral (select c.fetched_at from valo_source_snapshots c
      where wanted.source_id='S04' and c.source_id=wanted.source_id and c.url=wanted.url
        and c.status='confirmed_rule_copy' and c.final_url=${ndpcComparisonUrl} and c.fetched_at<=w.checked_at
        and c.raw_checksum=s.raw_checksum and c.bytes=s.bytes and c.http_status=200 and c.failure_code is null
        and c.metadata->>'retrieval'='development_rule_comparison' and c.metadata->>'directStatus'='403'
        and c.metadata->>'ruleRelease'=r.id::text and c.metadata->>'comparedWith'=s.id::text
      order by c.fetched_at desc limit 1) backup on true
    -- Never report a failed watch's checked_at timestamp as a confirmed match: on any failure,
    -- fall back strictly to the latest proven snapshot or matching backup receipt.
    cross join lateral (select case when s.id is null or w.checked_at>${now} then null
      when w.failure_code is not null then greatest(s.fetched_at,backup.fetched_at)
      else w.checked_at end as verified_at) v
    where r.rule->>'provenance'='owner_signoff' and r.publication_bundle->>'kind'='owner_signoff'
      and exists (select from valo_runtime_identity where singleton and environment='development'
        and signin_instance is null and payment_mode is null and storage_fingerprint is null)
    order by r.rule_id`);
  const enabled = developmentChecksEnabled();
  return rows.rows.map((row) => describeRuleCheck(row, now, enabled));
}
