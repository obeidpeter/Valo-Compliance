/** The operator receives edition metadata only. Never print underlying source
 * evidence, object names, author identities, connection details or file bytes. */
export type Deadline = {
  slug: string;
  version: number;
  kind: string;
  candidate: string | null;
  due: Date | null;
  held: boolean;
  changed: boolean;
};
export function reviewWindow(row: Deadline, now = Date.now()) {
  if (row.held) return "held";
  if (row.changed) return "check-evidence";
  if (!row.due || !Number.isFinite(row.due.getTime())) return "missing-deadline";
  const days = (row.due.getTime() - now) / 86_400_000;
  return days <= 0
    ? "expired"
    : days <= 1
      ? "within-1-day"
      : days <= 7
        ? "within-7-days"
        : days <= 14
          ? "within-14-days"
          : "current";
}
export function maintenanceTarget(args: string[], release: string | undefined) {
  const [mode, id, sha] = args;
  if (
    args.length !== 3 ||
    !id ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id) ||
    !sha ||
    !/^[0-9a-f]{40}$/.test(sha) ||
    sha !== release ||
    (mode !== "report" && mode !== "apply-expired-exports")
  )
    throw Error("MAINTENANCE_TARGET_REQUIRED");
  return { id, apply: mode === "apply-expired-exports", sha };
}

/** Follow the database publication predicates. The signed check is the baseline,
 * the latest check supplies the expiry. Missing time limits must never look current. */
export const deadlinesSql = `
select m.slug,m.version,m.kind,c.candidate_id as candidate,
 public.valo_manual_edition_held(m.id) as held,
 case when m.kind='regulatory_article' then
  case when latest.checked_at is null or source.ends is null then null
  else least(latest.checked_at + interval '30 days',source.ends) end
 else public.valo_manual_review_due(m.id) end as due,
 case when m.kind='regulatory_article' then
   latest.checked_at is null or latest.checked_at>clock_timestamp() or
   cardinality(latest.holds)>0 or
   (latest.evidence_sha256=c.evidence_sha256 or latest.words_sha256=c.words_sha256) is not true
 else false end as changed
from valo_manual_library m
left join valo_manual_regulatory_checks c on c.id=m.regulatory_check_id
left join lateral (
 select * from valo_manual_regulatory_checks where candidate_id=c.candidate_id
 order by checked_at desc,id desc limit 1
) latest on true
left join lateral (
 select case when count(*)=count(case when (ref->>'validThrough') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then 1 end)
  then min((ref->>'validThrough')::timestamptz) end as ends
 from jsonb_array_elements(latest.sources) ref
) source on true
where m.state='published' order by due nulls first, m.slug limit 1001`;
