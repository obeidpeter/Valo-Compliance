import type { BusinessExpense, BusinessPayment, BusinessSale, SalesBook } from "@workspace/api-client-react";
import { hasCashPayment, paymentTotals, saleBalance } from "@workspace/valo-core/sales";

const FORMULA_TRIGGER = /^[ \t\r\n]*[=+\-@\t\r]/;

/**
 * Neutralize spreadsheet formula triggers (CWE-1236) and apply RFC-4180 CSV quoting.
 * Plain non-negative decimals like "1075.00" pass through unquoted and safe.
 */
export function csvCell(raw: string | number | null | undefined): string {
  const text = raw == null ? "" : String(raw);
  const safe = FORMULA_TRIGGER.test(text) ? "'" + text : text;
  if (/[",\r\n]/.test(safe)) {
    return '"' + safe.replace(/"/g, '""') + '"';
  }
  return safe;
}

/** Pure integer kobo-to-naira decimal string (e.g. "107500" -> "1075.00"), safe for CSV arithmetic. */
export function koboDecimal(kobo: string | bigint | undefined): string {
  const value = typeof kobo === "bigint" ? kobo : BigInt(kobo || "0");
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const naira = abs / 100n;
  const fraction = String(abs % 100n).padStart(2, "0");
  return `${negative ? "-" : ""}${naira}.${fraction}`;
}

function csvRows(
  headers: readonly string[],
  rows: readonly (readonly (string | number | null | undefined)[])[],
) {
  return (
    [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))].join("\r\n") + "\r\n"
  );
}

export const PAYMENT_METHOD_LABELS: Record<NonNullable<BusinessPayment["paymentMethod"]>, string> = {
  transfer: "Bank transfer",
  cash: "Cash",
  card: "Card",
  pos: "POS",
  cheque: "Cheque",
  other: "Other",
};

export const EXPENSE_CATEGORY_LABELS: Record<BusinessExpense["category"], string> = {
  inventory: "Stock & inventory",
  supplies: "Supplies & materials",
  services: "Professional services",
  rent: "Rent & workspace",
  utilities: "Power, internet & utilities",
  transport: "Transport & delivery",
  payroll: "Staff & wages",
  marketing: "Marketing & sales",
  other: "Other",
};

export function salesToCsv(book: Pick<SalesBook, "sales" | "payments">, today: string): string {
  const totals = paymentTotals(book.payments);
  const sorted = book.sales
    .slice()
    .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.reference.localeCompare(a.reference));
  const rows = sorted.map((sale: BusinessSale) => {
    const state = saleBalance(sale, totals, today);
    const subtotal = sale.subtotalKobo ?? sale.totalKobo;
    return [
      sale.issueDate,
      sale.kind === "quotation" ? "Quotation" : "Invoice",
      sale.reference,
      sale.customer,
      state.overdue ? `${state.label} (Overdue)` : state.label,
      sale.dueDate,
      koboDecimal(subtotal),
      koboDecimal(sale.discountKobo ?? "0"),
      sale.taxLabel ?? "",
      koboDecimal(sale.taxAmountKobo ?? "0"),
      koboDecimal(sale.totalKobo),
      koboDecimal(state.received),
      koboDecimal(state.balance),
      sale.notes ?? "",
      sale.voidReason ?? "",
    ];
  });
  return csvRows(
    [
      "Issue Date",
      "Type",
      "Reference",
      "Customer",
      "Status",
      "Due / Valid Until",
      "Subtotal (NGN)",
      "Discount (NGN)",
      "Tax Label",
      "Tax (NGN)",
      "Total (NGN)",
      "Settled incl. WHT (NGN)",
      "Balance (NGN)",
      "Notes",
      "Void Reason",
    ],
    rows,
  );
}

export function paymentsToCsv(book: Pick<SalesBook, "sales" | "payments">): string {
  const byId = new Map(book.sales.map((s) => [s.id, s]));
  const sorted = book.payments
    .slice()
    .sort((a, b) => b.paidOn.localeCompare(a.paidOn) || b.receipt.localeCompare(a.receipt));
  const rows = sorted.map((p: BusinessPayment) => {
    const sale = byId.get(p.invoiceId);
    return [
      p.paidOn,
      p.receipt,
      sale?.reference ?? "",
      sale?.customer ?? "",
      hasCashPayment(p) && p.paymentMethod ? PAYMENT_METHOD_LABELS[p.paymentMethod] : "",
      koboDecimal(p.amountKobo),
      koboDecimal(p.whtWithheldKobo ?? "0"),
      p.whtCreditRef ?? "",
      p.reference,
      p.balanceAfterKobo !== undefined ? koboDecimal(p.balanceAfterKobo) : "",
      p.voidReason ? "Reversed" : "Active",
      p.voidReason ?? "",
    ];
  });
  return csvRows(
    [
      "Date Paid",
      "Receipt or WHT credit number",
      "Invoice",
      "Customer",
      "Payment Method",
      "Cash Received (NGN)",
      "WHT Withheld (NGN)",
      "WHT Credit Ref",
      "Payment Reference",
      "Balance After (NGN)",
      "Status",
      "Reversal Reason",
    ],
    rows,
  );
}

export function expensesToCsv(expenses: readonly BusinessExpense[]): string {
  const sorted = expenses
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference));
  const rows = sorted.map((e) => [
    e.date,
    e.reference,
    e.vendorName,
    EXPENSE_CATEGORY_LABELS[e.category],
    koboDecimal(e.amountKobo),
    koboDecimal(e.taxAmountKobo ?? "0"),
    koboDecimal(e.totalKobo),
    e.note ?? "",
    e.voidReason ? "Voided" : "Active",
    e.voidReason ?? "",
  ]);
  return csvRows(
    [
      "Date",
      "Reference",
      "Supplier / Payee",
      "Category",
      "Net Amount (NGN)",
      "Tax (NGN)",
      "Total (NGN)",
      "Note",
      "Status",
      "Void Reason",
    ],
    rows,
  );
}

export type StatementCsvEntry = {
  day: string;
  label: string;
  amount: bigint;
  running: bigint;
};

export function statementToCsv(
  customerName: string,
  from: string,
  until: string,
  opening: bigint,
  rows: readonly StatementCsvEntry[],
  closing: bigint,
): string {
  const data: (string | number)[][] = [];
  if (from) {
    data.push([from, `Opening balance (${customerName})`, "", "", koboDecimal(opening)]);
  }
  for (const row of rows) {
    const debit = row.amount > 0n ? koboDecimal(row.amount) : "";
    const credit = row.amount < 0n ? koboDecimal(-row.amount) : "";
    data.push([row.day, row.label, debit, credit, koboDecimal(row.running)]);
  }
  data.push([until, `Closing balance (${customerName})`, "", "", koboDecimal(closing)]);
  return csvRows(["Date", "Entry", "Debit (NGN)", "Credit (NGN)", "Balance (NGN)"], data);
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
