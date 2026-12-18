/** Customer bookkeeping is independent of Valo orders and entitlements. Day comparisons use
 * YYYY-MM-DD in Lagos. Money stays as integer kobo, including aggregate balances. */
type Sale = {
  id: string;
  kind: "quotation" | "invoice";
  status: "draft" | "sent" | "accepted" | "declined" | "converted" | "void";
  totalKobo: string;
  taxAmountKobo?: string | undefined;
  issueDate: string;
  dueDate: string;
};
type Payment = {
  invoiceId: string;
  amountKobo: string;
  whtWithheldKobo?: string | undefined;
  paidOn: string;
  voidReason?: string | undefined;
};
type Expense = {
  date: string;
  totalKobo: string;
  voidReason?: string | undefined;
};

/** Older WHT-only entries may have a receipt number. Only money received can support a receipt. */
export function hasCashPayment(payment: Pick<Payment, "amountKobo">) {
  return BigInt(payment.amountKobo) > 0n;
}

/** Cash received, WHT withheld, and combined settled total per invoice (excluding reversed entries). */
export function paymentBreakdown(payments: readonly Payment[]) {
  const breakdown = new Map<string, { cash: bigint; wht: bigint; settled: bigint }>();
  for (const p of payments) {
    if (p.voidReason) continue;
    const cash = BigInt(p.amountKobo);
    const wht = BigInt(p.whtWithheldKobo ?? "0");
    const prev = breakdown.get(p.invoiceId) ?? { cash: 0n, wht: 0n, settled: 0n };
    breakdown.set(p.invoiceId, {
      cash: prev.cash + cash,
      wht: prev.wht + wht,
      settled: prev.settled + cash + wht,
    });
  }
  return breakdown;
}

/** Combined settled total per invoice (cash received + user-recorded WHT withheld). */
export function paymentTotals(payments: readonly Payment[]) {
  const totals = new Map<string, bigint>();
  for (const [invoiceId, part] of paymentBreakdown(payments)) {
    totals.set(invoiceId, part.settled);
  }
  return totals;
}
export function saleBalance(sale: Sale, totals: ReadonlyMap<string, bigint>, today: string) {
  const issued = sale.kind === "invoice" && sale.status === "sent";
  const received = totals.get(sale.id) ?? 0n;
  const balance = issued ? BigInt(sale.totalKobo) - received : 0n;
  const overdue = balance > 0n && !!sale.dueDate && sale.dueDate < today;
  const label = issued
    ? balance === 0n
      ? "Paid"
      : received > 0n
        ? "Part paid"
        : "Unpaid"
    : (
        {
          draft: "Draft",
          sent: "Sent",
          accepted: "Accepted",
          declined: "Declined",
          converted: "Invoiced",
          void: "Voided",
        } as const
      )[sale.status];
  return { issued, received, balance, overdue, label };
}
export function salesSummary(
  book: { sales: readonly Sale[]; payments: readonly Payment[]; expenses?: readonly Expense[] | undefined },
  today: string,
  month = today.slice(0, 7),
) {
  const totals = paymentTotals(book.payments);
  let outstanding = 0n,
    overdueAmount = 0n,
    invoiced = 0n,
    received = 0n,
    taxCollected = 0n,
    whtWithheld = 0n,
    expensesTotal = 0n,
    expenseCount = 0,
    unpaid = 0,
    overdue = 0,
    openQuotes = 0;
  for (const sale of book.sales) {
    const state = saleBalance(sale, totals, today);
    if (sale.kind === "quotation" && (sale.status === "sent" || sale.status === "accepted")) openQuotes++;
    if (!state.issued) continue;
    if (sale.issueDate.startsWith(month + "-")) {
      invoiced += BigInt(sale.totalKobo);
      if (sale.taxAmountKobo) taxCollected += BigInt(sale.taxAmountKobo);
    }
    if (state.balance > 0n) {
      outstanding += state.balance;
      unpaid++;
    }
    if (state.overdue) {
      overdueAmount += state.balance;
      overdue++;
    }
  }
  for (const p of book.payments) {
    if (p.voidReason || !p.paidOn.startsWith(month + "-")) continue;
    received += BigInt(p.amountKobo);
    if (p.whtWithheldKobo) whtWithheld += BigInt(p.whtWithheldKobo);
  }
  for (const e of book.expenses ?? []) {
    if (e.voidReason || !e.date.startsWith(month + "-")) continue;
    expensesTotal += BigInt(e.totalKobo);
    expenseCount++;
  }
  const hasExtended =
    book.expenses !== undefined || taxCollected > 0n || whtWithheld > 0n || expensesTotal > 0n;
  return {
    month,
    outstandingKobo: String(outstanding),
    overdueKobo: String(overdueAmount),
    invoicedKobo: String(invoiced),
    receivedKobo: String(received),
    unpaid,
    overdue,
    openQuotes,
    ...(hasExtended
      ? {
          expensesKobo: String(expensesTotal),
          taxCollectedKobo: String(taxCollected),
          whtWithheldKobo: String(whtWithheld),
          expenseCount,
        }
      : {}),
  };
}

/** A browser must first rasterise a logo on a fresh opaque canvas. Nothing here can be a
 * remote URL, SVG, image metadata, a compressed stream or a variable-sized bitmap. */
export function validLogoPixels(pixels: string) {
  return pixels === "" || (pixels.length === 20736 && !/[^a-zA-Z0-9+/]/.test(pixels));
}
export const STATIONERY_COLOURS = {
  forest: "184133",
  ink: "292E36",
  navy: "19345A",
  plum: "63365A",
  terracotta: "933E2C",
  teal: "006563",
} as const;
export type Stationery = {
  layout: "classic" | "band" | "letterhead";
  colour: keyof typeof STATIONERY_COLOURS;
  heading: string;
  address: string;
  phone?: string | undefined;
  email?: string | undefined;
  registrationNumber?: string | undefined;
  taxId?: string | undefined;
  bankInstructions?: string | undefined;
  signatory: string;
  logoRgb: string;
};

/** Optional contact and registration line printed beneath a letterhead's address when present. */
export function stationeryDetailsLine(
  style: Pick<Stationery, "phone" | "email" | "registrationNumber" | "taxId">,
) {
  return [
    style.phone?.trim(),
    style.email?.trim(),
    style.registrationNumber?.trim() ? `Reg: ${style.registrationNumber.trim()}` : "",
    style.taxId?.trim() ? `TIN: ${style.taxId.trim()}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Combined address + contact details used to prefill guided document issuer address fields. */
export function stationeryIssuerAddress(style: Partial<Pick<Stationery, "address" | "phone" | "email">>) {
  const contact = [style.phone?.trim(), style.email?.trim()].filter(Boolean).join(" · ");
  return [style.address?.trim(), contact].filter(Boolean).join("\n");
}
