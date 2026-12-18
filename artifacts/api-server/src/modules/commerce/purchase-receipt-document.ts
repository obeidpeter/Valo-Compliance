import { sellerLine, type BusinessDetails } from "../../platform/business-details";
import { orderWords } from "./payment-words";
import { orderVat, vatRateText } from "./sale-vat";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const lagosParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function lagosDateParts(instant: Date) {
  return Object.fromEntries(lagosParts.formatToParts(instant).map((part) => [part.type, part.value]));
}

function lagosIsoDate(instant: Date) {
  const part = lagosDateParts(instant);
  return `${part.year}-${part.month}-${part.day}`;
}

function lagosDateTime(instant: Date) {
  const part = lagosDateParts(instant);
  return `${Number(part.day)} ${MONTHS[Number(part.month) - 1]} ${part.year}, ${part.hour}:${part.minute} (Lagos time)`;
}

/** What a receipt is made from: the order as it was recorded. */
export type ReceiptOrder = {
  reference: string;
  providerTransactionId: string | null;
  amountKobo: number;
  /** The VAT the amount includes, in basis points, as the order recorded it (slice 2b). */
  vatBasisPoints: number;
  createdAt: Date;
  line: {
    title: string;
    licenceVersion: string;
    licenceText: string;
    editions?: readonly { title: string }[] | undefined;
  };
};

/** An amount in kobo as the receipt writes it: "NGN 1,500.00". */
const ngn = (kobo: number) => {
  const amount = BigInt(kobo);
  const whole = (amount / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `NGN ${whole}.${(amount % 100n).toString().padStart(2, "0")}`;
};

/**
 * The receipt's document, made from the order alone (docs/architecture/messages.md, part 5): its title, fields
 * and blocks, which the renderer makes into the PDF. A test order's receipt says it is one; a live order's
 * does not (docs/architecture/live-payments.md). With Valo's business details, it names them as its seller and
 * issuer (slice 2a); without them, Valo is its issuer and no seller is named. When the amount includes VAT, it
 * gives the VAT and the amount without it (slice 2b).
 */
export function purchaseReceiptDocument(order: ReceiptOrder, test: boolean, seller: BusinessDetails | null) {
  const words = orderWords(test);
  const vat = orderVat(order);
  const providerTxn = order.providerTransactionId?.trim() || "Not recorded";
  const includedTemplates = (order.line.editions ?? [])
    .map((edition) => edition.title.trim())
    .filter(Boolean);
  const recordedTime = lagosDateTime(order.createdAt);

  if (!test) {
    const summaryRows: string[][] = [
      ["Item", "Amount"],
      [order.line.title, ngn(vat ? vat.withoutVatKobo : order.amountKobo)],
      ...(vat ? [[`VAT included (${vatRateText(vat.basisPoints)})`, ngn(vat.vatKobo)]] : []),
      ["Total paid", ngn(order.amountKobo)],
    ];
    const intro = [
      ...(seller ? [sellerLine(seller)] : []),
      `Order reference: ${order.reference}`,
      `${words.transaction}${providerTxn}`,
      `Original purchase: ${order.line.title}`,
      `Original amount: ${ngn(order.amountKobo)}`,
      ...(vat
        ? [
            `VAT included at ${vatRateText(vat.basisPoints)}: ${ngn(vat.vatKobo)}`,
            `Amount without VAT: ${ngn(vat.withoutVatKobo)}`,
          ]
        : []),
      ...(includedTemplates.length ? [`Included templates: ${includedTemplates.join("; ")}`] : []),
      `Recorded on: ${recordedTime}`,
    ];
    const trailing = [
      `Licence version: ${order.line.licenceVersion}`,
      order.line.licenceText,
      "Payment confirmed by Paystack. Original purchase record; later refunds or status changes are recorded separately.",
    ];
    return {
      title: words.receiptTitle,
      content: {
        fields: {
          issuerName: seller?.name ?? "Valo",
          recipientName: "",
          documentNumber: order.reference,
          issueDate: lagosIsoDate(order.createdAt),
          dueDate: "",
          notes: "Original purchase record; later refunds or status changes are separate.",
        },
        blocks: [
          ...intro.map((s, i) => ({ id: "receipt-" + i, type: "paragraph", text: s, rows: [] })),
          {
            id: "receipt-summary",
            type: "table",
            text: "Payment summary",
            rows: summaryRows,
            headerRows: 1,
          },
          ...trailing.map((s, i) => ({ id: "receipt-tail-" + i, type: "paragraph", text: s, rows: [] })),
        ],
        selectedClauses: [],
        formatting: { font: "sans", accent: "forest" },
      },
    };
  }

  const text = [
    ...(seller ? [sellerLine(seller)] : []),
    "Order reference: " + order.reference,
    words.transaction + providerTxn,
    "Original purchase: " + order.line.title,
    "Original amount: " + ngn(order.amountKobo),
    ...(vat
      ? [
          `VAT included at ${vatRateText(vat.basisPoints)}: ${ngn(vat.vatKobo)}`,
          "Amount without VAT: " + ngn(vat.withoutVatKobo),
        ]
      : []),
    ...(includedTemplates.length ? [`Included templates: ${includedTemplates.join("; ")}`] : []),
    "Licence version: " + order.line.licenceVersion,
    order.line.licenceText,
    "Order created at (not a delivery date): " + recordedTime,
    "No customer name, delivery date or proof of fulfilment is inferred.",
  ];
  return {
    title: words.receiptTitle,
    content: {
      fields: {
        issuerName: seller?.name ?? "Valo",
        recipientName: "",
        documentNumber: order.reference,
        issueDate: lagosIsoDate(order.createdAt),
        dueDate: "",
        notes: "Original purchase record; later statuses are separate.",
      },
      blocks: text.map((s, i) => ({ id: "receipt-" + i, type: "paragraph", text: s, rows: [] })),
      selectedClauses: [],
      formatting: { font: "sans", accent: "forest" },
    },
  };
}
