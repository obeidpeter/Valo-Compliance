import type {
  BusinessSale,
  BusinessPayment,
  CanonicalDocument,
  DocumentStationery,
  DocumentInput,
} from "@workspace/api-client-react";
import { financialBlocks } from "@workspace/valo-core/money";
import { blankContent } from "./api";
import { formatDay, formatNaira } from "./format";

/** Copy once. Later edits to a document never become a new balance or a receipt. */
export function salesDraft(
  sale: BusinessSale,
  payment: BusinessPayment | undefined,
  issuer: string,
  style?: DocumentStationery,
): DocumentInput {
  const content: CanonicalDocument = blankContent(issuer);
  const reference = payment?.receipt ?? sale.reference;
  const type = payment ? "Payment receipt" : sale.kind === "invoice" ? "Invoice" : "Quotation";
  content.fields.recipientName = sale.customer;
  content.fields.issueDate = payment?.paidOn ?? sale.issueDate;
  content.fields.documentNumber = reference;
  // Always require the author to opt in to including a signatory for this exact document.
  if (style) content.formatting.stationery = { ...style, signatory: "" };
  if (payment) {
    content.blocks = [
      {
        id: "payment",
        type: "paragraph",
        rows: [],
        text:
          "Received " +
          formatNaira(payment.amountKobo) +
          " from " +
          sale.customer +
          " on " +
          formatDay(payment.paidOn) +
          " towards invoice " +
          sale.reference +
          ".\nPayment reference " +
          payment.reference +
          "." +
          (payment.balanceAfterKobo === undefined
            ? ""
            : "\nInvoice balance when this payment was recorded " +
              formatNaira(payment.balanceAfterKobo) +
              "."),
      },
    ];
  } else {
    content.fields.dueDate = sale.dueDate;
    const input = {
      kind: sale.kind,
      lines: sale.lines.map(({ description, quantity, unitPriceKobo }) => ({
        description,
        quantity,
        unitPriceKobo,
      })),
      taxAmountKobo: null,
      discountKobo: null,
      taxLabel: "",
      amountDueKobo: null,
    };
    content.financialInput = input;
    content.blocks = financialBlocks(input);
  }
  return { title: type + " — " + reference, content };
}
