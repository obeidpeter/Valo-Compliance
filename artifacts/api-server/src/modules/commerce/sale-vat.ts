import { ValoProblem } from "../../platform/valo-problem";

/**
 * The VAT a sale's amount includes (docs/architecture/live-payments.md, slice 2b; PAY-009). The owner records it
 * with each price and bundle version, as a rate in basis points: nought when the amount includes none, up to
 * 10,000. An order copies the rate, and its receipt and its card show the VAT and the amount without it, worked
 * out here, once, in kobo. Whether the amount includes VAT, and at what rate, is the owner's to say, with their
 * accountant; nothing here chooses a rate.
 */
export const VAT_BASIS_POINTS_LIMIT = 10_000;

/** The owner's percentage, as they write it ("0", "7.5" or "7.50"), in basis points. */
export function vatBasisPoints(text: string | undefined): number {
  const value = (text ?? "").trim();
  const match = /^(0|[1-9]\d{0,2})(?:\.(\d{1,2}))?$/.exec(value);
  const points = match ? Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0")) : NaN;
  if (!(points >= 0 && points <= VAT_BASIS_POINTS_LIMIT))
    throw new ValoProblem(
      422,
      "Give the VAT the amount includes as a percentage from 0 to 100, with up to two decimals, such as 0 or 7.5.",
    );
  return points;
}

/** A rate in basis points as a percentage, with no zeros after the point: 750 is "7.5%", 0 is "0%". */
export function vatRateText(points: number) {
  const fraction = String(points % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return `${Math.floor(points / 100)}${fraction ? "." + fraction : ""}%`;
}

/**
 * The VAT an amount includes at a rate, and the amount without it, in kobo: amount × rate ÷ (10,000 + rate),
 * half a kobo up. Nought at a rate of nought.
 */
export function includedVat(amountKobo: number, points: number) {
  if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw Error("SALE_AMOUNT_INVALID");
  if (!Number.isInteger(points) || points < 0 || points > VAT_BASIS_POINTS_LIMIT)
    throw Error("VAT_RATE_INVALID");
  const amount = BigInt(amountKobo),
    rate = BigInt(points),
    divisor = 10_000n + rate;
  const vat = (2n * amount * rate + divisor) / (2n * divisor);
  return { vatKobo: Number(vat), withoutVatKobo: Number(amount - vat) };
}

/**
 * The VAT an order's amount includes, and the amount without it, from the rate the order recorded, or null when
 * it includes none (docs/architecture/live-payments.md, slice 2b).
 */
export function orderVat(order: { amountKobo: number; vatBasisPoints: number }) {
  return order.vatBasisPoints > 0
    ? { basisPoints: order.vatBasisPoints, ...includedVat(order.amountKobo, order.vatBasisPoints) }
    : null;
}
