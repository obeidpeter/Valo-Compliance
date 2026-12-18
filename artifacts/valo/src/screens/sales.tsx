import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  ApiError,
  useGetSalesBook,
  getGetSalesBookQueryKey,
  useChangeSalesBook,
  getGetSalesSummaryQueryKey,
  useCreateDocument,
  useStartFormDocument,
  useListFormTemplates,
  getListFormTemplatesQueryKey,
  useCreateTask,
  getListDocumentsQueryKey,
  useGetWorkspace,
  getGetWorkspaceQueryKey,
  type BusinessPayment,
  type BusinessSale,
  type SalesChange,
  type SalesBook,
} from "@workspace/api-client-react";
import { salesSummary } from "@workspace/valo-core/sales";
import { WorkspaceNav } from "@/components/workspace-nav";
import { ErrorState, Skel } from "@/components/states";
import { useAccountEpoch } from "@/components/account-epoch-context";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { formatDay, formatNaira, lagosToday } from "@/lib/format";
import { describeError } from "@/lib/describe-error";
import { launchedSite } from "@/lib/launch";
import {
  paymentReminderDraft,
  paymentReminderFormAnswers,
  salesDraft,
  salesFormAnswers,
} from "@/lib/sales-drafts";
import { refreshTaskViews } from "@/lib/task-queries";
import { SalesForm, type SalesDraftSnapshot, type SalesEdit } from "@/components/sales-forms";
import { Directory, SalesRecords, type EditSales } from "@/components/sales-records";
import { SalesExpenses } from "@/components/sales-expenses";
import { CustomerStatement } from "@/components/customer-statement";
import { SalesTotals } from "@/components/sales-overview";
import { StationeryEditor } from "@/components/stationery-editor";

const tabs = {
  sales: "Sales",
  expenses: "Expenses",
  people: "Contacts",
  items: "Items",
  statement: "Statements",
  letterhead: "Letterhead",
};
type View = keyof typeof tabs;
const MONTHS = [
  ["01", "January"],
  ["02", "February"],
  ["03", "March"],
  ["04", "April"],
  ["05", "May"],
  ["06", "June"],
  ["07", "July"],
  ["08", "August"],
  ["09", "September"],
  ["10", "October"],
  ["11", "November"],
  ["12", "December"],
] as const;

export default function SalesPage() {
  const qc = useQueryClient();
  const current = useAccountEpoch();
  const [, navigate] = useLocation();
  const searchStr = useSearch();
  const [salesFilter, setSalesFilter] = useState<"all" | "open" | "overdue">(() => {
    const v = new URLSearchParams(searchStr).get("view");
    return v === "overdue" ? "overdue" : v === "outstanding" ? "open" : "all";
  });
  const [view, setView] = useState<View>(() => {
    const tab = new URLSearchParams(searchStr).get("tab");
    return tab && tab in tabs ? (tab as View) : "sales";
  });
  const [savedSaleSnapshot, setSavedSaleSnapshot] = useState<SalesDraftSnapshot | null>(null);
  const [customer, setCustomer] = useState("");
  const [resumeRecord, setResumeRecord] = useState("");
  const today = lagosToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [edit, setEdit] = useState<SalesEdit | null>(null);
  const [discard, askDiscard] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [uncertainSave, setUncertainSave] = useState(false);
  const [pendingLink, setPendingLink] = useState<{ documentId: string; id: string } | null>(null);
  const leaving = useRef(false);
  const formRef = useRef<HTMLDivElement>(null);
  const messages = useRef<HTMLDivElement>(null);
  const sales = useGetSalesBook({
    query: {
      queryKey: getGetSalesBookQueryKey(),
      refetchOnWindowFocus: !edit,
      refetchOnReconnect: !edit,
      staleTime: 0,
    },
  });
  const workspace = useGetWorkspace({ query: { queryKey: getGetWorkspaceQueryKey() } });
  const formTemplates = useListFormTemplates({
    query: { queryKey: getListFormTemplatesQueryKey(), staleTime: 60_000 },
  });
  const change = useChangeSalesBook();
  const doc = useCreateDocument();
  const startForm = useStartFormDocument();
  const createTask = useCreateTask();
  const busy = change.isPending || doc.isPending || startForm.isPending || createTask.isPending;
  const busyLabel = change.isPending
    ? "Saving sales record…"
    : createTask.isPending
      ? "Adding follow-up task…"
      : "Creating editable document…";
  const navigation = useUnsavedNavigation(() => !leaving.current && (dirty || busy));
  const book = sales.data;

  useEffect(() => {
    const params = new URLSearchParams(searchStr);
    const v = params.get("view");
    const nextFilter: "all" | "open" | "overdue" =
      v === "overdue" ? "overdue" : v === "outstanding" ? "open" : "all";
    setSalesFilter(nextFilter);
    const tab = params.get("tab");
    if (tab && tab in tabs) setView(tab as View);
    else if (nextFilter !== "all") setView("sales");
  }, [searchStr]);

  const linked = Boolean(
    pendingLink &&
    book &&
    [...book.sales, ...book.payments].some((p) => p.documentId === pendingLink.documentId),
  );
  useEffect(() => {
    if (!linked) return;
    setPendingLink(null);
    setError("");
    setNotice("The saved draft is linked to this record.");
  }, [linked]);

  const years = useMemo(() => {
    const currentYear = Number(today.slice(0, 4));
    let earliest = currentYear - 4;
    if (book) {
      for (const s of book.sales) {
        const y = Number(s.issueDate.slice(0, 4));
        if (Number.isFinite(y) && y < earliest) earliest = y;
      }
      for (const p of book.payments) {
        const y = Number(p.paidOn.slice(0, 4));
        if (Number.isFinite(y) && y < earliest) earliest = y;
      }
      for (const e of book.expenses ?? []) {
        const y = Number(e.date.slice(0, 4));
        if (Number.isFinite(y) && y < earliest) earliest = y;
      }
    }
    const list: string[] = [];
    for (let y = currentYear; y >= earliest; y--) list.push(String(y));
    return list;
  }, [book, today]);

  if (!book)
    return (
      <div className="mx-auto max-w-5xl px-5 py-10">
        <WorkspaceNav />
        {sales.isError ? (
          <ErrorState error={sales.error} onRetry={() => sales.refetch()} />
        ) : (
          <div className="grid gap-4" role="status" aria-label="Loading sales and contacts">
            <Skel className="h-12 w-64" />
            <Skel className="h-32" />
            <Skel className="h-48" />
          </div>
        )}
      </div>
    );
  const issuer = workspace.data?.profile?.businessName?.trim() || book.stationery?.heading?.trim() || "";
  const numbers = salesSummary(book, today, month);
  const [selectedYear, selectedMonth] = month.split("-") as [string, string];
  const currentYear = today.slice(0, 4);
  const currentMonth = today.slice(5, 7);
  const additiveEdit = Boolean(
    edit &&
    !edit.id &&
    (edit.operation === "new_quote" ||
      edit.operation === "new_invoice" ||
      edit.operation === "add_expense" ||
      edit.operation === "save_contact" ||
      edit.operation === "save_item"),
  );
  const staleEdit = Boolean(edit && edit.revision !== book.revision && !additiveEdit);
  const refreshedAdditive = Boolean(edit && edit.revision !== book.revision && additiveEdit);

  function clearOutstandingQuery() {
    setSalesFilter("all");
    const params = new URLSearchParams(searchStr);
    if (params.has("view") || params.has("tab")) {
      navigate("/workspace/sales", { replace: true });
    }
  }
  function focusArea(location: "form" | "messages") {
    requestAnimationFrame(() => {
      const area = (location === "form" ? formRef : messages).current;
      area?.focus({ preventScroll: true });
      area?.scrollIntoView({ block: location === "form" ? "start" : "nearest" });
    });
  }
  function dismiss(record = "") {
    if (edit?.operation === "save_contact" && edit.resume && savedSaleSnapshot && book) {
      const snapshot = savedSaleSnapshot;
      setSavedSaleSnapshot(null);
      setDirty(true);
      setEdit({ operation: edit.resume, revision: book.revision, draftSnapshot: snapshot });
      askDiscard(false);
      setError("");
      setNotice("Returned to your unsaved draft.");
      focusArea("form");
      return;
    }
    setSavedSaleSnapshot(null);
    setDirty(false);
    setEdit(null);
    askDiscard(false);
    setUncertainSave(false);
    setError("");
    setNotice("");
    setResumeRecord(record);
    if (!record) focusArea("messages");
  }
  const start: EditSales = (operation, id) => {
    if (!book || busy) return;
    setError("");
    setNotice("");
    if (
      (operation === "new_invoice" || operation === "new_quote") &&
      !book.contacts.some((c) => !c.archived && c.contactType !== "supplier")
    ) {
      setNotice(
        "Save a customer first. Your " +
          (operation === "new_quote" ? "quotation" : "invoice") +
          " will open next.",
      );
      setEdit({ operation: "save_contact", revision: book.revision, resume: operation });
      focusArea("form");
      return;
    }
    setEdit({ operation, revision: book.revision, ...(id ? { id } : {}) });
    focusArea("form");
  };
  function sync(next: SalesBook) {
    qc.setQueryData(getGetSalesBookQueryKey(), next);
    void qc.invalidateQueries({ queryKey: getGetSalesSummaryQueryKey() });
    void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
  }
  async function write(input: SalesChange) {
    if (!book || busy || staleEdit) return;
    if (uncertainSave && additiveEdit) {
      setError(
        "The previous save did not confirm whether it went through. Select Refresh records first so you do not save a duplicate entry.",
      );
      focusArea("messages");
      return;
    }
    setError("");
    const payload =
      additiveEdit && edit && edit.revision !== book.revision
        ? { ...input, expectedRevision: book.revision }
        : input;
    try {
      const next = await change.mutateAsync({ data: payload });
      if (!current()) return;
      setUncertainSave(false);
      sync(next);
      if (payload.operation === "save_contact" && edit?.resume && payload.contactType !== "supplier") {
        const addedContactId = next.contacts.at(-1)?.id;
        const snapshot = savedSaleSnapshot;
        setSavedSaleSnapshot(null);
        setDirty(Boolean(snapshot));
        setNotice(
          snapshot
            ? "Customer saved and selected. Your line items were kept."
            : "Customer saved. Add the items for this sale.",
        );
        setEdit({
          operation: edit.resume,
          revision: next.revision,
          ...(addedContactId ? { defaultCustomerId: addedContactId } : {}),
          ...(snapshot ? { draftSnapshot: snapshot } : {}),
        });
        focusArea("form");
        return;
      }
      const created =
        payload.operation === "new_invoice" ||
        payload.operation === "new_quote" ||
        payload.operation === "invoice_quote";
      const record = created
        ? next.sales.at(-1)?.id
        : payload.operation === "reverse"
          ? next.payments.find((p) => p.id === payload.id)?.invoiceId
          : next.sales.find((s) => s.id === payload.id)?.id;
      dismiss(record);
      setNotice(
        payload.operation === "payment"
          ? payload.amountKobo === "0"
            ? "WHT credit recorded in the invoice’s payment history. No receipt was issued."
            : "Payment recorded. The receipt is in the invoice’s payment history."
          : payload.operation === "save_contact"
            ? "Contact saved. You can use it in a new document."
            : payload.operation === "add_expense"
              ? "Expense recorded."
              : payload.operation === "void_expense"
                ? "Expense voided and removed from totals."
                : payload.operation === "edit_sale"
                  ? payload.documentId
                    ? "Draft changes saved. The previous document was unlinked and remains in Documents."
                    : "Draft changes saved."
                  : "Saved to your sales records.",
      );
      if (payload.operation === "save_item") setView("items");
      else if (payload.operation === "add_expense" || payload.operation === "void_expense")
        setView("expenses");
      else if (
        payload.operation !== "archive" &&
        payload.operation !== "restore" &&
        payload.operation !== "save_contact"
      )
        setView("sales");
    } catch (err) {
      if (!current()) return;
      const described = describeError(err);
      if (additiveEdit && (described.kind === "offline" || described.kind === "server")) {
        setUncertainSave(true);
        setError(
          `${described.message} Refresh records to check whether this entry was saved before trying again.`,
        );
      } else {
        setError(described.message);
      }
      focusArea("messages");
    }
  }
  async function linkDraft(link: { id: string; documentId: string }, revision: number) {
    try {
      const next = await change.mutateAsync({
        data: { operation: "link_document", expectedRevision: revision, ...link },
      });
      if (!current()) return;
      sync(next);
      setPendingLink(null);
      leaving.current = true;
      navigate("/workspace/documents/" + link.documentId);
    } catch {
      if (!current()) return;
      setPendingLink(link);
      setError("The document is saved. Refresh your records to check the link before trying again.");
      focusArea("messages");
    }
  }
  async function draft(sale: BusinessSale, payment?: BusinessPayment) {
    if (!book || busy) return;
    const targetId = payment?.id ?? sale.id;
    if (pendingLink && pendingLink.id === targetId) {
      focusArea("messages");
      return;
    }
    setError("");
    try {
      const contact = book.contacts.find((c) => c.id === sale.contactId);
      const v2 = salesFormAnswers(sale, payment, issuer, book.stationery, contact);
      const hasV2 = Boolean(v2 && formTemplates.data?.templates.some((t) => t.templateId === v2.templateId));
      let result: { id: string } | undefined;
      if (hasV2 && v2) {
        try {
          result = await startForm.mutateAsync({
            data: {
              templateId: v2.templateId,
              title: v2.title,
              formAnswers: v2.formAnswers,
              ...(book.stationery ? { stationery: { ...book.stationery, signatory: "" } } : {}),
            },
          });
        } catch (err) {
          if (!(err instanceof ApiError && (err.status === 404 || err.status === 409))) throw err;
        }
      }
      if (!result) {
        result = await doc.mutateAsync({
          data: salesDraft(sale, payment, issuer, book.stationery, contact),
        });
      }
      if (!current()) return;
      void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      await linkDraft({ documentId: result.id, id: targetId }, book.revision);
    } catch (err) {
      if (current()) {
        setError(describeError(err).message);
        focusArea("messages");
      }
    }
  }
  async function createReminder(sale: BusinessSale) {
    if (!book || busy) return;
    setError("");
    try {
      const contact = book.contacts.find((c) => c.id === sale.contactId);
      const v2 = paymentReminderFormAnswers(sale, book.payments, issuer, today, book.stationery, contact);
      const hasV2 = Boolean(v2 && formTemplates.data?.templates.some((t) => t.templateId === v2.templateId));
      let result: { id: string } | undefined;
      if (hasV2 && v2) {
        try {
          result = await startForm.mutateAsync({
            data: {
              templateId: v2.templateId,
              title: v2.title,
              formAnswers: v2.formAnswers,
              ...(book.stationery ? { stationery: { ...book.stationery, signatory: "" } } : {}),
            },
          });
        } catch (err) {
          if (!(err instanceof ApiError && (err.status === 404 || err.status === 409))) throw err;
        }
      }
      if (!result) {
        result = await doc.mutateAsync({
          data: paymentReminderDraft(sale, book.payments, issuer, today, book.stationery, contact),
        });
      }
      if (!current()) return;
      void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      leaving.current = true;
      navigate("/workspace/documents/" + result.id);
    } catch (err) {
      if (current()) {
        setError(describeError(err).message);
        focusArea("messages");
      }
    }
  }
  async function createFollowUpTask(sale: BusinessSale, balance: bigint) {
    if (!book || busy) return;
    setError("");
    try {
      await createTask.mutateAsync({
        data: {
          title: `Follow up on invoice ${sale.reference} (${sale.customer})`,
          notes:
            `Outstanding balance ${formatNaira(balance)}` +
            (sale.dueDate ? ` — invoice was due ${formatDay(sale.dueDate)}.` : ".") +
            " Confirm any date yourself in Tasks before scheduling reminders.",
          dueDate: null,
          dateConfirmed: false,
          assessmentId: null,
          ruleId: null,
        },
      });
      if (!current()) return;
      void refreshTaskViews(qc);
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      setNotice(`Follow-up task added for ${sale.reference}. Open Tasks to set a date if needed.`);
      focusArea("messages");
    } catch (err) {
      if (current()) {
        setError(describeError(err).message);
        focusArea("messages");
      }
    }
  }
  function statement(id: string) {
    setView("statement");
    setResumeRecord("");
    setCustomer(id);
    setNotice("");
    focusArea("messages");
  }
  return (
    <div className="mx-auto max-w-5xl px-5 py-4 sm:py-12">
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={busy}
        title="Leave unsaved sales changes?"
        description="Stay to finish this record or discard your unsaved entries."
        onStay={() => navigation.stay()}
        onDiscard={() => navigation.proceed()}
      />
      <ConfirmDialog
        open={discard}
        title="Discard your entries?"
        keep="Keep editing"
        confirm="Discard"
        onKeep={() => askDiscard(false)}
        onConfirm={() => dismiss()}
      >
        The changes in this form have not been saved.
      </ConfirmDialog>
      <div className={!edit && view === "statement" ? "no-print" : undefined}>
        <WorkspaceNav />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow hidden sm:block">Your business</p>
            <h1 className="font-display text-3xl sm:mt-2 sm:text-5xl">Sales and contacts</h1>
          </div>
          {!edit && (
            <div className="no-print flex flex-wrap gap-2">
              <button
                className="btn btn-ghost"
                type="button"
                disabled={busy}
                onClick={() => start("new_quote")}
              >
                New quotation
              </button>
              <button
                className="btn btn-primary"
                type="button"
                disabled={busy}
                onClick={() => start("new_invoice")}
              >
                New invoice
              </button>
            </div>
          )}
        </div>
        <p className="mt-3 max-w-2xl text-sm text-muted-foreground">
          Valo doesn’t take or verify these payments.
          {!launchedSite() && " Use made-up details."}
        </p>
        {!edit && (
          <nav
            aria-label="Sales views"
            className="no-print mt-3 flex flex-wrap gap-1 border-b border-border pb-2 sm:mt-5 sm:gap-2 sm:pb-4"
          >
            {(Object.keys(tabs) as View[]).map((v) => (
              <button
                key={v}
                type="button"
                disabled={busy}
                aria-pressed={v === view}
                className={
                  "btn btn-sm min-h-11 px-2 max-sm:grow " + (v === view ? "btn-primary" : "btn-ghost")
                }
                onClick={() => {
                  setView(v);
                  setResumeRecord("");
                  setCustomer("");
                  setNotice("");
                  clearOutstandingQuery();
                  if (typeof window !== "undefined") {
                    const nextUrl = v === "sales" ? "/workspace/sales" : `/workspace/sales?tab=${v}`;
                    window.history.replaceState(null, "", nextUrl);
                  }
                }}
              >
                {tabs[v]}
              </button>
            ))}
          </nav>
        )}
        {!edit && view === "sales" && book.sales.length > 0 && (
          <section
            className="mt-5 rounded-md border border-border bg-card p-4 sm:p-6"
            aria-label="Sales totals"
          >
            <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
              <p className="text-sm text-muted-foreground">
                {numbers.openQuotes} open {numbers.openQuotes === 1 ? "quotation" : "quotations"} · Balances
                cover all months
              </p>
              <div
                className="no-print flex w-full min-w-0 flex-wrap items-center justify-between gap-2 text-sm sm:w-auto sm:gap-3"
                role="group"
                aria-label="Sales month"
              >
                <span className="font-medium">Sales month</span>
                <div className="flex flex-wrap gap-2">
                  <select
                    className="field min-h-11 w-auto min-w-0"
                    aria-label="Month"
                    value={selectedMonth}
                    onChange={(e) => {
                      const nextMonth = e.target.value;
                      if (/^(0[1-9]|1[012])$/.test(nextMonth)) {
                        const candidate = `${selectedYear}-${nextMonth}`;
                        setMonth(candidate > today.slice(0, 7) ? today.slice(0, 7) : candidate);
                      }
                    }}
                  >
                    {MONTHS.map(([value, label]) => (
                      <option
                        key={value}
                        value={value}
                        disabled={selectedYear === currentYear && value > currentMonth}
                      >
                        {label}
                      </option>
                    ))}
                  </select>
                  <select
                    className="field min-h-11 w-auto min-w-0"
                    aria-label="Year"
                    value={selectedYear}
                    onChange={(e) => {
                      const nextYear = e.target.value;
                      if (/^[1-9]\d{3}$/.test(nextYear)) {
                        const clampedMonth =
                          nextYear === currentYear && selectedMonth > currentMonth
                            ? currentMonth
                            : selectedMonth;
                        setMonth(`${nextYear}-${clampedMonth}`);
                      }
                    }}
                  >
                    {years.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
            <SalesTotals numbers={numbers} />
            <p className="mt-4 text-xs text-muted-foreground">
              Sent invoices and payments in {formatDay(month + "-01").slice(2)} exclude voids and reversals.
            </p>
          </section>
        )}
        <div ref={messages} tabIndex={-1} className="no-print scroll-mt-24 focus:outline-none">
          {notice && (
            <p className="mt-4 text-sm font-medium text-primary" role="status">
              {notice}
            </p>
          )}
          {(error || sales.isError) && (
            <div
              className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
              role="alert"
            >
              <p>{error || "Could not refresh. Totals may have changed."}</p>
              <button
                type="button"
                className="mt-1 inline-flex min-h-11 items-center font-medium underline underline-offset-4"
                onClick={() => {
                  void sales.refetch();
                  setUncertainSave(false);
                  setError("");
                }}
              >
                Refresh records
              </button>
            </div>
          )}
          {pendingLink && (
            <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
              {!linked && (
                <button
                  className="btn btn-primary btn-sm min-h-11"
                  type="button"
                  disabled={busy}
                  onClick={() => void linkDraft(pendingLink, book.revision)}
                >
                  Retry link only
                </button>
              )}
              <Link
                className="inline-flex min-h-11 items-center underline"
                href={"/workspace/documents/" + pendingLink.documentId}
              >
                Open saved draft
              </Link>
              <button
                className="inline-flex min-h-11 items-center underline"
                type="button"
                onClick={() => setPendingLink(null)}
              >
                Dismiss
              </button>
            </div>
          )}
          {staleEdit && (
            <p className="mt-4 text-sm text-destructive" role="alert">
              The record list changed elsewhere. Copy any notes you need, cancel this form and reopen it to
              review the latest values before saving.
            </p>
          )}
          {refreshedAdditive && (
            <p className="mt-4 text-sm text-muted-foreground" role="status">
              Your records refreshed in the background. You can continue saving this new entry.
            </p>
          )}
        </div>
        {edit && (
          <div ref={formRef} tabIndex={-1} className="no-print scroll-mt-24 focus:outline-none">
            <SalesForm
              key={`${edit.operation}:${edit.id ?? ""}:${edit.defaultCustomerId ?? ""}`}
              book={book}
              edit={edit}
              busy={busy}
              stale={staleEdit}
              submit={(input) => void write(input)}
              cancel={() => (dirty ? askDiscard(true) : dismiss())}
              changed={() => setDirty(true)}
              onAddCustomer={
                edit.operation === "new_invoice" || edit.operation === "new_quote"
                  ? (snapshot) => {
                      setSavedSaleSnapshot(snapshot);
                      setDirty(false);
                      setEdit({
                        operation: "save_contact",
                        revision: book.revision,
                        resume: edit.operation as "new_invoice" | "new_quote",
                      });
                      focusArea("form");
                    }
                  : undefined
              }
            />
          </div>
        )}
        <fieldset disabled={busy} hidden={Boolean(edit)} className="min-w-0">
          {busy && (
            <p className="no-print mt-4 text-sm text-muted-foreground" role="status">
              {busyLabel}
            </p>
          )}
          {view === "sales" && (
            <SalesRecords
              key={salesFilter}
              book={book}
              issuer={issuer}
              initialFilter={salesFilter}
              resume={resumeRecord}
              visible={!edit && !busy}
              edit={start}
              create={(sale, payment) => void draft(sale, payment)}
              createReminder={(sale) => void createReminder(sale)}
              createFollowUpTask={(sale, balance) => void createFollowUpTask(sale, balance)}
              statement={statement}
            />
          )}
          {view === "expenses" && <SalesExpenses book={book} edit={start} />}
          {(view === "people" || view === "items") && (
            <Directory
              key={view}
              book={book}
              contacts={view === "people"}
              edit={start}
              statement={statement}
            />
          )}
        </fieldset>
      </div>
      {!edit && view === "statement" && <CustomerStatement book={book} issuer={issuer} initial={customer} />}
      {!edit && view === "letterhead" && <StationeryEditor book={book} defaultHeading={issuer} />}
    </div>
  );
}
