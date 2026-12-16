import { lazy, Suspense, useEffect, useMemo, useRef, useState, type LazyExoticComponent } from "react";
import { Link } from "wouter";
import { KeyRound, Lock, Search, ShieldAlert, X } from "lucide-react";
import {
  useGetStaffOperations,
  getGetStaffOperationsQueryKey,
  GetStaffOperationsArea,
  type GetStaffOperationsArea as Area,
} from "@workspace/api-client-react";
import { ErrorBoundary, type ErrorFallbackProps } from "@/components/error-boundary";
import { EmptyState, ErrorState, Skel } from "@/components/states";
import { dirtyStaffPanels, formatStaffCell, formatStaffColumn } from "@/lib/staff-table";
import type { ManualLibraryEditor as ManualLibraryEditorType } from "@/components/manual-library-editor";
import { cn } from "@/lib/utils";

// Role-scoped code splitting so support, finance, content and system operators download only their tab's UI.
const StaffRoleAdministration = lazy(() =>
  import("@/components/staff-role-administration").then((m) => ({ default: m.StaffRoleAdministration })),
);
const AuditHistory = lazy(() =>
  import("@/components/audit-history").then((m) => ({ default: m.AuditHistory })),
);
const OperationalAlerts = lazy(() =>
  import("@/components/operational-alerts").then((m) => ({ default: m.OperationalAlerts })),
);
const OwnerRegulatoryGuidance = lazy(() =>
  import("@/components/owner-regulatory-guidance").then((m) => ({ default: m.OwnerRegulatoryGuidance })),
);
const OwnerCheckerRules = lazy(() =>
  import("@/components/owner-checker-rules").then((m) => ({ default: m.OwnerCheckerRules })),
);
const OwnerReviewedGuides = lazy(() =>
  import("@/components/owner-reviewed-guides").then((m) => ({ default: m.OwnerReviewedGuides })),
);
const OwnerPrices = lazy(() => import("@/components/owner-prices").then((m) => ({ default: m.OwnerPrices })));
const OwnerBundles = lazy(() =>
  import("@/components/owner-bundles").then((m) => ({ default: m.OwnerBundles })),
);
const OwnerSettings = lazy(() =>
  import("@/components/owner-settings").then((m) => ({ default: m.OwnerSettings })),
);
const OwnerRefundPolicy = lazy(() =>
  import("@/components/owner-refund-policy").then((m) => ({ default: m.OwnerRefundPolicy })),
);
const MfaVerification = lazy(() =>
  import("@/components/mfa-verification").then((m) => ({ default: m.MfaVerification })),
);
const FinanceRefunds = lazy(() => import("./finance-refunds").then((m) => ({ default: m.FinanceRefunds })));
const SourceSafetyControls = lazy(() =>
  import("@/components/source-safety-controls").then((m) => ({ default: m.SourceSafetyControls })),
);
const SupportRecords = lazy(() =>
  import("@/components/support-records").then((m) => ({ default: m.SupportRecords })),
);
const StaffSupportCases = lazy(() =>
  import("@/components/staff-support-cases").then((m) => ({ default: m.StaffSupportCases })),
);
const ContentEscalations = lazy(() =>
  import("@/components/content-escalations").then((m) => ({ default: m.ContentEscalations })),
);
const PreparedCandidates = lazy(() =>
  import("@/components/prepared-candidates").then((m) => ({ default: m.PreparedCandidates })),
);
const ManualLibraryEditor: LazyExoticComponent<typeof ManualLibraryEditorType> = lazy(() =>
  import("@/components/manual-library-editor").then((m) => ({ default: m.ManualLibraryEditor })),
);
const RetainedDrafts = lazy(() =>
  import("@/components/retained-drafts").then((m) => ({ default: m.RetainedDrafts })),
);
const SourceRegister = lazy(() =>
  import("@/components/source-register").then((m) => ({ default: m.SourceRegister })),
);
const ReviewQueue = lazy(() =>
  import("@/components/source-review-queue").then((m) => ({ default: m.ReviewQueue })),
);

const AREAS: { v: Area; l: string }[] = [
  { v: GetStaffOperationsArea.content, l: "Content" },
  { v: GetStaffOperationsArea.support, l: "Support" },
  { v: GetStaffOperationsArea.finance, l: "Finance" },
  { v: GetStaffOperationsArea.system, l: "System" },
];
const HIDDEN = /^(body|message|scope|text|notes|content)$/i;

function StaffPanelError({ resetError }: ErrorFallbackProps) {
  return (
    <div className="surface mt-6 p-5 text-sm" role="alert">
      <p className="font-medium text-foreground">This staff panel could not be displayed.</p>
      <p className="mt-1 text-muted-foreground">
        Try loading the panel again, or switch staff areas and come back.
      </p>
      <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={resetError}>
        Try again
      </button>
    </div>
  );
}

export default function StaffPage() {
  const [area, setArea] = useState<Area>("content");
  const [supportDirty, setSupportDirty] = useState(false);
  const [contentDirty, setContentDirty] = useState(false);
  const [manualDirty, setManualDirty] = useState(false);
  const [tableFilter, setTableFilter] = useState("");
  const filterRef = useRef<HTMLInputElement>(null);
  const params = { area };
  const q = useGetStaffOperations(params, {
    query: {
      queryKey: getGetStaffOperationsQueryKey(params),
      refetchInterval: (query) => (query.state.status === "error" ? false : 15000),
      retry: false,
    },
  });
  const status = (q.error as { status?: number } | null)?.status;
  const errText = (q.error as { data?: { error?: string; code?: string } } | null)?.data;
  const mfa = status === 403 && /mfa|factor|reverif/i.test(`${errText?.code ?? ""} ${errText?.error ?? ""}`);
  // AccountStateBoundary resets all component state when identity or session changes.
  // A failed verification leaves the same editor mounted but removes its DOM and actions.
  // A revoked role or an expired session must destroy the editor, including any draft.
  const unlocked = q.isSuccess;
  const keepEditors = status !== 401 && (status !== 403 || mfa);
  const records = useMemo(() => q.data?.records ?? [], [q.data?.records]);
  const cols = useMemo(
    () =>
      Array.from(new Set(records.flatMap((r) => Object.keys(r))))
        .filter((k) => !HIDDEN.test(k))
        .slice(0, 8),
    [records],
  );
  const dirtyPanels = dirtyStaffPanels({ support: supportDirty, content: contentDirty, manual: manualDirty });
  const lockedByDirty = dirtyPanels.length > 0;
  const filteredRecords = useMemo(() => {
    const trimmed = tableFilter.trim().toLowerCase();
    if (!trimmed) return records;
    return records.filter((r) =>
      cols.some((c) => formatStaffCell(r[c]).summary.toLowerCase().includes(trimmed)),
    );
  }, [records, cols, tableFilter]);

  useEffect(() => {
    setTableFilter("");
  }, [area]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || target.isContentEditable)) return;
      if (!filterRef.current) return;
      event.preventDefault();
      filterRef.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="mx-auto max-w-7xl px-5 py-10 lg:px-8">
      <p className="eyebrow">Staff</p>
      <h1 className="font-display mt-2 text-4xl">Operations</h1>
      <div className="mt-4 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          Refresh staff access
        </button>
        <Link href="/staff/privacy" className="btn btn-ghost btn-sm">
          Privacy request operations
        </Link>
        <Link href="/staff/acceptance" className="btn btn-ghost btn-sm">
          Acceptance cases
        </Link>
      </div>
      <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
        Support shows the full saved request. Finance actions are available only to authorised finance staff.
        Customer document bodies are not shown here.
      </p>
      <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Staff area filters">
        {AREAS.map((a) => (
          <button
            key={a.v}
            type="button"
            aria-pressed={area === a.v}
            disabled={lockedByDirty && area !== a.v}
            onClick={() => setArea(a.v)}
            className={cn(
              "min-h-11 rounded-full border px-4 py-2 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50",
              area === a.v
                ? "border-foreground bg-foreground text-background"
                : "border-input hover:bg-secondary",
            )}
            data-testid={"tab-staff-" + a.v}
          >
            {a.l}
          </button>
        ))}
      </div>
      {lockedByDirty && (
        <p
          role="status"
          className="mt-3 rounded-xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] px-4 py-2.5 text-sm text-[hsl(var(--ochre-foreground))]"
          data-testid="status-staff-area-locked"
        >
          {unlocked ? (
            <>
              Area switching is paused while you have unsaved edits in {dirtyPanels.join(" and ")}. Save or
              discard those edits to switch areas.
            </>
          ) : (
            <>
              Your unsaved edits are locked in this tab. Restore access to continue. Signing out, reloading or
              losing permission clears them.
            </>
          )}
        </p>
      )}
      <div className="mt-8">
        {q.isLoading ? (
          <Skel className="h-48" />
        ) : status === 401 ? (
          <EmptyState
            headingLevel={2}
            mark={<Lock className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
            title="Sign in required"
            action={
              <Link href="/sign-in" className="btn btn-primary">
                Sign in
              </Link>
            }
          >
            Staff operations need a signed-in staff account.
          </EmptyState>
        ) : mfa ? (
          <EmptyState
            headingLevel={2}
            mark={<KeyRound className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
            title="Recent verification needed"
            action={
              <Suspense fallback={<Skel className="h-10 w-40" />}>
                <MfaVerification onVerified={() => void q.refetch()} />
              </Suspense>
            }
          >
            This area requires both sign-in factors to have been verified recently.
          </EmptyState>
        ) : status === 403 ? (
          <EmptyState
            headingLevel={2}
            mark={<ShieldAlert className="h-5 w-5 text-muted-foreground" aria-hidden="true" />}
            title={`${AREAS.find((a) => a.v === area)?.l} permission required`}
            action={
              <Link href="/workspace" className="btn btn-ghost">
                Back to workspace
              </Link>
            }
          >
            Choose a staff area you have access to, or ask your administrator to grant access to this one.
          </EmptyState>
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} title="Staff access check failed" />
        ) : null}
        {q.data && keepEditors ? (
          <>
            {unlocked && (
              <p
                className="rounded-2xl border border-border bg-sidebar p-4 text-sm"
                data-testid="text-staff-notice"
              >
                {q.data.notice}
              </p>
            )}
            <ErrorBoundary FallbackComponent={StaffPanelError} resetKey={area}>
              <Suspense fallback={<Skel className="mt-6 h-48" />}>
                {area === "content" && (
                  <ManualLibraryEditor paused={!unlocked} onDirtyChange={setManualDirty} />
                )}
                {area === "content" && (
                  <ContentEscalations paused={!unlocked} onDirtyChange={setContentDirty} />
                )}
                {area === "support" && (
                  <StaffSupportCases paused={!unlocked} onDirtyChange={setSupportDirty} />
                )}
                {/* Keep panels mounted during MFA re-verification (keepEditors === true) so a 15s
                    background poll never wipes unsaved form work; 401 and non-MFA 403 unmount all. */}
                <div hidden={!unlocked} aria-hidden={!unlocked || undefined}>
                  {area === "system" && (
                    <nav
                      aria-label="Jump to system controls"
                      className="mt-5 flex flex-wrap gap-2 rounded-xl border border-border bg-card p-3 text-xs"
                    >
                      <a href="#staff-system-alerts" className="btn btn-ghost btn-sm !px-3 text-xs">
                        Alerts
                      </a>
                      <a href="#staff-system-pauses" className="btn btn-ghost btn-sm !px-3 text-xs">
                        Service pauses
                      </a>
                      <a href="#staff-system-roles" className="btn btn-ghost btn-sm !px-3 text-xs">
                        Staff roles
                      </a>
                      <a href="#staff-system-audit" className="btn btn-ghost btn-sm !px-3 text-xs">
                        Audit history
                      </a>
                      <a href="#staff-system-owner" className="btn btn-ghost btn-sm !px-3 text-xs">
                        Owner sign-offs &amp; pricing
                      </a>
                    </nav>
                  )}
                  {area === "finance" && <FinanceRefunds />}
                  {area === "system" && (
                    <div id="staff-system-alerts" className="scroll-mt-24">
                      <OperationalAlerts />
                    </div>
                  )}
                  {area === "system" && (
                    <div id="staff-system-pauses" className="scroll-mt-24">
                      <SourceSafetyControls key={area} area={area} />
                    </div>
                  )}
                  {area === "system" && (
                    <div id="staff-system-roles" className="scroll-mt-24">
                      <StaffRoleAdministration />
                    </div>
                  )}
                  {area === "system" && (
                    <div id="staff-system-audit" className="scroll-mt-24">
                      <AuditHistory />
                    </div>
                  )}
                  {area === "content" && <RetainedDrafts />}
                  {area === "content" && <SourceSafetyControls key={area} area={area} />}
                  {area === "content" && <ReviewQueue mode="content" />}
                  {area === "content" && <SourceRegister />}
                  {area === "system" && (
                    <div id="staff-system-owner" className="scroll-mt-24">
                      <OwnerRegulatoryGuidance />
                      <OwnerCheckerRules />
                      <OwnerReviewedGuides />
                      <OwnerPrices />
                      <OwnerBundles />
                      <OwnerSettings />
                      <OwnerRefundPolicy />
                      <ReviewQueue mode="owner" />
                    </div>
                  )}
                  {area === "content" && (
                    <details className="mt-6">
                      <summary className="min-h-10 cursor-pointer py-2">
                        Previously prepared review candidates ({(q.data.preparedCandidates ?? []).length})
                      </summary>
                      <PreparedCandidates candidates={q.data.preparedCandidates ?? []} />
                    </details>
                  )}
                  {area === "support" && (
                    <details className="mt-8 border-t border-border pt-5">
                      <summary className="cursor-pointer text-sm font-medium">
                        Original saved requests
                      </summary>
                      {records.length ? (
                        <SupportRecords records={records} />
                      ) : (
                        <p className="mt-4 text-sm text-muted-foreground">
                          No original request records in this area.
                        </p>
                      )}
                    </details>
                  )}
                </div>
              </Suspense>
            </ErrorBoundary>
            {!unlocked || area === "support" ? null : records.length === 0 ? (
              <p className="mt-6 text-sm text-muted-foreground">No records in this area.</p>
            ) : (
              <div className="mt-6 grid gap-3">
                {(records.length > 3 || tableFilter.trim().length > 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative min-w-0 flex-1 sm:max-w-sm">
                      <Search
                        className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                        aria-hidden="true"
                      />
                      <input
                        ref={filterRef}
                        type="search"
                        className="field !pl-10"
                        aria-label="Filter staff records"
                        aria-keyshortcuts="/"
                        placeholder="Filter records (press /)"
                        value={tableFilter}
                        onChange={(e) => setTableFilter(e.target.value)}
                        data-testid="input-staff-filter"
                      />
                    </div>
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span role="status" aria-live="polite">
                        Showing {filteredRecords.length} of {records.length}
                      </span>
                      {tableFilter.trim() && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setTableFilter("")}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" /> Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}
                {filteredRecords.length === 0 ? (
                  <p
                    role="status"
                    className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground"
                  >
                    No records match &ldquo;{tableFilter.trim()}&rdquo;.
                  </p>
                ) : (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label="Staff records table"
                    className="overflow-x-auto rounded-2xl border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    <table className="w-full text-left text-sm">
                      <thead className="bg-secondary">
                        <tr>
                          {cols.map((c) => (
                            <th key={c} scope="col" className="px-4 py-2.5 text-xs font-medium">
                              {formatStaffColumn(c)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border bg-card">
                        {filteredRecords.map((r, i) => (
                          <tr key={String(r.id ?? r.reference ?? i)}>
                            {cols.map((c) => {
                              const formatted = formatStaffCell(r[c]);
                              return (
                                <td key={c} className="max-w-xs px-4 py-2.5 align-top">
                                  {formatted.detail ? (
                                    <details>
                                      <summary className="cursor-pointer font-medium text-primary underline underline-offset-4">
                                        {formatted.summary}
                                      </summary>
                                      <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-sidebar p-2 font-mono text-xs">
                                        {formatted.detail}
                                      </pre>
                                    </details>
                                  ) : (
                                    <span className="block truncate" title={formatted.summary}>
                                      {formatted.summary}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
