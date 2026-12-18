import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  Clock,
  FilePenLine,
  FileSpreadsheet,
  Loader2,
  Plus,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import {
  useCreateCustomerAIDraft,
  useGetCustomerAIDraft,
  useListCustomerAIDrafts,
  useGetCustomerAIUsage,
  useGetSalesBook,
  useGetWorkspace,
  useCreateDocument,
  useListDocuments,
  getGetCustomerAIDraftQueryKey,
  getListCustomerAIDraftsQueryKey,
  getGetCustomerAIUsageQueryKey,
  getGetSalesBookQueryKey,
  getListDocumentsQueryKey,
  getGetWorkspaceQueryKey,
  CustomerAITask,
  CustomerAIInputTone,
  type CustomerAIInput,
  type CanonicalDocument,
  type FinancialInput,
} from "@workspace/api-client-react";
import { buildBusinessDraft, customerComposerNotes } from "@workspace/valo-core/customer-document";
import { paymentTotals, saleBalance } from "@workspace/valo-core/sales";
import { Section, STATUS, TASKS, TASK_LABEL, Text, UsageCard } from "@/components/ai-draft-shared";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { WorkspaceNav } from "@/components/workspace-nav";
import { FinancialFields, emptyFinancial } from "@/components/financial-fields";
import { Notice } from "@/components/states";
import { aiInputsFromSalesInvoice } from "@/lib/ai-sales-import";
import { describeError } from "@/lib/describe-error";
import { firstFollowUpTarget, followUpQuestions, reopenedRequest } from "@/lib/draft-follow-up";
import { live } from "@/lib/query-options";
import { addCalendarDays } from "@/lib/date-shortcuts";
import { formatDateTime, formatNaira, lagosToday } from "@/lib/format";
import { launchedSite } from "@/lib/launch";
import { savedBusinessName, uniqueSavedCustomerNames } from "@/lib/guided-prefill";
import { resolveIdempotencyKey, type IdempotencySlot } from "@/lib/idempotency";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { cn } from "@/lib/utils";

/* ------------------------------ Compose ------------------------------ */

export function AIDraftCompose() {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const usage = useGetCustomerAIUsage({ query: { queryKey: getGetCustomerAIUsageQueryKey(), ...live } });
  const recentDrafts = useListCustomerAIDrafts({
    query: { queryKey: getListCustomerAIDraftsQueryKey(), ...live },
  });
  const ws = useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey() } });
  const salesBook = useGetSalesBook({
    query: { enabled: !!ws.data?.hasBusinessRecords, queryKey: getGetSalesBookQueryKey(), ...live },
  });
  const savedDocs = useListDocuments({ query: { queryKey: getListDocumentsQueryKey() } });
  const create = useCreateCustomerAIDraft();
  const manual = useCreateDocument();
  const savedCustomers = useMemo(() => {
    const names = new Set(uniqueSavedCustomerNames(savedDocs.data ?? []));
    for (const c of salesBook.data?.contacts ?? []) {
      if (c.contactType !== "supplier" && c.name.trim()) names.add(c.name.trim());
    }
    return [...names].sort((a, b) => a.localeCompare(b, "en-NG"));
  }, [savedDocs.data, salesBook.data?.contacts]);
  const importableSales = useMemo(() => {
    const sales = salesBook.data?.sales ?? [];
    const totals = paymentTotals(salesBook.data?.payments ?? []);
    const today = lagosToday();
    return sales
      .filter((s) => s.status !== "void")
      .map((sale) => ({ sale, balance: saleBalance(sale, totals, today) }))
      .sort((a, b) => {
        const aRank = a.balance.overdue ? 0 : a.balance.balance > 0n ? 1 : 2;
        const bRank = b.balance.overdue ? 0 : b.balance.balance > 0n ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        return b.sale.issueDate.localeCompare(a.sale.issueDate);
      });
  }, [salesBook.data?.payments, salesBook.data?.sales]);
  const [selectedCustomer, setSelectedCustomer] = useState("");
  const [selectedSaleId, setSelectedSaleId] = useState("");
  const [showAllRecent, setShowAllRecent] = useState(false);

  const [task, setTask] = useState<CustomerAITask>("invoice");
  const [tone, setTone] = useState<CustomerAIInputTone>("neutral");
  const [fields, setFields] = useState({
    issuerName: "",
    recipientName: "",
    documentNumber: "",
    issueDate: "",
    dueDate: "",
  });
  const [prefilledIssuer, setPrefilledIssuer] = useState("");
  const prefilledRef = useRef(false);
  const issuerTouchedRef = useRef(false);
  const leavingRef = useRef(false);
  const [lines, setLines] = useState<{ text: string; send: boolean }[]>([{ text: "", send: true }]);
  const [fin, setFin] = useState<FinancialInput | null>(emptyFinancial("invoice"));
  const [finStart, setFinStart] = useState<FinancialInput>(emptyFinancial("invoice"));
  const [finDirty, setFinDirty] = useState(false);
  const [finKey, setFinKey] = useState(0);
  const [consent, setConsent] = useState(false);
  const [draftingInstruction, setDraftingInstruction] = useState("");
  const keyRef = useRef<IdempotencySlot>(null);
  const [touched, setTouched] = useState(false);
  const [manualErr, setManualErr] = useState<string | null>(null);
  const [slowDraft, setSlowDraft] = useState(false);

  useEffect(() => {
    if (!create.isPending) {
      setSlowDraft(false);
      return;
    }
    const timer = setTimeout(() => setSlowDraft(true), 15_000);
    return () => clearTimeout(timer);
  }, [create.isPending]);

  useEffect(() => {
    if (prefilledRef.current || !ws.isSuccess) return;
    prefilledRef.current = true;
    const business = savedBusinessName(ws.data?.profile) || ws.data?.stationery?.heading?.trim() || "";
    if (!business || issuerTouchedRef.current) return;
    setPrefilledIssuer(business);
    setFields((current) => (current.issuerName ? current : { ...current, issuerName: business }));
  }, [ws.isSuccess, ws.data?.profile, ws.data?.stationery?.heading]);

  // "Answer these and ask again" (AI-001): a draft that needs more opens the request again with what was
  // sent, says what is still needed, and puts the focus on the first of it. The notice is agreed to again.
  const fromDraft = new URLSearchParams(useSearch()).get("from") ?? "";
  const reopened = useGetCustomerAIDraft(fromDraft, {
    query: { enabled: !!fromDraft, queryKey: getGetCustomerAIDraftQueryKey(fromDraft), retry: false },
  });
  const [followUps, setFollowUps] = useState<string[]>([]);
  const reopenedIdRef = useRef<string | null>(null);
  useEffect(() => {
    const p = reopened.data;
    if (!fromDraft || !p || p.status === "running" || reopenedIdRef.current === fromDraft) return;
    reopenedIdRef.current = fromDraft;
    // The saved business name does not replace the name the reopened request was sent with.
    prefilledRef.current = true;
    const start = reopenedRequest(p);
    setTask(start.task);
    setFields(start.fields);
    setLines(start.lines);
    setSelectedSaleId("");
    const financial = start.financial ?? emptyFinancial(start.task);
    setFinStart(financial);
    setFin(financial);
    setFinDirty(false);
    setFinKey((k) => k + 1);
    keyRef.current = null;
    const questions = p.missingFields.length > 0 ? followUpQuestions(p.missingFields) : [];
    setFollowUps(questions);
    const target = p.missingFields.length > 0 ? firstFollowUpTarget(p.missingFields) : null;
    if (target) {
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(target);
        const field = el?.matches("input, select, textarea")
          ? el
          : el?.querySelector<HTMLElement>("input, select, textarea");
        el?.scrollIntoView({ block: "center" });
        field?.focus();
      });
    }
  }, [fromDraft, reopened.data]);

  const hasUnsavedWork =
    create.isPending ||
    manual.isPending ||
    fields.issuerName !== prefilledIssuer ||
    Boolean(
      fields.recipientName.trim() ||
      fields.documentNumber.trim() ||
      fields.issueDate ||
      fields.dueDate ||
      draftingInstruction.trim() ||
      lines.some((line) => line.text.trim()),
    ) ||
    finDirty;
  const navigation = useUnsavedNavigation(() => !leavingRef.current && hasUnsavedWork);

  function pickTask(t: CustomerAITask) {
    if (t === task) return;
    setTask(t);
    const selectedSale = selectedSaleId
      ? importableSales.find((item) => item.sale.id === selectedSaleId)?.sale
      : undefined;
    if (selectedSale) {
      const imported = aiInputsFromSalesInvoice(selectedSale, salesBook.data?.payments ?? [], t);
      setFields((current) => ({ ...current, ...imported.fields }));
      setLines(imported.lines);
      setFinStart(imported.financial);
      setFin(imported.financial);
      setFinDirty(true);
    } else {
      setFin(emptyFinancial(t));
      setFinStart(emptyFinancial(t));
      setFinDirty(false);
    }
    setFinKey((k) => k + 1);
    keyRef.current = null;
  }

  const selected = customerComposerNotes(lines, "ai");
  const lineTooLong = lines.some((l) => l.text.length > 1000);
  const problems: string[] = [];
  if (!fin) problems.push("Fix the amounts in Financial details.");
  if (lineTooLong) problems.push("Each note must be under 1,000 characters.");

  function buildFacts(): Omit<CustomerAIInput, "idempotencyKey"> | null {
    if (!fin) return null;
    return {
      task,
      tone,
      ...fields,
      issuerName: fields.issuerName.trim(),
      recipientName: fields.recipientName.trim(),
      documentNumber: fields.documentNumber.trim(),
      contextLines: selected.slice(0, 20),
      draftingInstruction,
      financialInput: { ...fin, kind: task },
      processingConsent: consent,
    };
  }

  function focusFirstComposeProblem(requireConsent: boolean): boolean {
    if (lineTooLong) {
      const idx = lines.findIndex((l) => l.text.length > 1000);
      const el = document.querySelector<HTMLElement>(`[data-testid="input-note-${idx >= 0 ? idx : 0}"]`);
      el?.scrollIntoView({ block: "center" });
      el?.focus();
      return true;
    }
    if (!fin) {
      const el = document.querySelector<HTMLElement>('[data-testid="section-ai-financial"]');
      el?.scrollIntoView({ block: "center" });
      const firstVisible = [...(el?.querySelectorAll<HTMLElement>("input, select, textarea") ?? [])].find(
        (node) => !node.closest("details:not([open])"),
      );
      firstVisible?.focus();
      return true;
    }
    if (requireConsent && !consent) {
      const el = document.querySelector<HTMLElement>('[data-testid="checkbox-ai-consent"]');
      el?.scrollIntoView({ block: "center" });
      el?.focus();
      return true;
    }
    return false;
  }

  function submitAI(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (focusFirstComposeProblem(true)) return;
    const facts = buildFacts();
    if (!facts || problems.length || !consent) return;
    const slot = resolveIdempotencyKey(keyRef.current, facts);
    keyRef.current = slot;
    create.mutate(
      { data: { ...facts, idempotencyKey: slot.key } },
      {
        onSuccess: (p) => {
          qc.setQueryData(getGetCustomerAIDraftQueryKey(p.id), p);
          void qc.invalidateQueries({ queryKey: getListCustomerAIDraftsQueryKey() });
          void qc.invalidateQueries({ queryKey: getGetCustomerAIUsageQueryKey() });
          keyRef.current = null;
          leavingRef.current = true;
          setLocation("/workspace/ai/" + p.id);
        },
        onSettled: () => void qc.invalidateQueries({ queryKey: getGetCustomerAIUsageQueryKey() }),
      },
    );
  }

  function submitManual() {
    setTouched(true);
    setManualErr(null);
    if (focusFirstComposeProblem(false)) return;
    const facts = buildFacts();
    if (!facts || problems.length) return;
    let draft: ReturnType<typeof buildBusinessDraft>;
    try {
      draft = buildBusinessDraft({ ...facts, contextLines: customerComposerNotes(lines, "manual") }, null);
    } catch (er) {
      setManualErr("These details could not be assembled: " + (er as Error).message);
      return;
    }
    manual.mutate(
      { data: { title: draft.title || TASK_LABEL[task], content: draft.content as CanonicalDocument } },
      {
        onSuccess: (doc) => {
          void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
          void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
          leavingRef.current = true;
          setLocation("/workspace/documents/" + doc.id);
        },
      },
    );
  }

  const u = usage.data;
  const aiBlocked = !!u && (!u.enabled || !u.globalAvailable || u.workspaceUsed >= u.workspaceDailyLimit);
  const aiErr = create.error ? describeError(create.error) : null;
  const manErr = manual.error ? describeError(manual.error) : null;

  return (
    <div className="mx-auto max-w-6xl px-5 py-12 lg:px-8">
      <WorkspaceNav />
      <header className="reveal max-w-3xl">
        <p className="eyebrow">Drafting assistant</p>
        <h1 className="font-display mt-2 text-4xl leading-[1.08] sm:text-5xl">
          Your facts, arranged. Nothing invented.
        </h1>
        <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
          The assistant only sorts the notes you give it and picks short connecting phrases. Names and amounts
          are placed exactly as you typed them, and totals are worked out to the exact kobo.
        </p>
      </header>

      {usage.data &&
        (() => {
          const remaining = Math.max(0, usage.data.workspaceDailyLimit - usage.data.workspaceUsed);
          const paused = !usage.data.enabled || !usage.data.globalAvailable;
          if (!paused && remaining > 2) return null;
          return (
            <Notice
              className="mt-6 lg:hidden"
              tone={paused || remaining <= 0 ? "ochre" : "ink"}
              title={
                paused
                  ? "AI drafting is paused right now"
                  : remaining <= 0
                    ? "Daily AI drafting limit reached"
                    : `${remaining} AI ${remaining === 1 ? "draft" : "drafts"} left today`
              }
            >
              {paused || remaining <= 0
                ? "You can still fill in your details below and use Build manually, no AI — or start a guided form."
                : "Your notes and amounts can always be turned into a manual draft without using AI."}
            </Notice>
          );
        })()}

      {fromDraft && reopened.isLoading && (
        <Notice className="mt-8" tone="ink" title="Loading your previous draft inputs…">
          Bringing back the details and notes from your earlier request.
        </Notice>
      )}
      {fromDraft && reopened.isError && (
        <Notice className="mt-8" tone="ochre" title="Earlier draft could not be loaded">
          {describeError(reopened.error).message} You can still start a fresh draft below.
        </Notice>
      )}

      {followUps.length > 0 && (
        <Notice className="mt-8" title="Still needed before you ask again">
          <ul className="mt-1 grid gap-1" data-testid="list-follow-up">
            {followUps.map((question) => (
              <li key={question}>{question}</li>
            ))}
          </ul>
        </Notice>
      )}

      <form onSubmit={submitAI} noValidate className="mt-10 grid gap-8 lg:grid-cols-[1fr_20rem]">
        <div className="grid min-w-0 gap-6">
          <Section n="1" title="What are you preparing?">
            <div role="radiogroup" aria-label="Document type" className="grid gap-2 sm:grid-cols-2">
              {TASKS.map((t) => (
                <label
                  key={t.id}
                  className={cn(
                    "cursor-pointer rounded-xl border p-4 transition-all has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                    task === t.id
                      ? "border-primary bg-accent/60 shadow-[var(--shadow-sm)]"
                      : "border-border hover:bg-secondary",
                  )}
                >
                  <input
                    type="radio"
                    name="task"
                    className="sr-only"
                    checked={task === t.id}
                    onChange={() => pickTask(t.id)}
                    data-testid={"radio-task-" + t.id}
                  />
                  <span className="flex items-center justify-between font-medium">
                    {t.label}
                    {task === t.id && <Check className="h-4 w-4 text-primary" />}
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">{t.blurb}</span>
                </label>
              ))}
            </div>
            <fieldset className="mt-5">
              <legend className="label">Tone</legend>
              <div className="inline-flex rounded-full border border-border bg-card p-1">
                {Object.values(CustomerAIInputTone).map((t) => (
                  <label
                    key={t}
                    className={cn(
                      "cursor-pointer rounded-full px-4 py-1.5 text-sm capitalize has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                      tone === t
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <input
                      type="radio"
                      name="tone"
                      className="sr-only"
                      checked={tone === t}
                      onChange={() => setTone(t)}
                      data-testid={"radio-tone-" + t}
                    />
                    {t}
                  </label>
                ))}
              </div>
            </fieldset>
          </Section>

          <Section
            n="2"
            title="Key details"
            hint="Inserted verbatim by the server. Not sent to the AI provider."
          >
            {(savedCustomers.length > 0 || importableSales.length > 0) && (
              <div
                className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-sidebar/40 px-3 py-2 text-xs"
                data-testid="bar-ai-reuse-customer"
              >
                {savedCustomers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <UserCheck className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <label htmlFor="ai-reuse-customer" className="font-medium">
                      Fill customer:
                    </label>
                    <select
                      id="ai-reuse-customer"
                      className="field min-h-11 w-full !py-1.5 text-base sm:!min-h-9 sm:!w-auto sm:text-sm"
                      value={selectedCustomer}
                      onChange={(e) => {
                        const name = e.target.value;
                        setSelectedCustomer(name);
                        if (name) setFields((current) => ({ ...current, recipientName: name }));
                      }}
                      data-testid="select-ai-reuse-customer"
                    >
                      <option value="">Choose a previous customer…</option>
                      {savedCustomers.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {importableSales.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                    <label htmlFor="ai-import-sale" className="font-medium">
                      Import from Sales and contacts:
                    </label>
                    <select
                      id="ai-import-sale"
                      className="field min-h-11 w-full !py-1.5 text-base sm:!min-h-9 sm:!w-auto sm:text-sm"
                      value={selectedSaleId}
                      onChange={(e) => {
                        const saleId = e.target.value;
                        setSelectedSaleId(saleId);
                        const entry = importableSales.find((item) => item.sale.id === saleId);
                        if (!entry) return;
                        const imported = aiInputsFromSalesInvoice(
                          entry.sale,
                          salesBook.data?.payments ?? [],
                          task,
                        );
                        setFields((current) => ({ ...current, ...imported.fields }));
                        setSelectedCustomer(imported.fields.recipientName);
                        setLines(imported.lines);
                        setFinStart(imported.financial);
                        setFin(imported.financial);
                        setFinDirty(true);
                        setFinKey((k) => k + 1);
                        keyRef.current = null;
                      }}
                      data-testid="select-ai-import-sale"
                    >
                      <option value="">Choose a sale or overdue invoice…</option>
                      {importableSales.map(({ sale, balance }) => (
                        <option key={sale.id} value={sale.id}>
                          {sale.reference} · {sale.customer}
                          {balance.balance > 0n
                            ? ` (${balance.overdue ? "overdue " : "bal "}${formatNaira(balance.balance)})`
                            : ` (${formatNaira(sale.totalKobo)})`}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Text
                id="issuerName"
                label="From (your business)"
                max={160}
                v={fields.issuerName}
                on={(v) => {
                  issuerTouchedRef.current = true;
                  setFields({ ...fields, issuerName: v });
                }}
              />
              <Text
                id="recipientName"
                label="To (customer)"
                max={160}
                v={fields.recipientName}
                on={(v) => setFields({ ...fields, recipientName: v })}
              />
              <Text
                id="documentNumber"
                label="Reference number"
                max={80}
                v={fields.documentNumber}
                on={(v) => setFields({ ...fields, documentNumber: v })}
              />
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Text
                    id="issueDate"
                    type="date"
                    label="Issue date"
                    v={fields.issueDate}
                    on={(v) => setFields({ ...fields, issueDate: v })}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      className="min-h-10 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:min-h-8"
                      onClick={() => setFields((current) => ({ ...current, issueDate: lagosToday() }))}
                      data-testid="button-ai-issue-today"
                    >
                      Today
                    </button>
                  </div>
                </div>
                <div>
                  <Text
                    id="dueDate"
                    type="date"
                    label="Due date"
                    v={fields.dueDate}
                    on={(v) => setFields({ ...fields, dueDate: v })}
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1.5" aria-label="Quick due date options">
                    {([7, 14, 30] as const).map((days) => (
                      <button
                        key={days}
                        type="button"
                        className="min-h-10 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground sm:min-h-8"
                        onClick={() =>
                          setFields((current) => ({
                            ...current,
                            dueDate: addCalendarDays(current.issueDate || lagosToday(), days),
                          }))
                        }
                        data-testid={"button-ai-due-plus-" + days}
                      >
                        +{days}d
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </Section>

          <Section
            n="3"
            title="Notes to organise"
            hint="One fact per note. Unticked notes are not sent or included in the AI preview. A manual draft keeps all your notes."
          >
            <p className="mb-2 text-xs font-medium text-muted-foreground">
              Tick each note you want to include in the AI request:
            </p>
            <ul className="grid gap-2">
              {lines.map((l, i) => (
                <li key={i} className="flex gap-2">
                  <label
                    className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-secondary/60"
                    title="Send this note to the AI provider"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-primary"
                      checked={l.send}
                      onChange={(e) =>
                        setLines(lines.map((x, j) => (j === i ? { ...x, send: e.target.checked } : x)))
                      }
                      aria-label={"Send note " + (i + 1) + " to AI"}
                      data-testid={"checkbox-note-" + i}
                    />
                  </label>
                  <div className="min-w-0 flex-1">
                    <textarea
                      rows={2}
                      className="field"
                      aria-label={"Note " + (i + 1)}
                      aria-invalid={l.text.length > 1000}
                      value={l.text}
                      placeholder={
                        i === 0
                          ? task === "business_proposal"
                            ? "e.g. Proposed scope, timeline, and deliverables for Q3"
                            : task === "payment_reminder"
                              ? "e.g. Invoice INV-104 was due on 10 March; kindly confirm payment status"
                              : task === "quotation"
                                ? "e.g. Supply and installation valid for 14 days; 50% deposit on approval"
                                : "e.g. Delivered 40 cartons on 3 March"
                          : ""
                      }
                      onChange={(e) =>
                        setLines(lines.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))
                      }
                      data-testid={"input-note-" + i}
                    />
                    {l.text.length > 0 && (
                      <p
                        className={cn(
                          "mt-1 text-right font-mono text-[0.7rem] tabular-nums",
                          l.text.length > 1000
                            ? "text-destructive"
                            : l.text.length > 850
                              ? "text-[hsl(var(--ochre-foreground))]"
                              : "text-muted-foreground",
                        )}
                      >
                        {l.text.length}/1000
                      </p>
                    )}
                  </div>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-ghost !px-2.5"
                      aria-label={"Remove note " + (i + 1)}
                      onClick={() => setLines(lines.filter((_, j) => j !== i))}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
            {lines.length < 20 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-3"
                onClick={() => setLines([...lines, { text: "", send: true }])}
                data-testid="button-add-note"
              >
                <Plus className="h-4 w-4" />
                Add note
              </button>
            )}
            <p className="hint">{selected.length} of 20 notes selected for the AI request.</p>
            <label className="mt-4 block">
              <span className="text-sm font-medium">Optional drafting instruction</span>
              <textarea
                className="field mt-2"
                rows={2}
                maxLength={1000}
                value={draftingInstruction}
                aria-describedby="drafting-instruction-help"
                onChange={(e) => setDraftingInstruction(e.target.value)}
                placeholder="For example, group the delivery notes under Scope."
              />
            </label>
            <p id="drafting-instruction-help" className="hint">
              This guides organisation only and is not copied into your document. Enter names, amounts and
              dates in their fields; put business content in the notes above.
            </p>
          </Section>

          <div data-testid="section-ai-financial">
            <Section
              n="4"
              title="Financial details"
              hint="Worked out by Valo to the exact kobo, never by the AI provider."
            >
              <FinancialFields
                key={task + finKey}
                idPrefix="ai"
                value={finStart}
                forceShowErrors={touched}
                onChange={setFin}
                onDirtyChange={setFinDirty}
              />
            </Section>
          </div>

          {touched && problems.length > 0 && (
            <ul role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
        </div>

        <aside className="grid h-fit gap-4 lg:sticky lg:top-24">
          <div className="order-2 lg:order-none">
            <UsageCard usage={usage} />
          </div>
          <div className="surface order-1 p-5 lg:order-none" data-testid="panel-ai-submit">
            <p className="eyebrow">What leaves Valo</p>
            <p className="mt-2 text-sm leading-relaxed">
              Only the document type, tone, optional drafting instruction and the notes you ticked, with
              obvious identifiers such as phone numbers and emails redacted first. Your profile, workspace and
              history are not sent.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {launchedSite()
                ? "Automatic redaction is incomplete. Read your notes before submitting and do not include passwords, bank PINs, or payment card details."
                : "Automatic redaction is incomplete. Read your notes and do not enter confidential or real customer data in this development build."}
            </p>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-sidebar p-3 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                data-testid="checkbox-ai-consent"
              />
              <span>
                I agree to these selected notes and the optional drafting instruction being processed by the
                AI provider.
              </span>
            </label>
            {touched && !consent && (
              <p className="hint !text-destructive">
                Consent is needed for the AI draft only. A manual draft does not need it.
              </p>
            )}
            <p className="mt-2 text-sm text-muted-foreground">
              Read{" "}
              <Link
                href="/privacy"
                className="font-medium text-primary underline underline-offset-2"
                data-testid="link-ai-privacy"
              >
                what Valo does with your data
              </Link>{" "}
              before you agree.
            </p>
            {aiErr && (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive"
                data-testid="status-ai-error"
              >
                {aiErr.kind === "unauthenticated" ? "Please sign in again." : aiErr.message} What you entered
                is still here.
                {aiErr.kind === "offline" || aiErr.kind === "server"
                  ? " Trying again asks for the same draft, not a second one."
                  : ""}
              </p>
            )}
            <button
              type="submit"
              className="btn btn-primary mt-4 w-full"
              disabled={create.isPending || aiBlocked || manual.isPending}
              data-testid="button-ai-draft"
            >
              {create.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {create.isPending ? "Organising your notes" : "Draft with AI"}
            </button>
            {slowDraft && create.isPending && (
              <p role="status" className="hint">
                Still organising your notes — this can take a moment on slower connections. You do not need to
                tap again.
              </p>
            )}
            {!fields.recipientName.trim() && !create.isPending && (
              <p className="hint">
                Tip: adding a customer name under Key details avoids an extra follow-up step.
              </p>
            )}
            {aiBlocked && (
              <p className="hint">AI drafting is not available right now. Use the manual draft below.</p>
            )}
            <div className="my-4 flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" />
              or
              <span className="h-px flex-1 bg-border" />
            </div>
            <button
              type="button"
              className="btn btn-ghost w-full"
              onClick={submitManual}
              disabled={manual.isPending || create.isPending}
              data-testid="button-manual-draft"
            >
              {manual.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <FilePenLine className="h-4 w-4" />
              )}
              Build manually, no AI
            </button>
            <p className="hint">
              Places all your notes in order as a document of your own. Nothing is sent to an AI provider.
            </p>
            {(manualErr || manErr) && (
              <p role="alert" className="mt-2 text-sm text-destructive" data-testid="status-manual-error">
                {manualErr ?? manErr?.message}
              </p>
            )}
          </div>
          {(recentDrafts.data?.length ?? 0) > 0 && (
            <section
              className="surface order-3 p-5 lg:order-none"
              aria-labelledby="recent-ai-runs-title"
              data-testid="card-ai-recent-runs"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 id="recent-ai-runs-title" className="eyebrow flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  Recent drafting runs
                </h2>
                <span className="font-mono text-xs text-muted-foreground">{recentDrafts.data!.length}</span>
              </div>
              <ul className="mt-3 grid gap-2">
                {(showAllRecent ? recentDrafts.data! : recentDrafts.data!.slice(0, 5)).map((run) => {
                  const st = STATUS[run.status];
                  return (
                    <li
                      key={run.id}
                      className="rounded-xl border border-border bg-sidebar/30 p-3 text-xs"
                      data-testid={"ai-recent-run-" + run.id}
                    >
                      <Link
                        href={"/workspace/ai/" + run.id}
                        className="block truncate font-medium text-foreground hover:text-primary hover:underline"
                      >
                        {run.title}
                      </Link>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <span className={"pill !px-2 !py-0.5 text-[0.68rem] " + st.tone}>{st.label}</span>
                        <span className="text-muted-foreground">{TASK_LABEL[run.task]}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[0.7rem] text-muted-foreground">
                        <span>{formatDateTime(run.updatedAt)}</span>
                        {run.acceptedDocumentId && (
                          <Link
                            href={"/workspace/documents/" + run.acceptedDocumentId}
                            className="font-medium text-primary underline underline-offset-2"
                          >
                            Open saved doc
                          </Link>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {recentDrafts.data!.length > 5 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm mt-2 w-full"
                  onClick={() => setShowAllRecent((open) => !open)}
                >
                  {showAllRecent ? "Show fewer" : `Show all ${recentDrafts.data!.length} runs`}
                </button>
              )}
            </section>
          )}
        </aside>
      </form>
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={create.isPending || manual.isPending}
        onDiscard={navigation.proceed}
        onStay={navigation.stay}
        description="You have unsaved notes or amounts on this page. Stay here to build your document, or leave and discard them."
      />
    </div>
  );
}
