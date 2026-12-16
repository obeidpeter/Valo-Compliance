import { useId, useState } from "react";
import type { RuleSourceCheck } from "@workspace/api-client-react";
import { AlertTriangle, CheckCircle2, ChevronDown, Clock3, ExternalLink, RefreshCw } from "lucide-react";
import { formatCount, formatDateTime } from "@/lib/format";
import { safeExternalHref } from "@/lib/safe-href";

const statuses = {
  current: ["Current", ""],
  due: ["Due now", "The next comparison is due. The previous match is still within 24 hours."],
  checking: ["Checking", "Valo is reading the official file."],
  retrying: ["Retry pending", "The last attempt failed. Valo will try again while the preview is awake."],
  overdue: [
    "Overdue",
    "Valo hides this rule until the file matches again. If the check stays overdue, make sure the preview is awake and daily checks are on.",
  ],
  changed: [
    "Needs review",
    "The file changed. Compare it with the signed version before using the rule again.",
  ],
  unavailable: [
    "Needs review",
    "The check could not confirm the file. Check the official source before retrying.",
  ],
  review_due: [
    "Needs review",
    "Owner review is due. Read the source and review the rule before signing a new version.",
  ],
  held: ["Needs review", "Check the source and any holds on this signed version before using it."],
  stopped: ["Stopped", "Monitoring stopped for this source. Review its replacement before using the rule."],
  paused: ["Paused", "Automatic comparisons are off. Check the source before the last match expires."],
} as const satisfies Record<RuleSourceCheck["state"], readonly [string, string]>;

function sourceLink(address: string | null) {
  const safeUrl = safeExternalHref(address);
  if (!safeUrl) return null;
  return (
    <a
      className="inline-flex min-w-0 max-w-full items-center gap-1 text-primary underline underline-offset-4"
      href={safeUrl}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">{new URL(safeUrl).hostname}</span>
      <ExternalLink className="size-3.5 shrink-0" aria-hidden />
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function nextCheckLabel(check: RuleSourceCheck) {
  if (check.nextCheckAt) return formatDateTime(check.nextCheckAt);
  if (check.state === "checking") return "In progress";
  if (check.state === "due") return "Due now";
  if (check.state === "overdue") return "Awaiting confirmation";
  if (check.state === "current") return "Owner review first";
  return "Not scheduled";
}

function RuleCheck({ check }: { check: RuleSourceCheck }) {
  const detailsId = useId();
  const [expanded, setExpanded] = useState(false);
  const [label, advice] = statuses[check.state];
  const ready = check.state === "current";
  const attention = label === "Needs review" || check.state === "overdue" || check.state === "stopped";
  const Icon = ready ? CheckCircle2 : attention ? AlertTriangle : Clock3;
  const registered = sourceLink(check.registeredUrl);
  const source = check.via === "unknown" ? null : sourceLink(check.verifiedUrl);
  const backup = check.via === "ncc";
  const earlierMatch =
    !!check.verifiedAt &&
    (check.state === "changed" || check.state === "unavailable" || check.state === "retrying");
  return (
    <li className="min-w-0 rounded-xl border border-border bg-background p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">
          {check.sourceId} · Version {check.version}
        </span>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${ready ? "bg-primary/10 text-primary" : attention ? "bg-amber-100 text-amber-950" : "bg-muted text-foreground"}`}
        >
          <Icon className="size-3.5 shrink-0" aria-hidden />
          {label}
        </span>
      </div>
      <h4 className="mt-2 text-base font-semibold leading-snug md:min-h-11">{check.title}</h4>
      {advice && <p className="mt-2 leading-relaxed">{advice}</p>}
      <button
        type="button"
        className="mt-1 flex min-h-10 items-center gap-2 text-left font-medium text-primary md:hidden"
        aria-expanded={expanded}
        aria-controls={detailsId}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? "Hide details" : check.via === "ncc" ? "Times and NCC backup" : "Times and source"}
        <span className="sr-only"> for {check.sourceId}</span>
        <ChevronDown className={`size-4 shrink-0 ${expanded ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id={detailsId} className={expanded ? "" : "hidden md:block"}>
        <dl className="mt-3 grid gap-2 border-t pt-3">
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">{earlierMatch ? "Earlier match" : "Last match"}</dt>
            <dd>{check.verifiedAt ? formatDateTime(check.verifiedAt) : "No confirmed match"}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">
              {check.state === "retrying" ? "Retry due" : "Next check"}
            </dt>
            <dd>{nextCheckLabel(check)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">Owner review by</dt>
            <dd>{formatDateTime(check.reviewBy)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">
              {source || backup ? "Source used" : "Registered source"}
            </dt>
            <dd className="min-w-0">
              {source ?? (backup ? "NCC copy (link unavailable)" : (registered ?? "Link unavailable"))}
            </dd>
          </div>
        </dl>
        {backup && (
          <p className="mt-2 rounded-lg bg-muted p-3 leading-relaxed">
            {earlierMatch && <strong>This match was from an earlier check. </strong>}
            {registered ?? "The registered source"} refused access (403). The Nigerian Communications
            Commission copy matched the signed PDF byte for byte.
          </p>
        )}
        {check.via === "retained" && (
          <p className="mt-2 text-muted-foreground">
            A saved copy from the registered source. The time shown is its original retrieval time.
          </p>
        )}
      </div>
    </li>
  );
}

/** Read-only. Refreshing this panel reads Staff data and never requests another government download. */
export function DailyRuleChecks({
  checks,
  refresh,
  refreshing,
  updatedAt,
}: {
  checks: RuleSourceCheck[];
  refresh?: () => void;
  refreshing?: boolean;
  updatedAt: number;
}) {
  if (!checks.length) return null;
  const current = checks.filter((check) => check.state === "current").length;
  return (
    <section className="mt-6 min-w-0" aria-label="Daily source checks" data-testid="daily-rule-checks">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-display text-xl">Daily source checks</h3>
        {refresh && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={refreshing} onClick={refresh}>
            <RefreshCw aria-hidden className="size-4" />
            {refreshing ? "Refreshing…" : "Refresh status"}
          </button>
        )}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Valo checks for changes while the development preview is awake. A match leaves the owner review
        deadline unchanged.
      </p>
      <p className="mt-2 text-sm text-muted-foreground" aria-live="polite" aria-atomic="true">
        <strong className="font-semibold text-foreground">
          {formatCount(current)} of {formatCount(checks.length)} current
        </strong>
        {updatedAt > 0 && <> · Updated {formatDateTime(new Date(updatedAt))}</>} · Lagos time
      </p>
      <ul className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
        {checks.map((check) => (
          <RuleCheck key={check.ruleId} check={check} />
        ))}
      </ul>
    </section>
  );
}
