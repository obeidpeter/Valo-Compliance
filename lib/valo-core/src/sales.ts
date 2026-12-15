/** Customer bookkeeping is independent of Valo orders and entitlements. Day comparisons use
 * YYYY-MM-DD in Lagos. Money stays as integer kobo, including aggregate balances. */
type Sale = {
  id: string;
  kind: "quotation" | "invoice";
  status: "draft" | "sent" | "accepted" | "declined" | "converted" | "void";
  totalKobo: string;
  issueDate: string;
  dueDate: string;
};
type Payment = { invoiceId: string; amountKobo: string; paidOn: string; voidReason?: string | undefined };
export function paymentTotals(payments: readonly Payment[]) {
  const totals = new Map<string, bigint>();
  for (const p of payments)
    if (!p.voidReason) totals.set(p.invoiceId, (totals.get(p.invoiceId) ?? 0n) + BigInt(p.amountKobo));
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
  book: { sales: readonly Sale[]; payments: readonly Payment[] },
  today: string,
  month = today.slice(0, 7),
) {
  const totals = paymentTotals(book.payments);
  let outstanding = 0n,
    overdueAmount = 0n,
    invoiced = 0n,
    received = 0n,
    unpaid = 0,
    overdue = 0,
    openQuotes = 0;
  for (const sale of book.sales) {
    const state = saleBalance(sale, totals, today);
    if (sale.kind === "quotation" && (sale.status === "sent" || sale.status === "accepted")) openQuotes++;
    if (!state.issued) continue;
    if (sale.issueDate.startsWith(month + "-")) invoiced += BigInt(sale.totalKobo);
    if (state.balance > 0n) {
      outstanding += state.balance;
      unpaid++;
    }
    if (state.overdue) {
      overdueAmount += state.balance;
      overdue++;
    }
  }
  for (const p of book.payments)
    if (!p.voidReason && p.paidOn.startsWith(month + "-")) received += BigInt(p.amountKobo);
  return {
    month,
    outstandingKobo: String(outstanding),
    overdueKobo: String(overdueAmount),
    invoicedKobo: String(invoiced),
    receivedKobo: String(received),
    unpaid,
    overdue,
    openQuotes,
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
  signatory: string;
  logoRgb: string;
};
