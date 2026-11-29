import { sellerLine, type BusinessDetails } from "../../platform/business-details";
import { orderWords } from "./payment-words";

/** What a receipt is made from: the order as it was recorded. */
export type ReceiptOrder = {
  reference: string;
  providerTransactionId: string | null;
  amountKobo: number;
  createdAt: Date;
  line: { title: string; licenceVersion: string; licenceText: string };
};

/**
 * The receipt's document, made from the order alone (docs/architecture/messages.md, part 5): its title, fields
 * and paragraphs, which the renderer makes into the PDF. A test order's receipt says it is one; a live order's
 * does not (docs/architecture/live-payments.md). With Valo's business details, it names them as its seller and
 * issuer (slice 2a); without them, Valo is its issuer and no seller is named.
 */
export function purchaseReceiptDocument(order: ReceiptOrder, test: boolean, seller: BusinessDetails | null) {
  const words = orderWords(test);
  const amount = BigInt(order.amountKobo),
    text = [
      ...(seller ? [sellerLine(seller)] : []),
      "Order reference: " + order.reference,
      words.transaction + order.providerTransactionId,
      "Original purchase: " + order.line.title,
      "Original amount NGN " + amount / 100n + "." + (amount % 100n).toString().padStart(2, "0"),
      "Licence version: " + order.line.licenceVersion,
      order.line.licenceText,
      "Order created at (not a delivery date): " + order.createdAt.toISOString(),
      "No customer name, delivery date or proof of fulfilment is inferred.",
    ];
  return {
    title: words.receiptTitle,
    content: {
      fields: {
        issuerName: seller?.name ?? "Valo",
        recipientName: "",
        documentNumber: order.reference,
        issueDate: "",
        dueDate: "",
        notes: "Original purchase record; later statuses are separate.",
      },
      blocks: text.map((s, i) => ({ id: "receipt-" + i, type: "paragraph", text: s, rows: [] })),
      selectedClauses: [],
      formatting: { font: "sans", accent: "forest" },
    },
  };
}
