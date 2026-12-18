import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import type { SalesBook } from "@workspace/api-client-react";
import { hasCashPayment, stationeryDetailsLine } from "@workspace/valo-core/sales";
import { useToast } from "@/hooks/use-toast";
import { basePath } from "@/lib/env";
import { downloadAuthenticatedPost, fetchAuthenticatedPostFile } from "@/lib/download-file";
import { formatDay, formatNaira, lagosToday } from "@/lib/format";
import { downloadCsv, statementToCsv } from "@/lib/sales-csv";
import { canUseWebShare } from "@/lib/share-file";
import { Letterhead } from "./letterhead";
import { ReviewMessage } from "./review-message";

function previousMonthRange(today: string): [string, string] {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const ym = `${String(prevYear).padStart(4, "0")}-${String(prevMonth).padStart(2, "0")}`;
  return [`${ym}-01`, `${ym}-${String(lastDay).padStart(2, "0")}`];
}

export function CustomerStatement({
  book,
  issuer,
  initial,
}: {
  book: SalesBook;
  issuer: string;
  initial: string;
}) {
  const today = lagosToday();
  const { toast } = useToast();
  const [customer, setCustomer] = useState(initial);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState(today);
  const [pdfBusy, setPdfBusy] = useState<"download" | "share" | null>(null);
  const [pdfError, setPdfError] = useState("");
  useEffect(() => {
    setCustomer(initial);
  }, [initial]);
  const previousCustomers = new Set(book.sales.map((s) => s.contactId));
  const people = book.contacts
    .filter((c) => c.contactType !== "supplier" || previousCustomers.has(c.id))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const selected = people.find((c) => c.id === customer);
  const name = selected?.name;
  const invoices = new Map(
    book.sales
      .filter((s) => s.kind === "invoice" && s.contactId === customer && s.status === "sent")
      .map((s) => [s.id, s]),
  );
  const end = until || today;
  const entries = [
    ...[...invoices.values()].map((s) => ({
      kind: "invoice" as const,
      day: s.issueDate,
      label: "Invoice " + s.reference,
      amount: BigInt(s.totalKobo),
      id: s.id,
    })),
    ...book.payments
      .filter((p) => !p.voidReason && invoices.has(p.invoiceId))
      .flatMap((p) => {
        const invRef = invoices.get(p.invoiceId)!.reference;
        const items: { kind: "cash" | "wht"; day: string; label: string; amount: bigint; id: string }[] = [];
        if (hasCashPayment(p)) {
          items.push({
            kind: "cash",
            day: p.paidOn,
            label: "Receipt " + p.receipt + " · " + invRef,
            amount: -BigInt(p.amountKobo),
            id: p.id,
          });
        }
        if (p.whtWithheldKobo && BigInt(p.whtWithheldKobo) > 0n) {
          const creditRef = p.whtCreditRef || (!hasCashPayment(p) ? p.receipt : "");
          items.push({
            kind: "wht",
            day: p.paidOn,
            label: "WHT credit" + (creditRef ? " " + creditRef : "") + " · " + invRef,
            amount: -BigInt(p.whtWithheldKobo),
            id: p.id + ":wht",
          });
        }
        return items;
      }),
  ]
    .filter((e) => e.day <= end)
    .sort((a, b) => a.day.localeCompare(b.day) || Number(a.amount < 0n) - Number(b.amount < 0n));
  const opening = entries.filter((e) => e.day < from).reduce((n, e) => n + e.amount, 0n);
  const periodEntries = entries.filter((e) => e.day >= from);
  let running = opening;
  let periodInvoiced = 0n,
    periodReceived = 0n,
    periodWithheld = 0n;
  const rows = periodEntries.map((e) => {
    if (e.kind === "invoice") periodInvoiced += e.amount;
    else if (e.kind === "cash") periodReceived -= e.amount;
    else periodWithheld -= e.amount;
    running += e.amount;
    return { ...e, running };
  });
  const balance = running;
  const sender = book.stationery?.heading?.trim() || issuer;
  const note =
    "Hello " +
    (name ?? "") +
    ", our records show " +
    formatNaira(balance) +
    " outstanding as at " +
    formatDay(end) +
    ". Please let us know if a payment is missing." +
    (sender ? " Thank you, " + sender + "." : "");
  const [prevStart, prevEnd] = previousMonthRange(today);
  const canShare = canUseWebShare();
  const statementPayload = {
    customerId: customer,
    ...(from ? { from } : {}),
    until: end,
  };
  const slug =
    (name ?? "customer")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "customer";
  async function downloadPdf() {
    if (!customer || pdfBusy) return;
    setPdfError("");
    setPdfBusy("download");
    const result = await downloadAuthenticatedPost(
      `${basePath}/api/workspace/sales/statement/pdf`,
      statementPayload,
      `statement-${slug}-${end}.pdf`,
    );
    setPdfBusy(null);
    if (!result.ok) {
      setPdfError(result.message);
    } else {
      toast({
        title: "Statement PDF downloaded",
        description: `Saved as statement-${slug}-${end}.pdf`,
      });
    }
  }
  async function sharePdf() {
    if (!customer || pdfBusy || !canShare) return;
    setPdfError("");
    setPdfBusy("share");
    const result = await fetchAuthenticatedPostFile(
      `${basePath}/api/workspace/sales/statement/pdf`,
      statementPayload,
      `statement-${slug}-${end}.pdf`,
    );
    if (!result.ok) {
      setPdfBusy(null);
      setPdfError(result.message);
      return;
    }
    try {
      const file = new File([result.blob], result.filename, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: `Statement for ${name ?? "customer"}`, files: [file] });
      } else {
        setPdfError("Sharing PDF files is not supported in this browser. Use Download PDF instead.");
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        setPdfError("Could not share the PDF. Use Download PDF instead.");
      }
    } finally {
      setPdfBusy(null);
    }
  }
  const brandDetails = book.stationery ? stationeryDetailsLine(book.stationery) : "";
  const hasBrandHeader = Boolean(
    book.stationery &&
    (book.stationery.logoRgb ||
      book.stationery.heading.trim() ||
      book.stationery.address.trim() ||
      brandDetails),
  );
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
          <input
            type="date"
            className="field"
            value={from}
            max={until || today}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Through</span>
          <input
            type="date"
            className="field"
            value={until}
            min={from || undefined}
            max={today}
            onChange={(e) => setUntil(e.target.value)}
          />
        </label>
      </div>
      <div className="no-print mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-ghost btn-sm min-h-11"
          onClick={() => {
            setFrom(today.slice(0, 7) + "-01");
            setUntil(today);
          }}
        >
          This month
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm min-h-11"
          onClick={() => {
            setFrom(prevStart);
            setUntil(prevEnd);
          }}
        >
          Last month
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm min-h-11"
          onClick={() => {
            setFrom("");
            setUntil(today);
          }}
        >
          All time
        </button>
      </div>
      {end < from || end > today ? (
        <p role="alert" className="mt-4 text-sm">
          Choose a start date on or before the end date and an end date no later than today.
        </p>
      ) : name ? (
        <>
          <article
            className="surface mt-5 p-4 [overflow-wrap:anywhere] sm:p-7 print:border-0"
            data-testid="customer-statement"
          >
            {hasBrandHeader && book.stationery && (
              <div className="mb-4 [&>div]:!mt-0">
                <Letterhead style={{ ...book.stationery, signatory: "" }} />
              </div>
            )}
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {!hasBrandHeader && <p className="eyebrow">{sender || "Business records"}</p>}
                <h2 className="font-display mt-2 text-3xl">Statement for {name}</h2>
                {(selected?.contact || selected?.address) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {[selected.contact, selected.address].filter(Boolean).join(" · ")}
                  </p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  {from ? formatDay(from) + " to " : "Through "}
                  {formatDay(end)}
                </p>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={pdfBusy !== null}
                  onClick={() => void downloadPdf()}
                  data-testid="button-statement-download-pdf"
                >
                  {pdfBusy === "download" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  {pdfBusy === "download" ? "Preparing PDF…" : "Download PDF"}
                </button>
                {canShare && (
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={pdfBusy !== null}
                    onClick={() => void sharePdf()}
                  >
                    {pdfBusy === "share" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {pdfBusy === "share" ? "Preparing…" : "Share PDF"}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    downloadCsv(
                      `valo-statement-${slug}-${end}.csv`,
                      statementToCsv(name, from, end, opening, rows, balance),
                    );
                  }}
                >
                  Export CSV
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => window.print()}>
                  Print
                </button>
              </div>
            </div>
            {pdfError && (
              <p role="alert" className="no-print mt-3 text-sm text-destructive">
                {pdfError}
              </p>
            )}
            {from && (
              <div className="mt-5 flex flex-wrap justify-between gap-2 text-sm">
                <span>Opening balance</span>
                <span className="tabular-nums">{formatNaira(opening)}</span>
              </div>
            )}
            {rows.length > 0 ? (
              <ul className="mt-4 divide-y divide-border border-y border-border">
                {rows.map((e) => (
                  <li
                    key={e.id}
                    className="grid break-inside-avoid grid-cols-[minmax(0,1fr)_fit-content(48%)] items-start gap-x-3 gap-y-1 py-3 text-sm sm:grid-cols-[7rem_minmax(0,1fr)_fit-content(28%)_fit-content(28%)] sm:gap-x-5"
                  >
                    <span className="col-span-2 text-muted-foreground sm:col-auto">{formatDay(e.day)}</span>
                    <span className="min-w-0">{e.label}</span>
                    <span className="text-right font-medium tabular-nums">{formatNaira(e.amount)}</span>
                    <span className="col-span-2 text-right text-xs text-muted-foreground tabular-nums sm:col-auto sm:text-sm">
                      Balance {formatNaira(e.running)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-4 border-y border-border py-4 text-sm text-muted-foreground">
                No invoices or payments in this period.
              </p>
            )}
            {rows.length > 0 && (
              <div className="mt-4 flex flex-wrap justify-between gap-3 text-xs text-muted-foreground">
                <span>Invoiced {formatNaira(periodInvoiced)}</span>
                <span>Received {formatNaira(periodReceived)}</span>
                {periodWithheld > 0n && <span>WHT withheld {formatNaira(periodWithheld)}</span>}
              </div>
            )}
            <div className="mt-4 flex flex-wrap justify-between gap-2 font-semibold">
              <span>Outstanding</span>
              <span className="tabular-nums">{formatNaira(balance)}</span>
            </div>
            {book.stationery?.bankInstructions?.trim() && (
              <div className="mt-5 rounded-xl border border-border/80 bg-sidebar/40 p-3.5 text-sm print:bg-transparent">
                <p className="eyebrow">Payment details</p>
                <p className="mt-1 whitespace-pre-line text-muted-foreground">
                  {book.stationery.bankInstructions.trim()}
                </p>
              </div>
            )}
            <p className="mt-5 text-xs text-muted-foreground">
              From recorded invoices, cash payments and withholding tax credits. Excludes drafts, voided
              invoices and reversed payments.
            </p>
          </article>
          {balance > 0n && (
            <div className="no-print">
              {selected?.contact && (
                <p className="mt-3 text-xs text-muted-foreground">Customer contact: {selected.contact}</p>
              )}
              <ReviewMessage text={note} label="Prepare a balance reminder" />
            </div>
          )}
        </>
      ) : (
        <p className="mt-6 text-muted-foreground">
          Choose a customer to see their invoices, receipts and outstanding balance.
        </p>
      )}
    </div>
  );
}
