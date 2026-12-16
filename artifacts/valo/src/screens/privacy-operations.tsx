import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import {
  useListStaffPrivacyCases,
  useGetStaffPrivacyCase,
  useActOnStaffPrivacyCase,
  type PrivacyCase,
  type PrivacyCaseDetail,
  type PrivacyStaffAction,
  type PrivacyStaffActionOutcome,
  type PrivacyStaffActionSystem,
} from "@workspace/api-client-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorState, Skel } from "@/components/states";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { formatDateTime, formatDay } from "@/lib/format";
import { privacyStepStatusWords, privacyStepWords } from "@/lib/privacy-words";
import { PrivacyHolds, emptyHoldDraft, holdDraftDirty, type HoldDraft } from "@/components/privacy-holds";

const MfaVerification = lazy(() =>
  import("@/components/mfa-verification").then((m) => ({ default: m.MfaVerification })),
);
const actions: { value: PrivacyStaffAction["action"]; label: string }[] = [
  { value: "claim", label: "Claim verified request" },
  { value: "request_information", label: "Request more information" },
  { value: "hold", label: "Hold processing" },
  { value: "release_hold", label: "Release a resolved hold" },
  { value: "reject", label: "Reject with recorded reason" },
  { value: "prepare_export", label: "Prepare scoped application JSON" },
  { value: "record_correction", label: "Record an actual corrected profile revision" },
  { value: "start_erasure", label: "Start synthetic development content erasure" },
  { value: "resume_erasure", label: "Resume synthetic development content erasure" },
  { value: "record_step", label: "Record an outside step" },
  { value: "complete", label: "Mark the request done" },
];
/** The steps carried out outside Valo's own rows, which staff record (docs/architecture/privacy-requests.md). */
const outsideSteps: PrivacyStaffActionSystem[] = [
  "private_files",
  "managed_identity",
  "external_processors",
  "retention_and_recovery",
];
const outcomes: PrivacyStaffActionOutcome[] = ["confirmed", "not_applicable"];
export default function PrivacyOperations() {
  const [page, setPage] = useState(1),
    [selected, setSelected] = useState<PrivacyCase | null>(null),
    [detail, setDetail] = useState<PrivacyCaseDetail | null>(null);
  const [action, setAction] = useState<PrivacyStaffAction["action"]>("claim"),
    [reason, setReason] = useState(""),
    [profileVersionId, setProfile] = useState(""),
    [ack, setAck] = useState(false),
    [system, setSystem] = useState<PrivacyStaffActionSystem>("private_files"),
    [outcome, setOutcome] = useState<PrivacyStaffActionOutcome>("confirmed");
  const [holdDraft, setHoldDraft] = useState<HoldDraft>(emptyHoldDraft);
  const dirty = !!reason.trim() || !!profileVersionId.trim() || ack;
  const nav = useUnsavedNavigation(() => dirty || holdDraftDirty(holdDraft)),
    dialog = useRef<HTMLDialogElement>(null),
    previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = dialog.current;
    if (!el) return;
    if (nav.blocked) {
      if (!el.open) {
        previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        el.showModal();
      }
    } else if (el.open) {
      el.close();
      const prev = previousFocus.current;
      previousFocus.current = null;
      if (prev?.isConnected) prev.focus();
    }
  }, [nav.blocked]);
  useEffect(() => {
    return () => {
      const prev = previousFocus.current;
      previousFocus.current = null;
      if (prev?.isConnected && document.activeElement === document.body) prev.focus();
    };
  }, []);
  const q = useListStaffPrivacyCases({ page }, { query: { retry: false, refetchOnWindowFocus: !dirty } });
  const qStatus = (q.error as { status?: number } | null)?.status;
  const qErrData = (q.error as { data?: { error?: string; code?: string } } | null)?.data;
  const qMfa =
    qStatus === 403 && /mfa|factor|reverif/i.test(`${qErrData?.code ?? ""} ${qErrData?.error ?? ""}`);
  const inspected = useGetStaffPrivacyCase(selected?.id ?? "", {
    query: { enabled: !!selected, retry: false, refetchOnWindowFocus: !dirty },
  });
  const inspection =
    inspected.data?.request.id === selected?.id
      ? inspected.data
      : detail?.request.id === selected?.id
        ? detail
        : null;
  const offered = actions.filter((a) => inspection?.availableActions?.includes(a.value));
  const activeAction = offered.some((a) => a.value === action) ? action : offered[0]?.value;
  useEffect(() => {
    setAck(false);
  }, [activeAction]);
  const mutation = useActOnStaffPrivacyCase({
    mutation: {
      onSuccess: async (result) => {
        setSelected(result.request);
        setDetail(result);
        setReason("");
        setProfile("");
        setAck(false);
        await Promise.all([q.refetch(), inspected.refetch()]);
      },
    },
  });
  const clear = () => {
    setReason("");
    setProfile("");
    setAck(false);
    mutation.reset();
  };
  const [pendingRow, setPendingRow] = useState<PrivacyCase | null>(null);
  const openCase = (row: PrivacyCase) => {
    clear();
    setSelected(row);
    setDetail(null);
    setAction("claim");
  };
  const choose = (row: PrivacyCase) => {
    if (dirty) {
      setPendingRow(row);
      return;
    }
    openCase(row);
  };
  const submit = () => {
    if (
      !selected ||
      !inspection ||
      !activeAction ||
      inspected.isError ||
      reason.trim().length < 10 ||
      mutation.isPending
    )
      return;
    mutation.mutate({
      id: selected.id,
      data: {
        expectedVersion: inspection.request.version,
        action: activeAction,
        reason: reason.trim(),
        ...(profileVersionId.trim() ? { profileVersionId: profileVersionId.trim() } : {}),
        ...(activeAction === "record_step" ? { system, outcome } : {}),
        acknowledgement: ack,
      },
    });
  };
  return (
    <div className="mx-auto max-w-6xl px-5 py-10 lg:px-8">
      <ConfirmDialog
        open={pendingRow !== null}
        title="Discard unsent operation details?"
        keep="Keep editing"
        confirm="Discard and open request"
        onKeep={() => setPendingRow(null)}
        onConfirm={() => {
          const next = pendingRow;
          setPendingRow(null);
          if (next) openCase(next);
        }}
      >
        You have unsent privacy operation details. Opening another request discards them.
      </ConfirmDialog>
      <Breadcrumbs items={[{ label: "Staff operations", href: "/staff" }, { label: "Privacy operations" }]} />
      <p className="eyebrow mt-6">Privacy operations</p>
      <h1 className="font-display mt-2 text-4xl">Requests, processing and results</h1>
      <p className="mt-3 max-w-3xl text-sm text-muted-foreground">
        A separate server-assigned privacy role and fresh multi-factor verification are required. Assignment,
        a prepared application JSON file and a confirmed full outcome are different states. No statutory
        deadline is inferred here.
      </p>
      {q.isLoading && (
        <p className="mt-6" role="status">
          Loading the privacy queue…
        </p>
      )}
      {q.isError && (
        <div className="mt-6 grid gap-3">
          <ErrorState
            error={q.error}
            onRetry={() => q.refetch()}
            {...(q.data ? { title: "Privacy queue refresh failed" } : {})}
          />
          {qMfa ? (
            <div>
              <Suspense fallback={<Skel className="h-10 w-40" />}>
                <MfaVerification onVerified={() => void q.refetch()} />
              </Suspense>
            </div>
          ) : (
            <Link href="/workspace/account" className="inline-block text-sm underline">
              Manage sign-in security
            </Link>
          )}
        </div>
      )}
      {q.data && (
        <>
          <div className="mt-6 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-2xl">Privacy request queue</h2>
            <p className="text-sm text-muted-foreground">
              {q.data.total} requests · page {q.data.page} · {q.data.pageSize} per page
            </p>
          </div>
          {q.data.items.length === 0 && <p className="mt-4">No requests on this page.</p>}
          <ul className="mt-4 grid gap-3">
            {q.data.items.map((row) => {
              const pastAim = Boolean(row.aimBy && Date.parse(row.aimBy) < Date.now());
              return (
                <li key={row.id} className="surface min-w-0 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="break-words font-medium">{row.reference}</h3>
                    {pastAim && <span className="pill pill-ochre">Past aim date</span>}
                  </div>
                  <p className="mt-1 text-sm">
                    {row.kind} · {row.status.replaceAll("_", " ")} · version {row.version} ·{" "}
                    {formatDateTime(row.createdAt)}
                  </p>
                  {row.aimBy && (
                    <p
                      className={
                        pastAim
                          ? "mt-1 text-sm font-medium text-[hsl(var(--ochre-foreground))]"
                          : "mt-1 text-sm"
                      }
                      data-testid="text-privacy-aim"
                    >
                      {pastAim
                        ? `Open past ${formatDay(row.aimBy)}, the date Valo aimed to finish it by.`
                        : `Valo aims to finish it by ${formatDay(row.aimBy)}.`}{" "}
                      That is Valo's own aim, not a time limit set by law.
                    </p>
                  )}
                  <p className="mt-3 whitespace-pre-wrap break-words text-sm">{row.message}</p>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm mt-3"
                    aria-pressed={selected?.id === row.id}
                    onClick={() => choose(row)}
                    disabled={mutation.isPending}
                  >
                    Open operations
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-4 flex flex-wrap gap-3" role="group" aria-label="Privacy queue pages">
            <button
              className="btn btn-ghost btn-sm"
              disabled={page === 1 || dirty || mutation.isPending}
              onClick={() => {
                setPage(page - 1);
                setSelected(null);
              }}
            >
              Previous
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={page * q.data.pageSize >= q.data.total || dirty || mutation.isPending}
              onClick={() => {
                setPage(page + 1);
                setSelected(null);
              }}
            >
              Next
            </button>
            <button
              className="btn btn-ghost btn-sm"
              disabled={dirty || mutation.isPending}
              onClick={() => q.refetch()}
            >
              Refresh queue
            </button>
          </div>
          {dirty && (
            <p className="mt-2 text-sm text-muted-foreground">
              Unsent operation details are preserved. Submit or explicitly discard them before changing pages
              or refreshing.
            </p>
          )}
        </>
      )}
      {selected && (
        <section className="surface mt-8 grid gap-4 p-5 sm:p-7" aria-labelledby="privacy-operation-heading">
          <h2 id="privacy-operation-heading" className="font-display break-words text-2xl">
            {selected.reference}
          </h2>
          {inspected.isLoading && <p role="status">Loading case history before enabling operations…</p>}
          {inspected.isError && <ErrorState error={inspected.error} onRetry={() => inspected.refetch()} />}
          {inspection && (
            <div className="grid gap-3 text-sm">
              <p>
                Expected version {inspection.request.version} ·{" "}
                {inspection.request.verifiedAt ? "Owner verified" : "Owner not verified"}
              </p>
              <p className="whitespace-pre-wrap break-words">{inspection.request.message}</p>
              <p>{inspection.request.resultScope}</p>
              {inspection.workspaceHeld && (
                <p className="rounded-xl bg-secondary p-3" data-testid="text-privacy-workspace-held">
                  This request's workspace is held. Valo's own deletion of its data has stopped, so its
                  erasure is not offered until another member of privacy staff releases the hold.
                </p>
              )}
              <ul className="grid gap-2" aria-label="Steps of this request" data-testid="list-privacy-steps">
                {inspection.steps.map((step) => (
                  <li key={step.system}>
                    <strong>
                      {privacyStepWords(step.system)}: {privacyStepStatusWords(step.status)}
                    </strong>
                    <p className="whitespace-pre-wrap break-words">{step.detail}</p>
                  </li>
                ))}
              </ul>
              <ol className="grid gap-2" aria-label="Case history">
                {inspection.events.map((e) => (
                  <li key={e.sequence}>
                    <strong>{e.action.replaceAll("_", " ")}</strong> · {formatDateTime(e.createdAt)}
                    <p className="whitespace-pre-wrap break-words">{e.reason}</p>
                  </li>
                ))}
              </ol>
              <ul className="grid gap-2" aria-label="Customer information">
                {inspection.messages.map((m) => (
                  <li key={m.id}>
                    <p className="text-xs">{formatDateTime(m.createdAt)}</p>
                    <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <label className="grid gap-2 text-sm">
            Operation
            <select
              className="field"
              value={activeAction ?? ""}
              onChange={(e) => {
                setAction(e.target.value as PrivacyStaffAction["action"]);
                setAck(false);
              }}
              disabled={mutation.isPending || !offered.length || inspected.isError}
              data-testid="select-privacy-action"
            >
              {!offered.length && <option value="">No operation currently available</option>}
              {offered.map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          {activeAction === "record_step" && (
            <div className="grid gap-3 text-sm">
              <label className="grid gap-2">
                Step
                <select
                  className="field"
                  value={system}
                  onChange={(e) => setSystem(e.target.value as PrivacyStaffActionSystem)}
                  disabled={mutation.isPending}
                  data-testid="select-privacy-step"
                >
                  {outsideSteps.map((name) => (
                    <option key={name} value={name}>
                      {privacyStepWords(name)}
                    </option>
                  ))}
                </select>
              </label>
              <fieldset className="grid gap-2">
                <legend>Outcome</legend>
                {outcomes.map((value) => (
                  <label key={value} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="privacy-step-outcome"
                      value={value}
                      checked={outcome === value}
                      onChange={() => setOutcome(value)}
                      disabled={mutation.isPending}
                      data-testid={`radio-privacy-outcome-${value}`}
                    />
                    {privacyStepStatusWords(value)}
                  </label>
                ))}
              </fieldset>
              <p className="rounded-xl bg-secondary p-3" data-testid="text-privacy-step-words">
                The person who asked reads what you write below as this step's outcome. Say what was done,
                where and when, or why it was not needed.
              </p>
            </div>
          )}
          {activeAction === "complete" && (
            <p className="rounded-xl bg-secondary p-3 text-sm" data-testid="text-privacy-complete">
              Marking it done tells the person who asked that their request is done. Nothing can change it
              after.
            </p>
          )}
          <label className="grid gap-2 text-sm">
            <span className="flex flex-wrap items-baseline justify-between gap-2">
              <span>
                {activeAction === "record_step"
                  ? "What was done, where and when"
                  : "Reason, scope and observed evidence"}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                At least 10 characters · {reason.trim().length}/10 min
              </span>
            </span>
            <textarea
              className="field min-h-28"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={10}
              maxLength={1000}
              disabled={mutation.isPending}
              data-testid="input-privacy-reason"
            />
          </label>
          {(activeAction === "start_erasure" || activeAction === "resume_erasure") && (
            <label className="flex min-h-11 items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                disabled={mutation.isPending}
              />
              <span>
                I acknowledge irreversible scoped deletion of synthetic application content, private exports,
                support/contact copies and privacy message/result bodies. Financial history, minimal case
                references and signed audit text are retained; managed identity, backups and external
                providers are not fulfilled.
              </span>
            </label>
          )}
          {activeAction === "record_correction" && (
            <>
              <label className="grid gap-2 text-sm">
                Actual corrected profile version ID
                <input
                  className="field"
                  value={profileVersionId}
                  onChange={(e) => setProfile(e.target.value)}
                  disabled={mutation.isPending}
                  autoComplete="off"
                />
              </label>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={ack}
                  onChange={(e) => setAck(e.target.checked)}
                  disabled={mutation.isPending}
                />
                <span>
                  I checked the specified current profile revision and scope. This does not claim that
                  sign-in-provider or other-system corrections are complete.
                </span>
              </label>
            </>
          )}
          <p className="rounded-xl bg-secondary p-3 text-sm">
            Content erasure is development-only and accepts explicitly synthetic workspaces. Resume advances a
            bounded batch and records actual system outcomes. A partial result is not complete account
            deletion. Production deletion and external-provider handling remain disabled.
          </p>
          {mutation.isError && <ErrorState title="Action could not be saved" error={mutation.error} />}
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={submit}
              disabled={
                !activeAction ||
                !inspection ||
                inspected.isError ||
                reason.trim().length < 10 ||
                mutation.isPending ||
                (activeAction === "record_correction" && (!profileVersionId.trim() || !ack)) ||
                ((activeAction === "start_erasure" || activeAction === "resume_erasure") && !ack)
              }
            >
              {mutation.isPending ? "Processing…" : "Apply recorded operation"}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={mutation.isPending}
              onClick={clear}
            >
              Discard unsent details
            </button>
          </div>
          {detail && (
            <div role="status" className="grid gap-3">
              <p className="text-sm">
                <strong>{detail.request.status.replaceAll("_", " ")}</strong>: {detail.request.resultScope}
              </p>
              <ul className="grid gap-2 text-sm">
                {detail.steps.map((s) => (
                  <li key={s.system}>
                    <strong>
                      {privacyStepWords(s.system)}: {s.status.replaceAll("_", " ")}
                    </strong>
                    <p className="whitespace-pre-wrap break-words">{s.detail}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      <PrivacyHolds
        draft={holdDraft}
        onDraft={setHoldDraft}
        openedWorkspace={inspection?.request.workspaceId ?? null}
        onChanged={() => (selected ? inspected.refetch() : Promise.resolve())}
      />
      <dialog
        ref={dialog}
        className="max-w-md rounded-2xl border border-border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/40"
        aria-labelledby="privacy-leave-heading"
        onCancel={(e) => {
          e.preventDefault();
          nav.stay();
        }}
      >
        <h2 id="privacy-leave-heading" className="font-display text-2xl">
          Leave an unsent operation?
        </h2>
        <p className="mt-3 text-sm">
          Leaving does not send or approve this operation. Review and submit it here, or explicitly discard
          its unsent details.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button className="btn btn-primary btn-sm" onClick={nav.stay} autoFocus>
            Stay and review
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              clear();
              setHoldDraft(emptyHoldDraft);
              nav.proceed();
            }}
          >
            Discard and leave
          </button>
        </div>
      </dialog>
    </div>
  );
}
