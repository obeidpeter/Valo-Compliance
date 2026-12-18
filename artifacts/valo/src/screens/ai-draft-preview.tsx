import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  FileCheck2,
  FilePenLine,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import {
  ApiError,
  useGetCustomerAIDraft,
  useAcceptCustomerAIDraft,
  useCreateDocument,
  useGetWorkspace,
  useStartFormDocument,
  getGetCustomerAIDraftQueryKey,
  getListCustomerAIDraftsQueryKey,
  getListDocumentsQueryKey,
  getGetWorkspaceQueryKey,
  type BusinessDocument,
  type CanonicalDocument,
  type FinancialInput,
} from "@workspace/api-client-react";
import { synchronizeFinancialBlocks } from "@workspace/valo-core/money";
import { Meta, Shell, STATUS, TASK_LABEL } from "@/components/ai-draft-shared";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DocPreview } from "@/components/document-preview";
import { FinancialFields, FINANCIAL_BLOCK_IDS } from "@/components/financial-fields";
import { ErrorState, Notice, Skel } from "@/components/states";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { useCopiedFlag } from "@/hooks/use-copied-flag";
import { aiPreviewGuidedTemplate, aiPreviewToGuidedForm } from "@/lib/ai-sales-import";
import { describeError } from "@/lib/describe-error";
import { followUpQuestions } from "@/lib/draft-follow-up";
import { lagosToday } from "@/lib/format";
import { live } from "@/lib/query-options";
import { formatDocumentPlainText } from "@/lib/guided-prefill";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { cn } from "@/lib/utils";

export function AIDraftPreview({ id }: { id: string }) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const q = useGetCustomerAIDraft(id, {
    query: {
      enabled: !!id,
      queryKey: getGetCustomerAIDraftQueryKey(id),
      ...live,
      refetchInterval: (query) => (query.state.data?.status === "running" ? 2500 : false),
    },
  });
  const accept = useAcceptCustomerAIDraft();
  const ws = useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey() } });
  const startForm = useStartFormDocument();
  const createFallback = useCreateDocument();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState<CanonicalDocument | null>(null);
  const [finValid, setFinValid] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [viewMode, setViewMode] = useState<"edit" | "preview">("edit");
  const [copiedText, markCopiedText] = useCopiedFlag();
  const [copyError, setCopyError] = useState("");
  const [guidedError, setGuidedError] = useState("");
  const [initFor, setInitFor] = useState<string | null>(null);
  const [slowRun, setSlowRun] = useState(false);
  const leavingRef = useRef(false);

  const p = q.data;
  useEffect(() => {
    if (p?.status !== "running") {
      setSlowRun(false);
      return;
    }
    const timer = setTimeout(() => setSlowRun(true), 20_000);
    return () => clearTimeout(timer);
  }, [p?.status]);
  // Initialise editable copy once per preview hash; refetch/polling never replaces edits.
  useEffect(() => {
    if (p && p.status !== "running" && initFor !== p.previewHash) {
      setInitFor(p.previewHash);
      setTitle(p.title);
      setContent(p.content);
    }
  }, [p, initFor]);

  const initialContentJson = useMemo(() => (p ? JSON.stringify(p.content) : ""), [p]);
  const hasUnsavedEdits = Boolean(
    p &&
    p.status !== "running" &&
    p.status !== "unsupported" &&
    !p.acceptedDocumentId &&
    (accept.isPending ||
      (initFor === p.previewHash &&
        (title !== p.title || (content !== null && JSON.stringify(content) !== initialContentJson)))),
  );
  const navigation = useUnsavedNavigation(() => !leavingRef.current && hasUnsavedEdits);

  const narrative = useMemo(
    () => content?.blocks.filter((b) => !FINANCIAL_BLOCK_IDS.includes(b.id)) ?? [],
    [content],
  );

  if (q.isLoading)
    return (
      <Shell>
        <Skel className="h-10 w-72" />
        <Skel className="mt-6 h-96" />
      </Shell>
    );
  if (q.isError || !p)
    return (
      <Shell>
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      </Shell>
    );

  const s = STATUS[p.status];
  const canAccept = p.status !== "running" && p.status !== "unsupported" && !p.acceptedDocumentId;
  const guidedTarget = aiPreviewGuidedTemplate(p.task);
  const guidedBusy = startForm.isPending || createFallback.isPending;
  const accErr = accept.error ? describeError(accept.error) : null;

  function setFin(fi: FinancialInput | null) {
    setFinValid(!!fi);
    if (fi)
      setContent((c) =>
        c ? (synchronizeFinancialBlocks({ ...c, financialInput: fi }) as CanonicalDocument) : c,
      );
  }

  function openCreatedGuided(doc: BusinessDocument) {
    void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
    leavingRef.current = true;
    setLocation("/workspace/documents/" + doc.id);
  }

  function continueInGuidedForm() {
    if (!p || !content || !guidedTarget || guidedBusy) return;
    setGuidedError("");
    const converted = aiPreviewToGuidedForm(
      p.task,
      title.trim() || TASK_LABEL[p.task],
      content,
      lagosToday(),
      ws.data?.stationery,
    );
    if (!converted) return;
    const runFallback = () => {
      createFallback.mutate(
        { data: converted.fallbackDocument },
        {
          onSuccess: openCreatedGuided,
          onError: (err) => setGuidedError(describeError(err).message),
        },
      );
    };
    if (!converted.formAnswers) {
      runFallback();
      return;
    }
    const savedStyle = ws.data?.stationery ? { ...ws.data.stationery, signatory: "" } : undefined;
    startForm.mutate(
      {
        data: {
          templateId: converted.templateId,
          title: converted.title,
          formAnswers: converted.formAnswers,
          ...(savedStyle ? { stationery: savedStyle } : {}),
        },
      },
      {
        onSuccess: openCreatedGuided,
        onError: (err) => {
          if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
            startForm.reset();
            runFallback();
          } else {
            setGuidedError(describeError(err).message);
          }
        },
      },
    );
  }

  function save() {
    if (!content || !confirm || !title.trim() || !finValid) return;
    accept.mutate(
      { id, data: { title: title.trim().slice(0, 160), content, confirmBusinessDraft: true } },
      {
        onSuccess: (doc) => {
          void qc.invalidateQueries({ queryKey: getGetCustomerAIDraftQueryKey(id) });
          void qc.invalidateQueries({ queryKey: getListCustomerAIDraftsQueryKey() });
          void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
          void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
          leavingRef.current = true;
          setLocation("/workspace/documents/" + doc.id);
        },
      },
    );
  }

  return (
    <Shell>
      <Breadcrumbs
        className="mb-5"
        items={[
          { label: "Home", href: "/workspace" },
          { label: "Drafting assistant", href: "/workspace/ai" },
          { label: title.trim() || TASK_LABEL[p.task] },
        ]}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className={"pill " + s.tone} data-testid="status-ai-preview">
          {p.status === "running" && <Loader2 className="h-3 w-3 animate-spin" />}
          <span className="dot" />
          {s.label}
        </span>
        <span className="pill pill-ink">{TASK_LABEL[p.task]}</span>
        <span className="pill pill-ink">Private preview</span>
      </div>
      <p className="mt-3 max-w-2xl text-muted-foreground" data-testid="text-ai-status">
        {s.text}
      </p>

      {p.status === "manual_fallback" && (
        <Notice className="mt-4" title="AI did not complete">
          No AI result is being shown. You can still review and save this manual draft.
        </Notice>
      )}

      {p.acceptedDocumentId && (
        <Notice className="mt-4" tone="forest" title="Already saved to your documents">
          <Link
            href={"/workspace/documents/" + p.acceptedDocumentId}
            className="btn btn-primary btn-sm mt-2"
            data-testid="link-accepted-document"
          >
            <FileCheck2 className="h-4 w-4" />
            Open the document
          </Link>
        </Notice>
      )}

      {p.status === "running" ? (
        <div
          className="surface mt-8 grid max-w-2xl gap-4 p-6"
          aria-live="polite"
          data-testid="panel-ai-running"
        >
          <div className="flex items-start gap-3">
            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
            <div>
              <p className="font-medium">Organising your notes into a draft preview…</p>
              <p className="mt-1 text-sm text-muted-foreground">
                This usually takes a few seconds and updates automatically. Your numbers and names are kept as
                you entered them.
              </p>
              {slowRun && (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                  Taking a little longer than usual. You can select Check now, or return to your inputs to
                  build the draft manually without waiting.
                </p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void q.refetch()}>
              <RefreshCw className={cn("h-3.5 w-3.5", q.isFetching && "animate-spin")} aria-hidden="true" />
              Check now
            </button>
            <Link
              href={"/workspace/ai?from=" + encodeURIComponent(p.id)}
              className="btn btn-secondary btn-sm"
            >
              Return to inputs or build manually
            </Link>
          </div>
        </div>
      ) : (
        <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_19rem]">
          <div className="grid min-w-0 gap-6">
            {p.missingFields.length > 0 && (
              <div
                className="rounded-2xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] p-5"
                data-testid="list-missing"
              >
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4" />
                  Still needed from you
                </p>
                <ul className="mt-2 grid gap-1 text-sm">
                  {followUpQuestions(p.missingFields).map((question) => (
                    <li key={question}>{question}</li>
                  ))}
                </ul>
                {p.status === "needs_information" && (
                  <Link
                    href={"/workspace/ai?from=" + encodeURIComponent(p.id)}
                    className="btn btn-primary btn-sm mt-3"
                    data-testid="link-answer-follow-up"
                  >
                    Answer these and ask again
                  </Link>
                )}
              </div>
            )}
            {content && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div
                    role="group"
                    aria-label="Draft preview view"
                    className="inline-flex rounded-full border border-border bg-card p-1"
                    data-testid="toggle-ai-preview-mode"
                  >
                    <button
                      type="button"
                      aria-pressed={viewMode === "edit"}
                      onClick={() => setViewMode("edit")}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-8 sm:px-3.5 sm:py-1",
                        viewMode === "edit"
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      data-testid="button-ai-view-edit"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit fields
                    </button>
                    <button
                      type="button"
                      aria-pressed={viewMode === "preview"}
                      onClick={() => setViewMode("preview")}
                      className={cn(
                        "inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-8 sm:px-3.5 sm:py-1",
                        viewMode === "preview"
                          ? "bg-foreground text-background"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                      data-testid="button-ai-view-preview"
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Formatted preview
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={async () => {
                      setCopyError("");
                      const plain = formatDocumentPlainText(
                        title.trim() || TASK_LABEL[p.task],
                        content,
                        null,
                      );
                      try {
                        await navigator.clipboard.writeText(plain);
                        markCopiedText();
                      } catch {
                        setCopyError("Could not copy automatically on this browser.");
                      }
                    }}
                    data-testid="button-ai-copy-text"
                  >
                    {copiedText ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    {copiedText ? "Copied text" : "Copy text"}
                  </button>
                </div>
                {copyError && (
                  <p role="alert" className="text-sm text-destructive">
                    {copyError}
                  </p>
                )}
                {viewMode === "preview" && (
                  <DocPreview title={title.trim() || TASK_LABEL[p.task]} content={content} revision={null} />
                )}
                <div className={cn("grid gap-6", viewMode === "preview" && "hidden")}>
                  <div>
                    <label className="label" htmlFor="ai-title">
                      Title
                    </label>
                    <input
                      id="ai-title"
                      className="field font-display !text-xl"
                      maxLength={160}
                      value={title}
                      aria-invalid={!title.trim()}
                      disabled={!canAccept}
                      onChange={(e) => setTitle(e.target.value)}
                      data-testid="input-ai-title"
                    />
                  </div>
                  <div className="surface grid gap-4 p-5 sm:p-7">
                    <p className="eyebrow">Key details (inserted as you typed them)</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {(
                        ["issuerName", "recipientName", "documentNumber", "issueDate", "dueDate"] as const
                      ).map((k) => (
                        <div key={k}>
                          <label className="label !text-xs" htmlFor={"ai-f-" + k}>
                            {
                              {
                                issuerName: "From",
                                recipientName: "To",
                                documentNumber: "Reference",
                                issueDate: "Issue date",
                                dueDate: "Due date",
                              }[k]
                            }
                          </label>
                          <input
                            id={"ai-f-" + k}
                            type={k.endsWith("Date") ? "date" : "text"}
                            className="field"
                            disabled={!canAccept}
                            value={content.fields[k]}
                            onChange={(e) =>
                              setContent({
                                ...content,
                                fields: { ...content.fields, [k]: e.target.value },
                              })
                            }
                            data-testid={"input-ai-field-" + k}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="surface grid gap-3 p-5 sm:p-7">
                    <p className="eyebrow">Narrative</p>
                    {narrative.map((b, i) => (
                      <textarea
                        key={b.id}
                        aria-label={"Section " + (i + 1)}
                        rows={Math.min(10, Math.max(3, b.text.split("\n").length + 1))}
                        className="field"
                        maxLength={8000}
                        disabled={!canAccept}
                        value={b.text}
                        onChange={(e) =>
                          setContent({
                            ...content,
                            blocks: content.blocks.map((x) =>
                              x.id === b.id ? { ...x, text: e.target.value } : x,
                            ),
                          })
                        }
                        data-testid={"input-ai-block-" + i}
                      />
                    ))}
                  </div>
                  {content.financialInput && (
                    <div className="surface p-5 sm:p-7">
                      <p className="eyebrow mb-4">Financial details</p>
                      {canAccept ? (
                        <FinancialFields
                          key={p.previewHash}
                          idPrefix="preview"
                          value={content.financialInput}
                          forceShowErrors
                          onChange={setFin}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          Edit financial details in the saved draft.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>

          <aside className="grid h-fit gap-4 lg:sticky lg:top-24">
            {canAccept && (
              <div className="surface p-5" data-testid="panel-accept">
                <p className="eyebrow">Save to your documents</p>
                <label className="mt-3 flex cursor-pointer items-start gap-3 text-sm">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-primary"
                    checked={confirm}
                    onChange={(e) => setConfirm(e.target.checked)}
                    data-testid="checkbox-confirm-draft"
                  />
                  <span>
                    I reviewed this. It is my own document, not legal, tax or accounting advice, and not
                    approved by anyone.
                  </span>
                </label>
                {!title.trim() && <p className="hint !text-destructive">Add a title above before saving.</p>}
                {!finValid && <p className="hint !text-destructive">Fix the financial details first.</p>}
                {title.trim() && finValid && !confirm && (
                  <p className="hint">Tick the review box above to enable saving.</p>
                )}
                {accErr && (
                  <p
                    role="alert"
                    className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
                    data-testid="status-accept-error"
                  >
                    {accErr.message} Your edits are still here.
                  </p>
                )}
                <button
                  type="button"
                  className="btn btn-primary mt-4 w-full"
                  disabled={!confirm || !title.trim() || !finValid || accept.isPending}
                  onClick={save}
                  data-testid="button-accept-draft"
                >
                  {accept.isPending ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <FileCheck2 className="h-4 w-4" />
                  )}
                  Save to my documents
                </button>
              </div>
            )}
            {p.status !== "unsupported" && (
              <div className="surface grid gap-2 p-5" data-testid="panel-ai-next-actions">
                <p className="eyebrow">Other options</p>
                <Link
                  href={"/workspace/ai?from=" + encodeURIComponent(p.id)}
                  className="btn btn-ghost btn-sm w-full"
                  data-testid="link-revise-inputs"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Revise inputs / switch tone
                </Link>
                {guidedTarget && content && (
                  <>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm w-full"
                      disabled={guidedBusy}
                      onClick={continueInGuidedForm}
                      data-testid="button-continue-guided-form"
                    >
                      {guidedBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <FilePenLine className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      Continue in guided form
                    </button>
                    <p className="text-xs text-muted-foreground">
                      Carries your fields and amounts into a structured guided form for a clean finished Word
                      or PDF file.
                    </p>
                  </>
                )}
                {guidedError && (
                  <p role="alert" className="text-xs text-destructive" data-testid="status-guided-error">
                    {guidedError}
                  </p>
                )}
              </div>
            )}
            {p.status === "unsupported" && (
              // Where to go instead (AI-001): Valo's published documents and the official bodies the
              // guidance page lists. The server's own sentence below says which suits the request.
              <div className="grid gap-2" data-testid="unsupported-where-to-go">
                <Link href="/library" className="btn btn-ghost w-full" data-testid="link-unsupported-library">
                  Browse Valo's documents
                </Link>
                <Link
                  href="/compliance"
                  className="btn btn-ghost w-full"
                  data-testid="link-unsupported-official-bodies"
                >
                  Official bodies to check with
                </Link>
                <Link href="/workspace/ai" className="btn btn-ghost w-full" data-testid="link-new-request">
                  Start a new request
                </Link>
              </div>
            )}
            {p.limitations.length > 0 && (
              <div className="surface p-5">
                <p className="eyebrow">Limitations</p>
                <ul className="mt-2 grid gap-2 text-sm leading-relaxed">
                  {p.limitations.map((l) => (
                    <li key={l} className="border-l-2 border-border pl-3">
                      {l}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <details className="surface p-5 text-xs" data-testid="card-ai-meta">
              <summary className="eyebrow cursor-pointer py-1">Run record &amp; technical details</summary>
              <dl className="mt-3 grid gap-1.5">
                <Meta k="Recorded model" v={p.modelUsed ?? "No model completion recorded"} />
                <Meta
                  k="Outbound attempts"
                  v={p.providerCalls === null ? "Unconfirmed after interruption" : String(p.providerCalls)}
                />
                <Meta k="Input hash" v={p.inputHash.slice(0, 16)} />
                <Meta k="Preview hash" v={p.previewHash.slice(0, 16)} />
              </dl>
              <button
                type="button"
                className="mt-3 inline-flex min-h-9 items-center gap-1 text-muted-foreground hover:text-foreground"
                onClick={() => q.refetch()}
                data-testid="button-refresh-preview"
              >
                <RefreshCw className={cn("h-3 w-3", q.isFetching && "animate-spin")} aria-hidden="true" />
                Refresh status
              </button>
            </details>
            <p className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Valo does not publish templates or legal guidance, prove payments, or decide tax rates or
              obligations.
            </p>
          </aside>
        </div>
      )}
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={accept.isPending}
        onDiscard={navigation.proceed}
        onStay={navigation.stay}
        description="You edited this preview without saving it to your documents. Stay here to review and save it, or leave and discard your edits."
      />
    </Shell>
  );
}
