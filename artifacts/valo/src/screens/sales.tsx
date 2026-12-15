import { useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useGetSalesBook,
  getGetSalesBookQueryKey,
  useChangeSalesBook,
  getGetSalesSummaryQueryKey,
  useCreateDocument,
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
import { ErrorState } from "@/components/states";
import { useAccountEpoch } from "@/components/account-epoch-context";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { formatDay, lagosToday } from "@/lib/format";
import { describeError } from "@/lib/describe-error";
import { launchedSite } from "@/lib/launch";
import { salesDraft } from "@/lib/sales-drafts";
import { SalesForm, type SalesEdit } from "@/components/sales-forms";
import { Directory, SalesRecords, type EditSales } from "@/components/sales-records";
import { CustomerStatement } from "@/components/customer-statement";
import { SalesTotals } from "@/components/sales-overview";

const tabs = { sales: "Sales", people: "Contacts", items: "Products and services", statement: "Statements" };
type View = keyof typeof tabs;

export default function SalesPage() {
  const qc = useQueryClient();
  const current = useAccountEpoch();
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const [outstanding, setOutstanding] = useState(() => search.get("view") === "outstanding");
  const [view, setView] = useState<View>("sales");
  const [customer, setCustomer] = useState("");
  const today = lagosToday();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [edit, setEdit] = useState<SalesEdit | null>(null);
  const [discard, askDiscard] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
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
  const change = useChangeSalesBook();
  const doc = useCreateDocument();
  const busy = change.isPending || doc.isPending;
  const navigation = useUnsavedNavigation(() => !leaving.current && (dirty || busy));
  const book = sales.data;
  if (!book)
    return (
      <div className="mx-auto max-w-5xl px-5 py-10">
        <WorkspaceNav />
        {sales.isError ? (
          <ErrorState error={sales.error} onRetry={() => sales.refetch()} />
        ) : (
          <p role="status">Loading sales and contacts…</p>
        )}
      </div>
    );
  const issuer = workspace.data?.profile?.businessName ?? "";
  const numbers = salesSummary(book, today, month);
  function focusArea(location: "form" | "messages") {
    requestAnimationFrame(() => {
      const area = (location === "form" ? formRef : messages).current;
      area?.focus({ preventScroll: true });
      area?.scrollIntoView({ block: location === "form" ? "start" : "nearest" });
    });
  }
  function dismiss() {
    setDirty(false);
    setEdit(null);
    askDiscard(false);
    setError("");
    setNotice("");
    focusArea("messages");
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
    if (busy) return;
    setError("");
    try {
      const next = await change.mutateAsync({ data: input });
      if (!current()) return;
      sync(next);
      if (input.operation === "save_contact" && edit?.resume && input.contactType !== "supplier") {
        setDirty(false);
        setNotice("Customer saved. Add the items for this sale.");
        setEdit({ operation: edit.resume, revision: next.revision });
        focusArea("form");
        return;
      }
      dismiss();
      setNotice(
        input.operation === "payment"
          ? "Payment recorded. Open the invoice for its receipt."
          : input.operation === "save_contact"
            ? "Contact saved. You can use it in a new document."
            : "Saved to your sales records.",
      );
      setOutstanding(false);
      if (input.operation === "save_item") setView("items");
      else if (
        input.operation !== "archive" &&
        input.operation !== "restore" &&
        input.operation !== "save_contact"
      )
        setView("sales");
    } catch (err) {
      if (!current()) return;
      setError(describeError(err).message);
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
    if (pendingLink) {
      focusArea("messages");
      return;
    }
    setError("");
    try {
      const result = await doc.mutateAsync({ data: salesDraft(sale, payment, issuer, book.stationery) });
      if (!current()) return;
      void qc.invalidateQueries({ queryKey: getListDocumentsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      await linkDraft({ documentId: result.id, id: payment?.id ?? sale.id }, book.revision);
    } catch (err) {
      if (current()) {
        setError(describeError(err).message);
        focusArea("messages");
      }
    }
  }
  function statement(id: string) {
    setView("statement");
    setCustomer(id);
    setNotice("");
    focusArea("messages");
  }
  const linked =
    pendingLink && [...book.sales, ...book.payments].some((p) => p.documentId === pendingLink.documentId);
  return (
    <div className="mx-auto max-w-5xl px-5 py-8 sm:py-12">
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
        onConfirm={dismiss}
      >
        The changes in this form have not been saved.
      </ConfirmDialog>
      <div className="no-print">
        <WorkspaceNav />
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow">Your business</p>
            <h1 className="font-display mt-2 text-4xl sm:text-5xl">Sales and contacts</h1>
          </div>
          {!edit && (
            <div className="flex flex-wrap gap-2">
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
          Keep your own records here. Valo doesn’t collect or verify these payments.
          {!launchedSite() && " Use fictional details on the test site."}
        </p>
        {!edit && view === "sales" && (
          <section
            className="mt-5 rounded-md border border-border bg-card p-4 sm:p-6"
            aria-label="Sales totals"
          >
            <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Balances across all months · {numbers.openQuotes} open quotations
              </p>
              <label className="min-w-0 text-sm">
                Sales month
                <input
                  className="field mt-1"
                  type="month"
                  max={today.slice(0, 7)}
                  value={month}
                  onChange={(e) => {
                    if (/^[1-9]\d{3}-(0[1-9]|1[012])$/.test(e.target.value)) setMonth(e.target.value);
                  }}
                />
              </label>
            </div>
            <SalesTotals numbers={numbers} />
            <p className="mt-4 text-xs text-muted-foreground">
              Invoiced uses issue dates for sent invoices. Received uses payment dates in{" "}
              {formatDay(month + "-01").slice(2)}. Voids and reversals are excluded.
            </p>
          </section>
        )}
        {!edit && (
          <nav aria-label="Sales views" className="mt-5 flex flex-wrap gap-2 border-b border-border pb-4">
            {(Object.keys(tabs) as View[]).map((v) => (
              <button
                key={v}
                type="button"
                disabled={busy}
                aria-pressed={v === view}
                className={"btn btn-sm " + (v === view ? "btn-primary" : "btn-ghost")}
                onClick={() => {
                  setView(v);
                  setCustomer("");
                  setNotice("");
                  setOutstanding(false);
                }}
              >
                {tabs[v]}
              </button>
            ))}
          </nav>
        )}
        <div ref={messages} tabIndex={-1} className="scroll-mt-24 focus:outline-none">
          {notice && (
            <p className="mt-4 text-sm font-medium text-primary" role="status">
              {notice}
            </p>
          )}
          {(error || sales.isError) && (
            <div className="mt-4 text-sm" role="alert">
              <p>{error || "Could not refresh. Totals may have changed."}</p>
              <button
                type="button"
                className="my-2 min-h-10 underline"
                onClick={() => {
                  void sales.refetch();
                  setError("");
                }}
              >
                Refresh records
              </button>
            </div>
          )}
          {pendingLink && (
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <Link className="underline" href={"/workspace/documents/" + pendingLink.documentId}>
                Open saved draft
              </Link>
              {!linked && (
                <button
                  className="underline"
                  type="button"
                  disabled={busy}
                  onClick={() => void linkDraft(pendingLink, book.revision)}
                >
                  Retry link only
                </button>
              )}
              <button className="underline" type="button" onClick={() => setPendingLink(null)}>
                Dismiss
              </button>
            </div>
          )}
          {edit && edit.revision !== book.revision && (
            <p className="mt-4 text-sm" role="status">
              The record list has changed. Copy any notes you need, cancel this form and reopen it to use
              current values.
            </p>
          )}
        </div>
        {edit ? (
          <div ref={formRef} tabIndex={-1} className="scroll-mt-24 focus:outline-none">
            <SalesForm
              key={edit.operation}
              book={book}
              edit={edit}
              busy={busy}
              submit={(input) => void write(input)}
              cancel={() => (dirty ? askDiscard(true) : dismiss())}
              changed={() => setDirty(true)}
            />
          </div>
        ) : (
          <fieldset disabled={busy} className="min-w-0">
            {busy && <p role="status">Saving your draft…</p>}
            {view === "sales" && (
              <SalesRecords
                key={outstanding ? "outstanding" : "all"}
                book={book}
                outstanding={outstanding}
                edit={start}
                create={(sale, payment) => void draft(sale, payment)}
                statement={statement}
              />
            )}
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
        )}
      </div>
      {!edit && view === "statement" && <CustomerStatement book={book} issuer={issuer} initial={customer} />}
    </div>
  );
}
