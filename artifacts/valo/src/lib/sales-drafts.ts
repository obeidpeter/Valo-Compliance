import type {
  BusinessContact,
  BusinessSale,
  BusinessPayment,
  CanonicalDocument,
  DocumentStationery,
  DocumentInput,
} from "@workspace/api-client-react";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { formatNaira } from "./format";

/**
 * A snapshot of one sale, using the same questions as a document conversion. These
 * questions can be completed without importing an edition's wording. The server
 * still checks the workspace's right to start the form and its completeness on export.
 */
export function salesDraft(
  sale: BusinessSale,
  payment: BusinessPayment | undefined,
  issuer: string,
  style?: DocumentStationery,
  contact?: Pick<BusinessContact, "contact" | "address"> | undefined,
): DocumentInput {
  const reference = payment?.receipt ?? sale.reference;
  const type = payment ? "Payment receipt" : sale.kind === "invoice" ? "Invoice" : "Quotation";
  const data = emptyGuidedData(payment ? "TPL-03" : sale.kind === "invoice" ? "TPL-01" : "TPL-02");
  const v = data.values;
  v.issuerName = issuer.trim() || style?.heading?.trim() || "";
  if (style?.address?.trim()) v.issuerAddress = style.address.trim();
  v.recipientName = sale.customer;
  const recipientDetails = [contact?.address?.trim(), contact?.contact?.trim()].filter(Boolean).join("\n");
  if (recipientDetails) v.recipientAddress = recipientDetails;
  v.documentNumber = reference;
  if (payment) {
    // The date of a payment need not be the date its receipt is issued. Let the
    // author choose that date and the method, and acknowledge this exact payment.
    v.paymentDate = payment.paidOn;
    v.receivedKobo = payment.amountKobo;
    v.paymentReference = payment.reference;
    v.purpose = "Payment towards invoice " + sale.reference + ".";
    if (payment.balanceAfterKobo !== undefined)
      v.notes =
        "Invoice balance when this payment was recorded " + formatNaira(payment.balanceAfterKobo) + ".";
  } else {
    v.issueDate = sale.issueDate;
    if (sale.kind === "quotation") v.validUntil = sale.dueDate;
    else v.dueDate = sale.dueDate;
    // Sales record final prices per described item, with no separate adjustments.
    v.taxMode = "none";
    v.discountMode = "none";
    data.tables.items = sale.lines.map(({ description, quantity, unitPriceKobo }) => ({
      description,
      quantity,
      unitPriceKobo,
      unit: "each",
      otherUnit: "",
    }));
  }
  const content = compileGuidedContent(data) as CanonicalDocument;
  if (style) content.formatting.stationery = { ...style, signatory: "" };
  return { title: type + " — " + reference, content };
}
