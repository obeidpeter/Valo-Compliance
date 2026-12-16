import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAuditHistoryQueryKey,
  getGetSourceControlsQueryKey,
  getGetStaffOperationsQueryKey,
  getListManualLibraryQueryKey,
  getListOwnerGuidanceQueryKey,
  getListOwnerRulesQueryKey,
  getListSourceRegisterQueryKey,
  getListSourceReviewQueryKey,
  useGetSourceControls,
  useActOnSourceControls,
  type SourceControlAction,
} from "@workspace/api-client-react";
import { ErrorState, Skel } from "@/components/states";
import { describeError } from "@/lib/describe-error";
import { formatDateTime, formatDay } from "@/lib/format";
import { safeExternalHref } from "@/lib/safe-href";
import { EditorialRecordPanel } from "@/components/editorial-record";
import { DailyRuleChecks } from "@/components/daily-rule-checks";
/** The safety switch each service's pause sets, what the screen calls the service, and what its pause
 * stops. The drafting assistant has a switch of its own, so it can be stopped while AI review goes on. */
const SERVICE_SWITCHES = {
  ai: "all_ai",
  drafting: "customer_ai",
  checkout: "checkout",
  messages: "messages",
} as const;
const SERVICES = ["ai", "drafting", "checkout", "messages"] as const;
const SERVICE_NAMES = {
  ai: "All AI",
  drafting: "The drafting assistant",
  checkout: "New checkout",
  messages: "Sending messages",
} as const;
/** The service as its buttons name it, so that each of the four buttons says which pause it changes. */
const SERVICE_LABELS = {
  ai: "all AI",
  drafting: "the drafting assistant",
  checkout: "new checkout",
  messages: "sending messages",
} as const;
const SERVICE_STOPS = {
  ai: "Its pause stops every AI request: the drafting assistant and the AI review of content.",
  drafting:
    "Its pause stops new drafts from the drafting assistant alone. Customers can still write in the editor, and AI review goes on.",
  checkout: "Its pause stops new orders and checkout. Completed purchases and downloads go on.",
  messages: "Its pause stops sending messages. Each message waits until the pause is removed.",
} as const;
export function SourceSafetyControls({ area }: { area: "content" | "system" }) {
  const qc = useQueryClient();
  const [page, setPage] = useState(1),
    [reason, setReason] = useState(""),
    [source, setSource] = useState(""),
    [record, setRecord] = useState<string | null>(null);
  const q = useGetSourceControls(
    { area, page },
    { query: { retry: false, refetchInterval: (query) => (query.state.status === "error" ? false : 15000) } },
  );
  const mutation = useActOnSourceControls();
  const retry = useRef<{ body: string; key: string } | null>(null);
  const [saved, setSaved] = useState("");
  const valid = reason.trim().length >= 20 && !mutation.isPending;
  const act = (
    choice:
      | Omit<Extract<SourceControlAction, { action: "watch_source" }>, "requestKey" | "reason">
      | Omit<
          Extract<SourceControlAction, { action: "hold_version" | "withdraw_version" }>,
          "requestKey" | "reason"
        >
      | Omit<
          Extract<SourceControlAction, { action: "pause_service" | "resume_service" }>,
          "requestKey" | "reason"
        >,
  ) => {
    if (!valid) return;
    const body = JSON.stringify({ ...choice, reason: reason.trim() });
    if (retry.current?.body !== body) retry.current = { body, key: crypto.randomUUID() };
    mutation.mutate(
      { data: { ...choice, reason: reason.trim(), requestKey: retry.current.key } as SourceControlAction },
      {
        onSuccess: () => {
          retry.current = null;
          setReason("");
          setSaved("Action saved. Current readers and dispatch guards now use this safety state.");
          void q.refetch();
          void qc.invalidateQueries({ queryKey: getGetSourceControlsQueryKey() });
          void qc.invalidateQueries({ queryKey: getListSourceReviewQueryKey() });
          void qc.invalidateQueries({ queryKey: getListManualLibraryQueryKey() });
          void qc.invalidateQueries({ queryKey: getListOwnerGuidanceQueryKey() });
          void qc.invalidateQueries({ queryKey: getListOwnerRulesQueryKey() });
          void qc.invalidateQueries({ queryKey: getListSourceRegisterQueryKey() });
          void qc.invalidateQueries({ queryKey: getGetAuditHistoryQueryKey() });
          void qc.invalidateQueries({ queryKey: getGetStaffOperationsQueryKey() });
        },
      },
    );
  };
  const checks = area === "content" ? (q.data?.dailyRuleChecks ?? []) : [];
  const otherSources = q.data?.sources.filter((s) => !checks.some((c) => c.sourceId === s.sourceId)) ?? [];
  return (
    <section
      className="mt-6 rounded-2xl border p-5"
      aria-label="Source and safety controls"
      data-testid="source-safety-controls"
    >
      <h2 className="font-display text-2xl">
        {area === "content" ? "Source checks and version safety" : "Service safety pauses"}
      </h2>
      {q.isLoading && !q.data ? (
        <Skel className="mt-4 h-24" />
      ) : q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : q.data ? (
        <>
          {q.isError && (
            <div className="mt-4">
              <ErrorState
                error={q.error}
                onRetry={() => q.refetch()}
                title="Safety controls refresh failed"
              />
            </div>
          )}
          <p className="mt-3 text-sm text-muted-foreground">{q.data.notice}</p>
          <DailyRuleChecks checks={checks} updatedAt={q.dataUpdatedAt} />
          <div className="mt-5 flex flex-wrap items-baseline justify-between gap-2">
            <label className="block text-sm font-medium" htmlFor={`safety-reason-${area}`}>
              Reason for this action (at least 20 characters)
            </label>
            <span className="font-mono text-xs text-muted-foreground">{reason.trim().length}/20 min</span>
          </div>
          <textarea
            id={`safety-reason-${area}`}
            value={reason}
            maxLength={1000}
            onChange={(e) => {
              setReason(e.target.value);
              setSaved("");
            }}
            className="field mt-2 min-h-24"
          />
          {mutation.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {describeError(mutation.error).message}
            </p>
          )}
          <p role="status" aria-live="polite" className={saved ? "mt-3 text-sm" : "sr-only"}>
            {saved}
          </p>
          {area === "system" ? (
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              {SERVICES.map((service) => {
                const flag = q.data.services.find((s) => s.key === SERVICE_SWITCHES[service]),
                  paused = flag?.enabled === false;
                return (
                  <div
                    key={service}
                    className={
                      paused
                        ? "rounded-xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))]/40 p-4"
                        : "rounded-xl border border-border p-4"
                    }
                    data-testid={`service-${service}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-medium">{SERVICE_NAMES[service]}</h3>
                      <span className={paused ? "pill pill-ochre" : "pill pill-forest"}>
                        {paused ? "Paused" : "Active"}
                      </span>
                    </div>
                    <p className="mt-2 text-sm text-muted-foreground">{SERVICE_STOPS[service]}</p>
                    <p className="my-3 text-sm">
                      {paused ? "Safety pause on" : "Safety pause off"}. Financial and release permissions
                      still apply.
                    </p>
                    <button
                      type="button"
                      className={paused ? "btn btn-primary" : "btn btn-ghost"}
                      disabled={!valid}
                      onClick={() => act({ action: paused ? "resume_service" : "pause_service", service })}
                    >
                      {paused
                        ? `Remove the pause on ${SERVICE_LABELS[service]}`
                        : `Pause ${SERVICE_LABELS[service]}`}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              <div className="mt-6 flex flex-wrap items-end gap-3">
                <label
                  className="grid w-full min-w-0 max-w-full gap-2 text-sm sm:w-auto sm:flex-1"
                  htmlFor="source-watch-choice"
                >
                  Official source to monitor
                  <select
                    id="source-watch-choice"
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                    className="field min-w-0 max-w-full"
                  >
                    <option value="">Select a registered official source</option>
                    {q.data.sourceChoices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.id}: {s.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={!valid || !source}
                  onClick={() => act({ action: "watch_source", sourceId: source })}
                >
                  Start daily checks
                </button>
              </div>
              <h3 className="mt-7 font-medium">Version safety</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                A hold or withdrawal applies to this exact version. Releasing a replacement still requires the
                normal editorial checks.
              </p>
              <ul className="mt-3 divide-y">
                {q.data.versions.map((v) => (
                  <li
                    key={`${v.kind}:${v.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-4"
                  >
                    <div>
                      <p className="font-medium">
                        {v.key} · version {v.version} · {v.kind === "rule" ? "Rule" : "Content"}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {v.safetyHeld ? "Safety held" : v.status}
                        {v.reviewBy ? ` · Review by ${formatDay(v.reviewBy)}` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-expanded={record === `${v.kind}:${v.id}`}
                        onClick={() =>
                          setRecord((open) => (open === `${v.kind}:${v.id}` ? null : `${v.kind}:${v.id}`))
                        }
                      >
                        Publication record
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={!valid || v.safetyHeld}
                        onClick={() =>
                          act({ action: "hold_version", kind: v.kind, id: v.id, version: v.version })
                        }
                      >
                        Hold version
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={!valid || v.safetyHeld}
                        onClick={() =>
                          act({ action: "withdraw_version", kind: v.kind, id: v.id, version: v.version })
                        }
                      >
                        Withdraw version
                      </button>
                    </div>
                    {record === `${v.kind}:${v.id}` && (
                      <div className="basis-full">
                        <EditorialRecordPanel kind={v.kind} id={v.id} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {!q.data.versions.length && <p className="mt-3 text-sm">No version records on this page.</p>}
              <div className="mt-3 flex items-center gap-3">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Previous
                </button>
                <span className="text-sm">Page {page}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!q.data.hasMore}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                </button>
              </div>
              {(!checks.length || otherSources.length > 0) && (
                <>
                  <h3 className="mt-7 font-medium">
                    {checks.length ? "Other daily source checks" : "Daily source checks"}
                  </h3>
                  <ul className="mt-3 grid gap-3">
                    {otherSources.map((s) => (
                      <li key={s.sourceId} className="rounded-xl border p-3 text-sm">
                        <a
                          href={safeExternalHref(s.url)}
                          target="_blank"
                          rel="noreferrer"
                          className="underline"
                        >
                          {s.sourceId}
                        </a>{" "}
                        ·{" "}
                        {s.stoppedAt
                          ? `Stopped ${formatDateTime(s.stoppedAt)}: the source register retired it`
                          : s.failureCode
                            ? "Check unavailable"
                            : s.checkedAt
                              ? `Checked ${formatDateTime(s.checkedAt)}`
                              : "First check pending"}
                        {!s.stoppedAt && (
                          <p className="mt-1 text-muted-foreground">
                            Next check: {formatDateTime(s.nextCheckAt)}. Successful retrieval does not approve
                            legal claims.
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </>
      ) : null}
    </section>
  );
}
