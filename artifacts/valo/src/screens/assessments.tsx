import { useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import {
  ArrowRight,
  Check,
  ClipboardCheck,
  Copy,
  GitCompare,
  ListPlus,
  Pencil,
  Printer,
  Search,
  X,
} from "lucide-react";
import {
  useListAssessments,
  useGetAssessment,
  useGetWorkspace,
  useCompareAssessments,
  useListTasks,
  getListAssessmentsQueryKey,
  getGetAssessmentQueryKey,
  getGetWorkspaceQueryKey,
  getCompareAssessmentsQueryKey,
  getListTasksQueryKey,
  type PublicItem,
  type SavedAssessment,
} from "@workspace/api-client-react";
import type { GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { WorkspaceNav } from "@/components/workspace-nav";
import { AssessmentResultView } from "@/components/assessment-result";
import { BatchTasksPanel, TaskFromItem } from "@/components/assessment-task-panels";
import { EmptyState, ErrorState, Notice, Skel } from "@/components/states";
import { RecheckOffer } from "@/components/recheck-offer";
import { useStartGuided } from "@/hooks/use-start-guided";
import {
  filterSavedAssessments,
  trackedRuleIdsForAssessment,
  untrackedActionableItems,
  type AssessmentListFilter,
} from "@/lib/assessment-tasks";
import { describeError } from "@/lib/describe-error";
import { formatCount, formatDateTime, formatDay } from "@/lib/format";
import { describeAssessmentChange } from "@/lib/assessment-changes";
import { reviewFacts, displayFact, factLabel, isMarker } from "@/lib/checker";
import { live } from "@/lib/query-options";
import { formatRequirementsBrief } from "@/lib/requirements-brief";
import { RESULT_LABELS, RESULT_TONES, factAtPath, canCreateSourceTask } from "@/lib/rich-checker";
import { savedRuleChangeWords, shortRulesVersion } from "@/lib/result-words";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { cn } from "@/lib/utils";
import { useCopiedFlag } from "@/hooks/use-copied-flag";
import { useToast } from "@/hooks/use-toast";

function counts(a: SavedAssessment) {
  return RESULT_LABELS.map((label) => ({
    label,
    count: a.result.items.filter((item) => item.label === label).length,
  })).filter((item) => item.count > 0);
}

function savedResultContext(facts: SavedAssessment["facts"]): string {
  const parts: string[] = [];
  if (facts.legalForm && !isMarker(facts.legalForm)) parts.push(displayFact("legalForm", facts.legalForm));
  if (facts.state && !isMarker(facts.state)) parts.push(displayFact("state", facts.state));
  return parts.join(" · ");
}

export function AssessmentsList() {
  const list = useListAssessments({ query: { queryKey: getListAssessmentsQueryKey(), ...live } });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<AssessmentListFilter>("all");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const sorted = useMemo(
    () => [...(list.data ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [list.data],
  );
  const shown = useMemo(() => filterSavedAssessments(sorted, query, filter), [sorted, query, filter]);
  const showFilterBar = sorted.length > 1 || Boolean(query.trim()) || filter !== "all";
  const hasFilter = Boolean(query.trim()) || filter !== "all";
  useSlashFocus(searchInputRef, { enabled: showFilterBar });
  const FILTERS: { id: AssessmentListFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "likely_relevant", label: "Has likely relevant" },
    { id: "from_profile", label: "From profile" },
  ];

  return (
    <div className="mx-auto max-w-5xl px-5 py-12 lg:px-8">
      <WorkspaceNav />
      <div className="reveal flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Requirements</p>
          <h1 className="font-display mt-2 text-4xl">Saved results</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {sorted.length >= 2 && (
            <Link
              href={`/workspace/assessments/${sorted[0]!.id}?compare=${sorted[1]!.id}`}
              className="btn btn-ghost"
              data-testid="link-compare-latest"
            >
              <GitCompare className="h-4 w-4" aria-hidden="true" />
              Compare latest two
            </Link>
          )}
          <Link href="/workspace/checker" className="btn btn-primary" data-testid="link-new-assessment">
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            New check
          </Link>
        </div>
      </div>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Each saved result keeps the answers and the version of the rules it used, so you can see later what
        changed.
      </p>
      {showFilterBar && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <input
              ref={searchInputRef}
              type="search"
              className="field !pl-10"
              aria-label="Filter saved results by state, legal form, or rule"
              aria-keyshortcuts="/"
              placeholder="Filter by state, business type, or rule (press /)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              data-testid="input-assessment-search"
            />
          </div>
          <div
            role="group"
            aria-label="Filter saved results"
            className="inline-flex rounded-full border border-border bg-card p-1"
          >
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn(
                  "rounded-full px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  filter === f.id
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground",
                )}
                data-testid={"filter-assessments-" + f.id}
              >
                {f.label}
              </button>
            ))}
          </div>
          {hasFilter && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
              data-testid="button-clear-assessment-search"
            >
              <X className="h-4 w-4" aria-hidden="true" /> Clear
            </button>
          )}
        </div>
      )}
      <div className="mt-8">
        {list.isLoading ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skel key={i} className="h-24" />
            ))}
          </div>
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : sorted.length === 0 ? (
          <EmptyState
            mark={<ClipboardCheck className="h-5 w-5 text-muted-foreground" />}
            title="No saved results yet"
            action={
              <Link href="/workspace/checker" className="btn btn-primary">
                Check my requirements
              </Link>
            }
          >
            Check your requirements, then choose to save the result. It is kept here.
          </EmptyState>
        ) : shown.length === 0 ? (
          <div className="surface p-6 text-sm text-muted-foreground" role="status">
            <p>
              {query.trim()
                ? `No saved results match "${query.trim()}".`
                : "No saved results match this filter."}
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-sm mt-3"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Show all saved results
            </button>
          </div>
        ) : (
          <ol className="relative grid gap-3 border-l border-border pl-5 sm:pl-6">
            {shown.map((a) => {
              const c = counts(a);
              const context = savedResultContext(a.facts);
              return (
                <li key={a.id} className="relative">
                  <span
                    aria-hidden
                    className="absolute -left-[1.6rem] top-6 h-2.5 w-2.5 rounded-full border-2 border-background bg-primary sm:-left-[1.85rem]"
                  />
                  <Link
                    href={"/workspace/assessments/" + a.id}
                    className="surface group flex flex-wrap items-center gap-4 p-5 transition-shadow hover:shadow-[var(--shadow-md)]"
                    data-testid={"link-assessment-" + a.id}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {formatDateTime(a.createdAt)}
                        {context ? (
                          <span className="ml-2 font-normal text-muted-foreground">· {context}</span>
                        ) : null}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                        <span>Rules as at {formatDay(a.result.asOfDate)}</span>
                        <span className="min-w-0 break-all" title={a.result.rulesetVersion}>
                          Rules version {shortRulesVersion(a.result.rulesetVersion)}
                        </span>
                        <span>
                          {a.profileRevision
                            ? "From your profile, version " + a.profileRevision
                            : "From the answers you gave"}
                        </span>
                      </span>
                    </span>
                    {a.result.items.length === 0 ? (
                      <span className="pill pill-ink">No rules covered these answers</span>
                    ) : (
                      <span className="flex flex-wrap gap-1.5">
                        {c.map(({ label, count }) => (
                          <span key={label} className={"pill " + RESULT_TONES[label]}>
                            {count} {label.toLowerCase()}
                          </span>
                        ))}
                      </span>
                    )}
                    <ArrowRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                  </Link>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

export function AssessmentDetail({ id }: { id: string }) {
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const search = useSearch();
  const a = useGetAssessment(id, {
    query: { enabled: !!id, queryKey: getGetAssessmentQueryKey(id), ...live },
  });
  const ws = useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey() } });
  const list = useListAssessments({ query: { queryKey: getListAssessmentsQueryKey(), ...live } });
  const workspaceTasks = useListTasks({ query: { queryKey: getListTasksQueryKey(), ...live } });
  const [startingDocId, setStartingDocId] = useState<string | null>(null);
  const guided = useStartGuided((doc) => {
    setStartingDocId(null);
    setLocation("/workspace/documents/" + doc.id);
  });
  const ownedFormIds = useMemo(
    () => new Set((guided.formTemplates.data?.templates ?? []).map((t) => t.templateId)),
    [guided.formTemplates.data?.templates],
  );
  const canStartDocument = (doc: PublicItem): boolean => {
    const num = doc.templateNumber;
    if (!num || !(num in GUIDED_SPECS_V1)) return false;
    return doc.access === "free" || ownedFormIds.has(num);
  };
  const onStartDocument = (doc: PublicItem) => {
    const num = doc.templateNumber;
    if (!num || !(num in GUIDED_SPECS_V1) || guided.pending) return;
    setStartingDocId(doc.id);
    guided.start(num as GuidedTemplateId);
  };
  const [prevId, setPrevId] = useState(() => new URLSearchParams(search).get("compare") ?? "");
  const [taskFor, setTaskFor] = useState<string | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [copiedBrief, markCopiedBrief] = useCopiedFlag();
  const others = useMemo(
    () => (list.data ?? []).filter((x) => x.id !== id).sort((x, y) => y.createdAt.localeCompare(x.createdAt)),
    [list.data, id],
  );
  const trackedRules = useMemo(
    () => trackedRuleIdsForAssessment(workspaceTasks.data ?? [], id),
    [workspaceTasks.data, id],
  );

  if (a.isLoading)
    return (
      <div className="mx-auto max-w-5xl px-5 py-12 lg:px-8">
        <WorkspaceNav />
        <Skel className="h-10 w-60" />
        <Skel className="mt-6 h-96" />
      </div>
    );
  if (a.isError || !a.data)
    return (
      <div className="mx-auto max-w-5xl px-5 py-12">
        <WorkspaceNav />
        <ErrorState error={a.error} onRetry={() => a.refetch()} />
      </div>
    );
  const s = a.data;
  const facts = s.facts as unknown as Record<string, unknown>;
  const untrackedItems = untrackedActionableItems(s.result.items, trackedRules);
  // PRO-003: the offer of a new check is shown on the result it follows, the workspace's latest.
  const recheck = ws.data?.recheck?.assessmentId === s.id ? ws.data.recheck : undefined;
  // docs/architecture/rule-changes.md, slice 3: the rule versions this result lists that have changed
  // since it was saved. The result is shown as it was saved.
  const changes = new Map((s.ruleChanges ?? []).map((change) => [change.ruleId, change]));

  return (
    <div className="mx-auto max-w-5xl px-5 py-12 lg:px-8">
      <WorkspaceNav />
      <Breadcrumbs
        items={[
          { label: "Home", href: "/workspace" },
          { label: "All saved results", href: "/workspace/assessments" },
          { label: formatDay(s.createdAt) },
        ]}
      />
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl">Result saved {formatDateTime(s.createdAt)}</h1>
          <p className="mt-2 text-sm text-muted-foreground" data-testid="text-result-origin">
            {s.profileRevision
              ? "Worked out from your business profile, version " + s.profileRevision + "."
              : "Worked out from the answers you gave when you checked."}
          </p>
        </div>
        <div className="no-print flex flex-wrap gap-2">
          <Link
            href={"/workspace/checker?fromAssessment=" + encodeURIComponent(s.id)}
            className="btn btn-ghost btn-sm"
            data-testid="link-recheck-from-saved"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit answers &amp; check again
          </Link>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              const brief = formatRequirementsBrief({
                result: s.result,
                facts,
                savedAt: s.createdAt,
                profileRevision: s.profileRevision,
              });
              try {
                await navigator.clipboard.writeText(brief);
                markCopiedBrief();
              } catch {
                toast({
                  variant: "destructive",
                  title: "Could not copy summary",
                  description: "Clipboard access is unavailable here. Use Print / PDF instead.",
                });
              }
            }}
            data-testid="button-copy-result-brief"
          >
            {copiedBrief ? (
              <Check className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Copy className="h-4 w-4" aria-hidden="true" />
            )}
            {copiedBrief ? "Copied summary" : "Copy summary"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.print()}
            data-testid="button-print-result"
          >
            <Printer className="h-4 w-4" aria-hidden="true" />
            Print / PDF
          </button>
          {untrackedItems.length >= 2 && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              aria-expanded={batchOpen}
              onClick={() => setBatchOpen((open) => !open)}
              data-testid="button-toggle-batch-tasks"
            >
              <ListPlus className="h-4 w-4" aria-hidden="true" />
              {batchOpen ? "Close batch task picker" : `Turn ${untrackedItems.length} results into tasks`}
            </button>
          )}
        </div>
      </div>

      <RecheckOffer recheck={recheck} className="mt-6" />

      {prevId && (
        <div className="surface no-print mt-6 flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-primary p-4 text-sm">
          <p className="font-medium">Comparing this result with an earlier check below.</p>
          <a href="#compare-results" className="btn btn-secondary btn-sm">
            <GitCompare className="h-4 w-4" aria-hidden="true" />
            Jump to what changed
          </a>
        </div>
      )}

      {changes.size > 0 && (
        <div className="no-print mt-6" data-testid="notice-result-rules-changed">
          <Notice
            title={
              changes.size === 1
                ? "A rule in this result has changed since it was saved"
                : `${formatCount(changes.size)} rules in this result have changed since it was saved`
            }
          >
            <p>This result is kept as it was saved. Each changed rule says what changed below it.</p>
            <Link
              href={"/workspace/checker?fromAssessment=" + encodeURIComponent(s.id)}
              className="btn btn-ink btn-sm mt-3"
              data-testid="link-recheck-changed-rules"
            >
              Check again
            </Link>
          </Notice>
        </div>
      )}

      {batchOpen && untrackedItems.length > 0 && (
        <BatchTasksPanel assessmentId={s.id} items={untrackedItems} onClose={() => setBatchOpen(false)} />
      )}

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_18rem]">
        <div className="min-w-0">
          {guided.error && (
            <p
              role="alert"
              className="mb-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
              data-testid="status-start-document-error"
            >
              {describeError(guided.error).message}
            </p>
          )}
          <AssessmentResultView
            result={s.result}
            canStartDocument={canStartDocument}
            onStartDocument={onStartDocument}
            startingDocumentId={guided.pending ? startingDocId : null}
            // oxlint-disable-next-line react/no-unstable-nested-components -- a render function the list calls, not a component
            itemAction={(it) => {
              const tracked = trackedRules.has(it.ruleId);
              const change = changes.get(it.ruleId);
              const changed = change && change.version === it.ruleVersion && (
                <p
                  className="text-sm text-[hsl(var(--ochre-foreground))]"
                  data-testid={"changed-" + it.ruleId}
                >
                  {savedRuleChangeWords(change)}
                </p>
              );
              if (!canCreateSourceTask(it)) {
                const allowPersonal = it.label !== "Not indicated by these answers";
                if (!changed && !allowPersonal) return null;
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    {changed}
                    {allowPersonal && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-expanded={taskFor === it.ruleId}
                        onClick={() => setTaskFor(taskFor === it.ruleId ? null : it.ruleId)}
                        data-testid={"button-personal-task-" + it.ruleId}
                      >
                        <ListPlus className="h-4 w-4" aria-hidden="true" />
                        Add personal reminder
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <div className="flex flex-wrap items-center gap-2">
                  {changed}
                  {tracked && (
                    <Link
                      href="/workspace/tasks"
                      className="pill pill-forest hover:underline"
                      data-testid={"badge-tracked-" + it.ruleId}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" /> In your tasks
                    </Link>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-expanded={taskFor === it.ruleId}
                    onClick={() => setTaskFor(taskFor === it.ruleId ? null : it.ruleId)}
                    data-testid={"button-task-" + it.ruleId}
                  >
                    <ListPlus className="h-4 w-4" aria-hidden="true" />
                    {tracked ? "Add another" : "Add task"}
                  </button>
                </div>
              );
            }}
            // oxlint-disable-next-line react/no-unstable-nested-components -- a render function the list calls, not a component
            itemPanel={(it) =>
              taskFor === it.ruleId && it.label !== "Not indicated by these answers" ? (
                <TaskFromItem
                  key={it.ruleId}
                  assessmentId={s.id}
                  item={it}
                  personalOnly={!canCreateSourceTask(it)}
                  onDone={() => setTaskFor(null)}
                />
              ) : null
            }
          />
        </div>
        <aside className="grid h-fit gap-4">
          <details className="surface p-5" open>
            <summary className="eyebrow cursor-pointer">Answers used</summary>
            <dl className="mt-3 grid gap-2 text-sm">
              {reviewFacts(facts).map(([k, value]) => (
                <div key={k} className="border-t border-border pt-2">
                  <dt className="text-xs text-muted-foreground">{factLabel(k)}</dt>
                  <dd className="break-words">{displayFact(k, value)}</dd>
                </div>
              ))}
            </dl>
            <Link
              href={"/workspace/profile?fromAssessment=" + encodeURIComponent(s.id)}
              className="btn btn-ghost btn-sm mt-4 w-full"
              data-testid="link-copy-to-profile"
            >
              Copy answers to business profile
            </Link>
          </details>
        </aside>
      </div>

      <section id="compare-results" className="surface mt-10 scroll-mt-24 p-5 sm:p-7" aria-labelledby="cmp-h">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Compare</p>
            <h2 id="cmp-h" className="font-display mt-1 text-2xl">
              What changed since an earlier check
            </h2>
          </div>
          <div className="w-full sm:w-72">
            <label className="label" htmlFor="prev">
              Earlier result
            </label>
            <select
              id="prev"
              className="field"
              value={prevId}
              onChange={(e) => setPrevId(e.target.value)}
              disabled={list.isLoading || others.length === 0}
              data-testid="select-compare"
            >
              <option value="">
                {list.isLoading ? "Loading…" : others.length ? "Choose one" : "No other saved results"}
              </option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {formatDateTime(o.createdAt)}
                </option>
              ))}
            </select>
          </div>
        </div>
        {list.isError && (
          <div className="mt-4">
            <ErrorState error={list.error} onRetry={() => list.refetch()} />
          </div>
        )}
        {prevId && (
          <Comparison id={id} prevId={prevId} current={s} previous={others.find((o) => o.id === prevId)} />
        )}
      </section>
    </div>
  );
}

function Comparison({
  id,
  prevId,
  current,
  previous,
}: {
  id: string;
  prevId: string;
  current: SavedAssessment;
  previous?: SavedAssessment | undefined;
}) {
  const c = useCompareAssessments(id, prevId, {
    query: { enabled: !!id && !!prevId, queryKey: getCompareAssessmentsQueryKey(id, prevId), ...live },
  });
  const title = (rid: string) =>
    current.result.items.find((i) => i.ruleId === rid)?.title ??
    previous?.result.items.find((i) => i.ruleId === rid)?.title ??
    rid;
  if (c.isLoading)
    return (
      <div className="mt-5 grid gap-2">
        <Skel className="h-16" />
        <Skel className="h-16" />
      </div>
    );
  if (c.isError || !c.data)
    return (
      <div className="mt-5">
        <ErrorState error={c.error} onRetry={() => c.refetch()} />
      </div>
    );
  const d = c.data;
  const none =
    !d.changedFacts.length && !d.addedRuleIds.length && !d.removedRuleIds.length && !d.changedRuleIds.length;
  if (none)
    return (
      <p className="mt-5 rounded-xl bg-secondary px-4 py-3 text-sm" data-testid="status-no-changes">
        Nothing differs between these two results: not your answers, and not the rules that matched.
      </p>
    );
  const pf = previous?.facts as unknown as Record<string, unknown> | undefined;
  const cf = current.facts as unknown as Record<string, unknown>;
  return (
    <div className="mt-6 grid gap-6 md:grid-cols-2" data-testid="comparison">
      <div>
        <p className="text-sm font-medium">
          <GitCompare className="mr-1.5 inline h-4 w-4" />
          Changed answers ({d.changedFacts.length})
        </p>
        <ul className="mt-2 grid gap-2 text-sm">
          {d.changedFacts.length === 0 ? (
            <li className="text-muted-foreground">None</li>
          ) : (
            d.changedFacts.map((k) => (
              <li key={k} className="rounded-xl border border-border p-3">
                <span className="block text-xs text-muted-foreground">{factLabel(k)}</span>
                {pf ? (
                  <>
                    <span className="text-muted-foreground line-through">
                      {displayFact(k, factAtPath(pf, k))}
                    </span>{" "}
                    <ArrowRight className="mx-1 inline h-3 w-3" /> {displayFact(k, factAtPath(cf, k))}
                  </>
                ) : (
                  displayFact(k, factAtPath(cf, k))
                )}
              </li>
            ))
          )}
        </ul>
      </div>
      <div className="grid gap-4 text-sm">
        <RuleList label="Newly matched" tone="pill-forest" ids={d.addedRuleIds} title={title} />
        <RuleList label="No longer matched" tone="pill-ink" ids={d.removedRuleIds} title={title} />
        <RuleList label="Result changed" tone="pill-ochre" ids={d.changedRuleIds} title={title} />
      </div>
      {d.explanations.length > 0 && (
        <section className="md:col-span-2" data-testid="comparison-explanations">
          <p className="text-sm font-medium">Why results changed</p>
          <ul className="mt-2 grid gap-2 text-sm">
            {d.explanations.map((change) => (
              <li key={change.ruleId} className="rounded-xl border border-border p-3">
                <span className="font-medium">{change.title}</span>
                {describeAssessmentChange(change, factLabel).map((line) => (
                  <span key={line} className="mt-1 block text-muted-foreground">
                    {line}
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function RuleList({
  label,
  tone,
  ids,
  title,
}: {
  label: string;
  tone: string;
  ids: string[];
  title: (id: string) => string;
}) {
  return (
    <div>
      <span className={"pill " + tone}>
        {label} · {ids.length}
      </span>
      {ids.length > 0 && (
        <ul className="mt-2 grid gap-1">
          {ids.map((r) => (
            <li key={r} className="flex justify-between gap-3 border-t border-border pt-1.5">
              <span>{title(r)}</span>
              <span className="font-mono text-xs text-muted-foreground">{r}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
