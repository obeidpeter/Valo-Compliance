import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "wouter";
import type { BusinessPayment, BusinessSale, SalesBook, SalesChange } from "@workspace/api-client-react";
import { hasCashPayment, paymentBreakdown, paymentTotals, saleBalance } from "@workspace/valo-core/sales";
import { lineTotal } from "@workspace/valo-core/money";
import { formatNaira, formatDay, lagosToday } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, PAYMENT_METHOD_LABELS, paymentsToCsv, salesToCsv } from "@/lib/sales-csv";
import { ReviewMessage } from "./review-message";
import { verbs } from "./sales-forms";

export type EditSales = (action: SalesChange["operation"], id?: string) => void;
type Draft = (sale: BusinessSale, payment?: BusinessPayment) => void;

const pageSize = 12;
function usePages<T>(rows: T[], initialIndex = 0) {
  const [index, setIndex] = useState(() => Math.floor(Math.max(0, initialIndex) / pageSize));
  const last = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const start = Math.min(index, last) * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  const buttons = (
    <>
      <button
        className="btn btn-ghost btn-sm"
        type="button"
        disabled={!start}
        onClick={() => setIndex(start / pageSize - 1)}
      >
        Previous
      </button>
      <button
        className="btn btn-ghost btn-sm"
        type="button"
        disabled={end === rows.length}
        onClick={() => setIndex(start / pageSize + 1)}
      >
        Next
      </button>
    </>
  );
  const controls = last > 0 && (
    <nav className="no-print my-4 flex flex-wrap items-center gap-2 text-sm" aria-label="Result pages">
      <p className="mr-auto" role="status">
        {start + 1}–{end} of {rows.length}
      </p>
      {buttons}
    </nav>
  );
  const bottomControls = last > 0 && (
    <div className="no-print my-4 flex flex-wrap items-center gap-2 text-sm">
      <p className="mr-auto text-muted-foreground">
        {start + 1}–{end} of {rows.length}
      </p>
      {buttons}
    </div>
  );
  return { visible: rows.slice(start, end), controls, bottomControls, reset: () => setIndex(0) };
}

function DraftAction({
  id,
  create,
  kind,
}: {
  id: string | undefined;
  create: () => void;
  kind: "invoice" | "quotation" | "receipt";
}) {
  return id ? (
    <Link className="btn btn-ghost btn-sm" href={"/workspace/documents/" + id}>
      Open {kind}
    </Link>
  ) : (
    <button type="button" className="btn btn-ghost btn-sm" onClick={create}>
      Create editable {kind}
    </button>
  );
}
export function SalesRecords({
  book,
  issuer,
  edit,
  create,
  createReminder,
  createFollowUpTask,
  statement,
  initialFilter = "all",
  resume,
  visible = true,
}: {
  book: SalesBook;
  issuer: string;
  edit: EditSales;
  create: Draft;
  createReminder?: (sale: BusinessSale) => void;
  createFollowUpTask?: (sale: BusinessSale, balance: bigint) => void;
  statement: (id: string) => void;
  initialFilter?: "all" | "open" | "overdue";
  resume: string;
  visible?: boolean;
}) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<string>(initialFilter);
  const today = lagosToday();
  const ready = useMemo(
    () => book.contacts.some((c) => !c.archived && c.contactType !== "supplier"),
    [book.contacts],
  );
  const contactById = useMemo(() => new Map(book.contacts.map((c) => [c.id, c])), [book.contacts]);
  const totals = useMemo(() => paymentTotals(book.payments), [book.payments]);
  const breakdown = useMemo(() => paymentBreakdown(book.payments), [book.payments]);
  const byInvoice = useMemo(() => {
    const map = new Map<string, BusinessPayment[]>();
    for (const p of book.payments) {
      const list = map.get(p.invoiceId);
      if (list) list.push(p);
      else map.set(p.invoiceId, [p]);
    }
    return map;
  }, [book.payments]);
  const byId = useMemo(() => new Map(book.sales.map((s) => [s.id, s])), [book.sales]);
  const byQuote = useMemo(() => {
    const map = new Map<string, BusinessSale>();
    for (const sale of book.sales) if (sale.quoteId && sale.status !== "void") map.set(sale.quoteId, sale);
    return map;
  }, [book.sales]);
  const q = search.trim().toLowerCase();
  const rows = useMemo(
    () =>
      book.sales
        .map((sale) => ({ sale, ...saleBalance(sale, totals, today) }))
        .filter(
          (r) =>
            (filter === "all" ||
              (filter === "open" && r.balance > 0n) ||
              (filter === "overdue" && r.overdue) ||
              (filter === "paid" && r.label === "Paid") ||
              filter === r.sale.kind ||
              filter === r.sale.status) &&
            (!q ||
              [
                r.sale.reference,
                r.sale.customer,
                ...r.sale.lines.map((l) => l.description),
                ...(byInvoice.get(r.sale.id) ?? []).flatMap((p) => [p.receipt, p.reference]),
              ].some((text) => text.toLowerCase().includes(q))),
        )
        .sort(
          (a, b) =>
            b.sale.issueDate.localeCompare(a.sale.issueDate) ||
            b.sale.reference.localeCompare(a.sale.reference),
        ),
    [book.sales, byInvoice, filter, q, today, totals],
  );
  const page = usePages(
    rows,
    rows.findIndex((r) => r.sale.id === resume),
  );
  const lastRecord = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const current = lastRecord.current;
    if (!visible || !current || !resume) return;
    current.open = true;
    current.querySelector("summary")?.focus({ preventScroll: true });
    current.scrollIntoView({ block: "start" });
  }, [resume, visible]);
  return (
    <div className="mt-5 min-w-0">
      {book.sales.length > 0 && (
        <div className="no-print mb-4 grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
            <label className="min-w-0">
              <span className="label">Search sales</span>
              <input
                type="search"
                className="field"
                placeholder="Customer, item, invoice or receipt"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  page.reset();
                }}
              />
            </label>
            <label className="min-w-0">
              <span className="label">Show</span>
              <select
                className="field"
                value={filter}
                onChange={(e) => {
                  setFilter(e.target.value);
                  page.reset();
                }}
              >
                <option value="all">All records</option>
                <option value="draft">Drafts</option>
                <option value="quotation">Quotations</option>
                <option value="invoice">Invoices</option>
                <option value="open">Unpaid or part paid</option>
                <option value="overdue">Overdue</option>
                <option value="paid">Paid in full</option>
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11"
              onClick={() => {
                downloadCsv(`valo-sales-${today}.csv`, salesToCsv(book, today));
                toast({ title: "Sales CSV downloaded" });
              }}
            >
              Export sales CSV
            </button>
            {book.payments.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm min-h-11"
                onClick={() => {
                  downloadCsv(`valo-payments-${today}.csv`, paymentsToCsv(book));
                  toast({ title: "Payments & WHT CSV downloaded" });
                }}
              >
                Export payments & WHT CSV
              </button>
            )}
          </div>
        </div>
      )}
      {!book.sales.length ? (
        <div className="rounded-md border border-dashed border-border px-5 py-7">
          <h2 className="font-display text-2xl">
            {ready ? "Ready for your first sale" : "Start with a customer"}
          </h2>
          <p className="mt-2 max-w-xl text-muted-foreground">
            Create a quotation or invoice, record the response and enter payments as they come in. You can
            also record withholding tax credits.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            {ready ? (
              <>
                <button type="button" className="btn btn-primary" onClick={() => edit("new_invoice")}>
                  New invoice
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => edit("new_quote")}>
                  Start a quotation
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => edit("save_contact")}>
                Add customer
              </button>
            )}
          </div>
        </div>
      ) : !rows.length ? (
        <div className="surface p-5 text-sm text-muted-foreground" role="status">
          <p>No sales match this view.</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm mt-3"
            onClick={() => {
              setSearch("");
              setFilter("all");
              page.reset();
            }}
          >
            Show all sales
          </button>
        </div>
      ) : null}
      {page.controls}
      <div className="grid gap-3">
        {page.visible.map(({ sale: s, issued, received, balance, overdue, label }) => {
          const available = !s.voidReason;
          const payments = byInvoice.get(s.id) ?? [];
          const source = s.quoteId ? byId.get(s.quoteId) : undefined;
          const next = byQuote.get(s.id);
          const contact = contactById.get(s.contactId);
          const moneyDue = balance > 0n;
          const ops: SalesChange["operation"][] = [];
          if (s.status === "draft") ops.push("mark_sent");
          if (s.kind === "quotation" && s.status === "sent") ops.push("accept", "decline");
          if (s.status === "accepted") ops.push("invoice_quote");
          if (moneyDue) ops.push("payment");
          const amountPhrase =
            received > 0n
              ? "a remaining balance of " + formatNaira(balance)
              : formatNaira(balance) + " outstanding";
          const duePhrase = s.dueDate
            ? overdue
              ? ", which was due on " + formatDay(s.dueDate)
              : ", due " + formatDay(s.dueDate)
            : "";
          const note =
            "Hello " +
            s.customer +
            ", our records show " +
            amountPhrase +
            " on invoice " +
            s.reference +
            duePhrase +
            ". Please let us know if you have already paid." +
            (issuer ? " Thank you, " + issuer + "." : " Thank you.");
          return (
            <details
              key={s.id}
              ref={s.id === resume ? lastRecord : undefined}
              className="min-w-0 scroll-mt-24 rounded-md border border-border bg-card [overflow-wrap:anywhere]"
              data-testid="sales-record"
            >
              <summary
                aria-labelledby={"sale-" + s.id}
                className="cursor-pointer rounded-md px-4 py-4 hover:bg-secondary/40"
              >
                <span
                  id={"sale-" + s.id}
                  className="inline-flex w-[calc(100%-1.5rem)] flex-wrap items-center justify-between gap-2 align-middle"
                >
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      {s.kind === "quotation" ? "Quotation" : "Invoice"} · {s.reference} ·{" "}
                      {formatDay(s.issueDate)}
                      {s.dueDate &&
                        ` · ${s.kind === "invoice" ? "Due" : "Valid until"} ${formatDay(s.dueDate)}`}
                    </span>
                    <span className="font-display mt-1 block text-xl">{s.customer}</span>
                  </span>
                  <span className="min-w-0 text-right">
                    <span className="block font-medium tabular-nums">
                      {moneyDue ? formatNaira(balance) + " due" : formatNaira(s.totalKobo)}
                    </span>
                    <span
                      className={
                        overdue
                          ? "text-sm font-medium text-destructive"
                          : s.status === "void" || s.status === "declined"
                            ? "text-sm text-muted-foreground"
                            : s.status === "draft"
                              ? "text-sm font-medium text-[hsl(var(--ochre-foreground))]"
                              : s.status === "sent" && moneyDue
                                ? "text-sm font-medium text-foreground"
                                : "text-sm font-medium text-primary"
                      }
                    >
                      {label}
                      {overdue ? " · Overdue" : ""}
                    </span>
                  </span>
                </span>
              </summary>
              <div className="border-t border-border p-4 sm:p-5">
                {source && <p className="mb-3 text-sm">From quotation {source.reference}</p>}
                {next && <p className="mb-3 text-sm">Converted to invoice {next.reference}</p>}
                {s.dueDate && (
                  <p className="mb-3 text-sm">
                    {s.kind === "invoice" ? "Due " : "Valid until "}
                    {formatDay(s.dueDate)}
                  </p>
                )}
                <ul>
                  {s.lines.map((l, i) => (
                    <li
                      key={i}
                      className="grid grid-cols-[minmax(0,1fr)_fit-content(48%)] items-start gap-3 py-2 text-sm"
                    >
                      <span>
                        {l.description}
                        <span className="block text-muted-foreground sm:inline">
                          <span className="hidden sm:inline"> · </span>
                          {l.quantity} × {formatNaira(l.unitPriceKobo)}
                        </span>
                      </span>
                      <span className="text-right font-medium tabular-nums">
                        {formatNaira(lineTotal(l.quantity, l.unitPriceKobo))}
                      </span>
                    </li>
                  ))}
                </ul>
                {(s.discountKobo || s.taxAmountKobo) && (
                  <dl className="mt-2 grid gap-1 border-t border-border pt-2 text-sm">
                    {s.subtotalKobo && (
                      <div className="flex justify-between gap-2 text-muted-foreground">
                        <dt>Subtotal</dt>
                        <dd className="tabular-nums">{formatNaira(s.subtotalKobo)}</dd>
                      </div>
                    )}
                    {s.discountKobo && BigInt(s.discountKobo) > 0n && (
                      <div className="flex justify-between gap-2 text-muted-foreground">
                        <dt>Discount</dt>
                        <dd className="tabular-nums">−{formatNaira(s.discountKobo)}</dd>
                      </div>
                    )}
                    {s.taxAmountKobo && BigInt(s.taxAmountKobo) > 0n && (
                      <div className="flex justify-between gap-2 text-muted-foreground">
                        <dt>{s.taxLabel || "Tax"}</dt>
                        <dd className="tabular-nums">{formatNaira(s.taxAmountKobo)}</dd>
                      </div>
                    )}
                    <div className="flex justify-between gap-2 font-medium">
                      <dt>Total</dt>
                      <dd className="tabular-nums">{formatNaira(s.totalKobo)}</dd>
                    </div>
                  </dl>
                )}
                {s.notes && (
                  <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">Notes: {s.notes}</p>
                )}
                {issued &&
                  (() => {
                    const parts = breakdown.get(s.id);
                    const whtTotal = parts?.wht ?? 0n;
                    const cashTotal = parts?.cash ?? 0n;
                    return (
                      <div className="my-3 flex flex-wrap justify-between gap-2 rounded-md bg-secondary p-3 text-sm">
                        <span>Total {formatNaira(s.totalKobo)}</span>
                        <span>
                          {whtTotal > 0n
                            ? `Cash ${formatNaira(cashTotal)}`
                            : `Received ${formatNaira(received)}`}
                        </span>
                        {whtTotal > 0n && <span>WHT {formatNaira(whtTotal)}</span>}
                        <strong>Outstanding {formatNaira(balance)}</strong>
                      </div>
                    );
                  })()}
                {s.voidReason && <p className="mt-3 text-sm">Voided · {s.voidReason}</p>}
                <div className="no-print mt-4 flex flex-wrap gap-2">
                  {ops.map((op) => (
                    <button
                      key={op}
                      className="btn btn-primary btn-sm"
                      type="button"
                      onClick={() => edit(op, s.id)}
                    >
                      {verbs[op]}
                    </button>
                  ))}
                  {s.status === "draft" && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => edit("edit_sale", s.id)}
                    >
                      Edit draft
                    </button>
                  )}
                  {available && <DraftAction kind={s.kind} id={s.documentId} create={() => create(s)} />}
                  {available && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => edit(s.kind === "quotation" ? "new_quote" : "new_invoice", s.id)}
                    >
                      Repeat {s.kind === "quotation" ? "quotation" : "invoice"}
                    </button>
                  )}
                  {issued && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => statement(s.contactId)}
                    >
                      Customer statement
                    </button>
                  )}
                  {available && s.status !== "converted" && received === 0n && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => edit("void_sale", s.id)}
                    >
                      Void record
                    </button>
                  )}
                </div>
                {available && (
                  <p className="no-print mt-3 text-xs text-muted-foreground">
                    Complete the remaining questions in the editor. Changes there leave this sale and its
                    payments unchanged.
                  </p>
                )}
                {moneyDue && (
                  <div className="no-print">
                    {contact?.contact && (
                      <p className="mt-3 text-xs text-muted-foreground">
                        Customer contact: {contact.contact}
                      </p>
                    )}
                    <ReviewMessage text={note} label="Prepare payment reminder" />
                    {overdue && (createReminder || createFollowUpTask) && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {createReminder && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm min-h-11"
                            onClick={() => createReminder(s)}
                          >
                            Create reminder letter
                          </button>
                        )}
                        {createFollowUpTask && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm min-h-11"
                            onClick={() => createFollowUpTask(s, balance)}
                          >
                            Add follow-up task
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {!!payments.length && <h2 className="mt-4 text-base font-semibold">Payment history</h2>}
                {payments.map((p) => (
                  <div className="mt-3 border-t border-border pt-3 text-sm" key={p.id}>
                    <p>
                      {formatDay(p.paidOn)} · {p.reference}
                      {hasCashPayment(p) && (
                        <>
                          {p.paymentMethod ? ` · ${PAYMENT_METHOD_LABELS[p.paymentMethod]}` : ""} ·{" "}
                          <strong>{formatNaira(p.amountKobo)}</strong>
                        </>
                      )}
                      {p.whtWithheldKobo && BigInt(p.whtWithheldKobo) > 0n
                        ? ` ${hasCashPayment(p) ? "+" : "·"} WHT ${formatNaira(p.whtWithheldKobo)}${p.whtCreditRef ? ` (${p.whtCreditRef})` : ""}`
                        : ""}
                    </p>
                    <p className="mt-1">
                      {hasCashPayment(p) ? "Receipt" : "WHT credit"} {p.receipt}
                      {p.voidReason ? " · Reversed · " + p.voidReason : ""}
                    </p>
                    {!p.voidReason && (
                      <div className="no-print mt-3 flex flex-wrap gap-2">
                        {hasCashPayment(p) && (
                          <DraftAction kind="receipt" id={p.documentId} create={() => create(s, p)} />
                        )}
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => edit("reverse", p.id)}
                        >
                          Reverse entry
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </details>
          );
        })}
      </div>
      {page.bottomControls}
    </div>
  );
}

function directoryRole(contactType: "customer" | "supplier" | "both") {
  if (contactType === "both") return "Customer and supplier";
  return contactType === "customer" ? "Customer" : "Supplier";
}

function directoryItemType(itemType: "product" | "service") {
  return itemType === "product" ? "Product" : "Service";
}

export function Directory({
  book,
  contacts,
  edit,
  statement,
}: {
  book: SalesBook;
  contacts: boolean;
  edit: EditSales;
  statement: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [archive, setArchive] = useState(false);
  const entries = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (contacts ? [...book.contacts] : [...book.items])
      .filter(
        (e) =>
          e.archived === archive &&
          (!query ||
            [e.name, "contact" in e ? e.contact : "", "address" in e ? e.address : ""].some((v) =>
              v.toLowerCase().includes(query),
            )),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [archive, book.contacts, book.items, contacts, search]);
  const page = usePages<SalesBook["contacts"][number] | SalesBook["items"][number]>(entries);
  const operation = contacts ? "save_contact" : "save_item";
  return (
    <div className="mt-5">
      <div className="no-print flex flex-wrap items-end gap-4">
        <label className="min-w-0 flex-1 basis-48">
          <span className="label">{contacts ? "Search contacts" : "Search products and services"}</span>
          <input
            type="search"
            className="field"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              page.reset();
            }}
          />
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={archive}
            onChange={(e) => {
              setArchive(e.target.checked);
              page.reset();
            }}
          />
          Archived
        </label>
        <button type="button" className="btn btn-primary" onClick={() => edit(operation)}>
          {contacts ? "New contact" : "New item"}
        </button>
      </div>
      {entries.length === 0 && (
        <p className="py-6 text-sm text-muted-foreground" role="status">
          {archive || search
            ? "No matches."
            : contacts
              ? "Save a customer or supplier for your next document."
              : "Add a product or service to reuse its price and description."}
        </p>
      )}
      {page.controls}
      <ul className="mt-5 divide-y divide-border">
        {page.visible.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="font-display text-xl">{e.name}</p>
              <p className="text-sm text-muted-foreground">
                {"contact" in e
                  ? [directoryRole(e.contactType), e.contact, e.address].filter(Boolean).join(" · ")
                  : directoryItemType(e.itemType) +
                    " · " +
                    formatNaira(e.unitPriceKobo) +
                    (e.defaultUnit
                      ? " / " + (e.defaultUnit === "other" ? e.defaultOtherUnit || "unit" : e.defaultUnit)
                      : "")}
              </p>
            </div>
            <div className="no-print flex flex-wrap gap-2">
              {"contact" in e && e.contactType !== "supplier" && (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => statement(e.id)}>
                  Statement
                </button>
              )}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => edit(operation, e.id)}>
                Edit
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => edit(archive ? "restore" : "archive", e.id)}
              >
                {archive ? "Restore" : "Archive"}
              </button>
            </div>
          </li>
        ))}
      </ul>
      {page.bottomControls}
    </div>
  );
}
