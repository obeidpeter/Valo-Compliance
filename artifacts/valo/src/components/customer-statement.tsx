import { useState } from "react";
import type { SalesBook } from "@workspace/api-client-react";
import { formatDay, formatNaira, lagosToday } from "@/lib/format";
import { ReviewMessage } from "./review-message";

export function CustomerStatement({
  book,
  issuer,
  initial,
}: {
  book: SalesBook;
  issuer: string;
  initial: string;
}) {
  const [customer, setCustomer] = useState(initial);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState(lagosToday());
  const previousCustomers = new Set(book.sales.map((s) => s.contactId));
  const people = book.contacts.filter((c) => c.contactType !== "supplier" || previousCustomers.has(c.id));
  const name = people.find((c) => c.id === customer)?.name;
  const invoices = new Map(
    book.sales
      .filter((s) => s.kind === "invoice" && s.contactId === customer && s.status === "sent")
      .map((s) => [s.id, s]),
  );
  const end = until || lagosToday();
  const entries = [
    ...[...invoices.values()].map((s) => ({
      day: s.issueDate,
      label: "Invoice " + s.reference,
      amount: BigInt(s.totalKobo),
      id: s.id,
    })),
    ...book.payments
      .filter((p) => !p.voidReason && invoices.has(p.invoiceId))
      .map((p) => ({
        day: p.paidOn,
        label: "Receipt " + p.receipt + " · " + invoices.get(p.invoiceId)!.reference,
        amount: -BigInt(p.amountKobo),
        id: p.id,
      })),
  ]
    .filter((e) => e.day <= end)
    .sort((a, b) => a.day.localeCompare(b.day) || Number(a.amount < 0n) - Number(b.amount < 0n));
  const opening = entries.filter((e) => e.day < from).reduce((n, e) => n + e.amount, 0n);
  const rows = entries.filter((e) => e.day >= from);
  const balance = rows.reduce((n, e) => n + e.amount, opening);
  const note =
    "Hello " +
    (name ?? "") +
    ", our records show " +
    formatNaira(balance) +
    " outstanding as at " +
    formatDay(end) +
    ". Please let us know if a payment is missing." +
    (issuer ? " Thank you, " + issuer + "." : "");
  return (
    <div className="mt-5 min-w-0">
      <div className="no-print grid gap-4 sm:grid-cols-3">
        <label className="min-w-0">
          <span className="label">Statement for</span>
          <select className="field" value={customer} onChange={(e) => setCustomer(e.target.value)}>
            <option value="">Select a customer</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.archived ? " (archived)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">From (optional)</span>
          <input type="date" className="field" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="min-w-0">
          <span className="label">Through</span>
          <input
            type="date"
            className="field"
            value={until}
            max={lagosToday()}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
      </div>
      {end < from || end > lagosToday() ? (
        <p role="alert" className="mt-4 text-sm">
          Choose a start date on or before the end date and an end date no later than today.
        </p>
      ) : name ? (
        <>
          <article
            className="surface mt-5 p-4 [overflow-wrap:anywhere] sm:p-7 print:border-0"
            data-testid="customer-statement"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="eyebrow">{issuer || "Business records"}</p>
                <h2 className="font-display mt-2 text-3xl">Statement for {name}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {from ? formatDay(from) + " to " : "Through "}
                  {formatDay(end)}
                </p>
              </div>
              <button type="button" className="no-print btn btn-ghost" onClick={() => window.print()}>
                Print or save PDF
              </button>
            </div>
            {from && (
              <div className="mt-5 flex flex-wrap justify-between gap-2">
                <span>Opening balance</span>
                <span>{formatNaira(opening)}</span>
              </div>
            )}
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {rows.map((e) => (
                <li
                  key={e.id}
                  className="grid break-inside-avoid grid-cols-[minmax(0,1fr)_fit-content(48%)] items-start gap-x-3 gap-y-1 py-3 text-sm sm:grid-cols-[7rem_minmax(0,1fr)_fit-content(42%)] sm:gap-x-5"
                >
                  <span className="col-span-2 text-muted-foreground sm:col-auto">{formatDay(e.day)}</span>
                  <span className="min-w-0">{e.label}</span>
                  <span className="text-right font-medium tabular-nums">{formatNaira(e.amount)}</span>
                </li>
              ))}
            </ul>
            {!rows.length && <p className="py-4 text-sm">No invoices or payments in this period.</p>}
            <div className="mt-5 flex flex-wrap justify-between gap-2 font-semibold">
              <span>Outstanding</span>
              <span>{formatNaira(balance)}</span>
            </div>
            <p className="mt-5 text-xs text-muted-foreground">
              From recorded invoices and payments. Excludes drafts, voided invoices and reversed payments.
            </p>
          </article>
          {balance > 0n && <ReviewMessage key={note} text={note} label="Prepare a balance reminder" />}
        </>
      ) : (
        <p className="mt-6 text-muted-foreground">
          Choose a customer to see their invoices, receipts and outstanding balance.
        </p>
      )}
    </div>
  );
}
