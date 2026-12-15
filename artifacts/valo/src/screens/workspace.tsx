import { useMemo, useState } from "react";
import { Link } from "wouter";
import { useUser } from "@clerk/react";
import { ArrowRight, Download, FilePlus2, ListTodo, UserRound } from "lucide-react";
import {
  useGetWorkspace,
  useListAssessments,
  useListDocuments,
  useListTasksPage,
  useListWorkspaceExports,
  getGetWorkspaceQueryKey,
  getListAssessmentsQueryKey,
  getListDocumentsQueryKey,
  getListTasksPageQueryKey,
  getListWorkspaceExportsQueryKey,
} from "@workspace/api-client-react";
import { SalesOverview } from "@/components/sales-overview";
import { WorkspaceNav } from "@/components/workspace-nav";
import { ErrorState, Skel } from "@/components/states";
import { CorrectionNotices } from "@/components/correction-notices";
import { EditionNotices } from "@/components/edition-notices";
import { RuleNotices } from "@/components/rule-notices";
import { DocumentList } from "@/components/document-list";
import { TaskCalendar } from "@/components/task-calendar";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { exportFileName } from "@/lib/share-file";
import { FILE_FORMAT_NAMES } from "@/lib/file-formats";
import { formatCount, formatDay } from "@/lib/format";
import { formatProfileSummary } from "@/lib/profile-prefill";
import { RESULT_LABELS, RESULT_TONES } from "@/lib/rich-checker";
import { recheckHref, recheckWords } from "@/lib/recheck";
import { buildWorkspaceAttention } from "@/lib/workspace-attention";
import { cn } from "@/lib/utils";

/**
 * The workspace's home. The greeting comes first, with the one button that starts a document. Then
 * anything that needs a look, a quick orientation map for first-time workspaces, the documents last
 * worked on, open tasks, the latest requirements check status, and the business profile.
 */
export default function WorkspaceHome() {
  const { user } = useUser();
  const ws = useGetWorkspace({ query: { enabled: true, queryKey: getGetWorkspaceQueryKey() } });
  // Every section's read starts with the workspace's, not after it; a section still shows only once
  // the workspace has loaded. The documents list reads the same query when it appears.
  const documentsQuery = useListDocuments({ query: { enabled: true, queryKey: getListDocumentsQueryKey() } });
  const assessments = useListAssessments({
    query: { enabled: true, queryKey: getListAssessmentsQueryKey() },
  });
  const openTasks = useListTasksPage(
    { page: 1, filter: "open", sort: "due_soonest" },
    {
      query: {
        enabled: true,
        queryKey: getListTasksPageQueryKey({ page: 1, filter: "open", sort: "due_soonest" }),
      },
    },
  );
  const exportsList = useListWorkspaceExports({
    query: { enabled: true, queryKey: getListWorkspaceExportsQueryKey() },
  });

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const name = user?.firstName;
  const profile = ws.data?.profile ?? null;
  const documents = ws.data?.documentCount ?? 0;
  const latestResult = useMemo(() => {
    const items = assessments.data ?? [];
    if (!items.length) return null;
    return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  }, [assessments.data]);
  const latestCounts = useMemo(() => {
    if (!latestResult) return [];
    return RESULT_LABELS.map((label) => ({
      label,
      count: latestResult.result.items.filter((item) => item.label === label).length,
    })).filter((entry) => entry.count > 0);
  }, [latestResult]);
  // PRO-003: the server offers a new check when the profile has changed an answer the check reads
  // since the latest saved result.
  const recheck = ws.data?.recheck;
  const profileSummary = useMemo(() => (profile ? formatProfileSummary(profile) : null), [profile]);
  const showStarterMap = ws.isSuccess && documents === 0 && !profile;
  const upcomingTasks = (openTasks.data?.items ?? []).slice(0, 2);
  const datedOpenTasks = useMemo(
    () =>
      (openTasks.data?.items ?? []).filter(
        (task) => task.dueDate && task.dateConfirmed && task.state !== "completed_by_user",
      ),
    [openTasks.data?.items],
  );
  const openTaskCount = openTasks.data?.openCount ?? 0;
  const readyFiles = (exportsList.data ?? []).slice(0, 2);
  const attentionItems = useMemo(
    () =>
      ws.isSuccess
        ? buildWorkspaceAttention({
            openTasks: openTasks.isSuccess ? openTasks.data.items : [],
            counts: openTasks.isSuccess ? openTasks.data.openDeadlines : undefined,
            recheck,
          })
        : [],
    [openTasks.data, openTasks.isSuccess, recheck, ws.isSuccess],
  );

  return (
    <div className="mx-auto max-w-7xl px-5 py-12 lg:px-8">
      <WorkspaceNav />
      <header className="reveal flex flex-wrap items-end justify-between gap-5 border-b border-border pb-7">
        <div>
          <p className="eyebrow">Your workspace</p>
          <h1 className="font-display mt-2 text-4xl leading-tight sm:text-5xl">
            {name ? "Good to see you, " + name + "." : "Your workspace"}
          </h1>
        </div>
        {/* With nothing saved yet, the empty list below offers this instead: one button, not two. */}
        <div className="flex flex-wrap gap-2">
          <Link href="/workspace/purchases?view=templates" className="btn btn-secondary">
            My templates
          </Link>
          {documents > 0 && (
            <Link href="/workspace/documents/new" className="btn btn-primary" data-testid="link-new-document">
              <FilePlus2 className="h-4 w-4" aria-hidden="true" /> New document
            </Link>
          )}
        </div>
      </header>
      {ws.isSuccess && <CorrectionNotices />}
      {ws.isSuccess && <EditionNotices />}
      {ws.isSuccess && <RuleNotices />}
      {ws.isSuccess && (
        <SalesOverview
          active={!!ws.data.hasBusinessRecords}
          recent={documentsQuery.data?.[0]}
          deadline={datedOpenTasks[0]}
        />
      )}

      {attentionItems.length > 0 && (
        <section
          className="mt-8 border-y border-border py-5 sm:py-6"
          aria-labelledby="home-attention-title"
          data-testid="card-needs-attention"
        >
          <p id="home-attention-title" className="eyebrow">
            Needs your attention
          </p>
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {attentionItems.map((item) => (
              <li
                key={item.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 rounded-md border p-4",
                  item.tone === "destructive"
                    ? "border-destructive/35 bg-destructive/5"
                    : item.tone === "ochre"
                      ? "border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))]"
                      : "border-border bg-sidebar/40",
                )}
                data-testid={"attention-" + item.id}
              >
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-semibold",
                      item.tone === "destructive"
                        ? "text-destructive"
                        : item.tone === "ochre"
                          ? "text-[hsl(var(--ochre-foreground))]"
                          : "text-foreground",
                    )}
                  >
                    {item.title}
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                </div>
                <Link href={item.href} className="btn btn-ghost btn-sm shrink-0">
                  {item.actionLabel} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showStarterMap && (
        <section className="mt-8" aria-labelledby="home-orientation-title" data-testid="card-workspace-map">
          <h2 id="home-orientation-title" className="eyebrow">
            How your workspace fits together
          </h2>
          <ol className="mt-4 grid overflow-hidden rounded-md border border-border bg-card md:grid-cols-3">
            <li className="border-b border-border p-5 md:border-r md:border-b-0">
              <p className="font-mono text-xs text-muted-foreground">Step 1</p>
              <p className="mt-1 font-medium">Set up your business profile</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Saves your business details once so you can pre-fill checks and documents.
              </p>
              <Link
                href="/workspace/profile"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"
              >
                Set up profile <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </li>
            <li className="border-b border-border p-5 md:border-r md:border-b-0">
              <p className="font-mono text-xs text-muted-foreground">Step 2</p>
              <p className="mt-1 font-medium">Check your requirements</p>
              <p className="mt-1 text-sm text-muted-foreground">
                See which sourced rules may apply, save the result, and add due-dated tasks.
              </p>
              <Link
                href="/workspace/checker"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-4"
              >
                Check requirements <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </li>
            <li className="p-5">
              <p className="font-mono text-xs text-muted-foreground">Step 3</p>
              <p className="mt-1 font-medium">Make business documents</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Answer guided questions for invoices, receipts or agreements and download Word or PDF using
                New document below.
              </p>
            </li>
          </ol>
        </section>
      )}

      {ws.isLoading ? (
        <div className="mt-10 grid gap-6 lg:grid-cols-[2fr_1fr]">
          <Skel className="h-60" />
          <Skel className="h-60" />
        </div>
      ) : ws.isError ? (
        <div className="mt-10">
          <ErrorState error={ws.error} onRetry={() => ws.refetch()} />
        </div>
      ) : (
        <div className="mt-10 grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="grid h-fit gap-8">
            <section aria-labelledby="recent-documents-title">
              <div className="mb-4 flex items-baseline justify-between gap-4">
                <h2 id="recent-documents-title" className="font-display text-3xl">
                  Recent documents
                </h2>
                <span
                  className="shrink-0 font-mono text-xs text-muted-foreground"
                  data-testid="text-document-count"
                >
                  {formatCount(documents)} saved
                </span>
              </div>
              <DocumentList enabled={ws.isSuccess} limit={3} quickActions />
              {documents > 0 && (
                <Link
                  href="/workspace/documents"
                  className="btn btn-ghost btn-sm mt-4"
                  data-testid="link-all-documents"
                >
                  My documents <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
            </section>

            {readyFiles.length > 0 && (
              <section aria-labelledby="home-ready-files-title" data-testid="card-ready-files">
                <div className="mb-4 flex items-center justify-between gap-4">
                  <h2 id="home-ready-files-title" className="font-display text-2xl">
                    Files ready to download
                  </h2>
                  <span className="text-sm text-muted-foreground">
                    {formatCount(exportsList.data?.length ?? readyFiles.length)} ready
                  </span>
                </div>
                <ul className="grid gap-3">
                  {readyFiles.map((file) => (
                    <li
                      key={file.id}
                      className="surface flex flex-wrap items-center justify-between gap-3 p-4"
                    >
                      <div className="min-w-0">
                        <Link
                          href={"/workspace/documents/" + file.documentId}
                          className="block truncate font-medium hover:underline"
                        >
                          {file.documentTitle}
                        </Link>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {FILE_FORMAT_NAMES[file.format]} · version {file.revision} · ready{" "}
                          {formatDay(file.readyAt)}
                        </p>
                      </div>
                      <a
                        href={file.downloadUrl}
                        className="btn btn-ghost btn-sm"
                        aria-disabled={downloadingId === file.id || undefined}
                        onClick={async (event) => {
                          if (
                            event.metaKey ||
                            event.ctrlKey ||
                            event.shiftKey ||
                            event.altKey ||
                            event.button !== 0
                          )
                            return;
                          event.preventDefault();
                          if (downloadingId === file.id) return;
                          setDownloadError(null);
                          setDownloadingId(file.id);
                          try {
                            const outcome = await downloadAuthenticatedFile(
                              file.downloadUrl,
                              exportFileName(file.documentTitle, file.format),
                            );
                            if (!outcome.ok) setDownloadError(outcome.message);
                          } finally {
                            setDownloadingId(null);
                          }
                        }}
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />{" "}
                        {downloadingId === file.id
                          ? "Downloading…"
                          : `Download ${FILE_FORMAT_NAMES[file.format]}`}
                      </a>
                    </li>
                  ))}
                </ul>
                {downloadError && (
                  <p role="alert" className="mt-3 text-sm text-destructive">
                    {downloadError}
                  </p>
                )}
              </section>
            )}
          </div>

          <div className="grid h-fit divide-y divide-border overflow-hidden rounded-md border border-border bg-card">
            <section
              className="p-5 sm:p-6"
              aria-labelledby="home-requirements-title"
              data-testid="card-requirements"
            >
              <h2 id="home-requirements-title" className="eyebrow">
                Requirements
              </h2>
              {latestResult ? (
                <div className="mt-3 grid gap-2 text-sm">
                  <p className="text-muted-foreground">
                    Last checked{" "}
                    <span className="font-medium text-foreground">{formatDay(latestResult.createdAt)}</span>
                  </p>
                  {latestCounts.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {latestCounts.map(({ label, count }) => (
                        <span key={label} className={"pill " + RESULT_TONES[label]}>
                          {count} {label.toLowerCase()}
                        </span>
                      ))}
                    </div>
                  )}
                  {recheck && (
                    <p
                      className="rounded-xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] px-3 py-2 text-xs text-[hsl(var(--ochre-foreground))]"
                      data-testid="status-profile-changed-since-check"
                    >
                      Your business profile has changed since this saved result.{" "}
                      <Link href={recheckHref(recheck)} className="font-medium underline underline-offset-4">
                        {recheckWords(recheck).action}
                      </Link>
                      .
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                  See which requirements may apply to your business, and why.
                </p>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                <Link
                  href="/workspace/checker"
                  className="btn btn-ghost btn-sm"
                  data-testid="link-home-checker"
                >
                  Check requirements <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href={latestResult ? "/workspace/assessments/" + latestResult.id : "/workspace/assessments"}
                  className="btn btn-ghost btn-sm"
                  data-testid="link-home-results"
                >
                  {latestResult ? "Latest result" : "Saved results"}
                </Link>
              </div>
            </section>

            <section className="p-5 sm:p-6" aria-labelledby="home-tasks-title" data-testid="card-tasks">
              <div className="flex items-center justify-between gap-2">
                <h2 id="home-tasks-title" className="eyebrow">
                  Open tasks
                </h2>
                {openTasks.isSuccess && (
                  <span
                    className="font-mono text-xs text-muted-foreground"
                    data-testid="text-home-open-tasks"
                  >
                    {formatCount(openTaskCount)} open
                  </span>
                )}
              </div>
              {openTasks.isLoading ? (
                <Skel className="mt-3 h-14" />
              ) : openTasks.isError ? (
                <ErrorState
                  error={openTasks.error}
                  title="Tasks could not be loaded"
                  onRetry={() => void openTasks.refetch()}
                />
              ) : upcomingTasks.length > 0 ? (
                <ul className="mt-3 grid gap-2 text-sm">
                  {upcomingTasks.map((task) => (
                    <li
                      key={task.id}
                      className="flex items-start justify-between gap-3 border-t border-border pt-2"
                    >
                      <span className="min-w-0 truncate font-medium">{task.title}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {task.dueDate ? formatDay(task.dueDate) : "No date"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <div className="mt-3 flex items-start gap-2.5 text-sm text-muted-foreground">
                  <ListTodo className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>No open tasks yet. Save dates from a requirements result or add your own.</p>
                </div>
              )}
              <div className="mt-5 flex flex-wrap gap-2">
                <Link href="/workspace/tasks" className="btn btn-ghost btn-sm" data-testid="link-home-tasks">
                  View tasks <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                {openTasks.isSuccess &&
                  (openTasks.data.openDeadlines?.confirmed ?? datedOpenTasks.length) > 0 && (
                    <TaskCalendar home />
                  )}
                <Link href="/workspace/reminders" className="btn btn-ghost btn-sm">
                  Reminders
                </Link>
              </div>
            </section>

            <section className="p-5 sm:p-6" aria-labelledby="home-profile-title" data-testid="card-profile">
              <h2 id="home-profile-title" className="eyebrow">
                Business profile
              </h2>
              {profile && profileSummary ? (
                <>
                  <p className="font-display mt-4 text-2xl" data-testid="text-business-name">
                    {profile.businessName}
                  </p>
                  <dl className="mt-4 grid gap-2 text-sm">
                    <Row k="Legal form" v={profileSummary.legalForm} />
                    <Row k="Registration" v={profileSummary.registration} />
                    <Row k="Location" v={profileSummary.location} />
                    <Row k="Activities" v={formatCount(profile.activities.length)} />
                  </dl>
                </>
              ) : (
                <div className="mt-4">
                  <UserRound className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
                  <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                    No business profile yet. It fills in the requirements check for you. Every question
                    accepts "unknown".
                  </p>
                </div>
              )}
              <Link
                href="/workspace/profile"
                className="btn btn-ghost btn-sm mt-6 w-full"
                data-testid="link-edit-profile"
              >
                {profile ? "Edit profile" : "Set up profile"}{" "}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-4 border-t border-border pt-2">
      <dt className="text-muted-foreground">{k}</dt>
      <dd className="text-right">{v}</dd>
    </div>
  );
}
