import type {
  BusinessContact,
  BusinessSale,
  BusinessPayment,
  CanonicalDocument,
  DocumentStationery,
  DocumentInput,
} from "@workspace/api-client-react";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { hasCashPayment } from "@workspace/valo-core/sales";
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
  contact?: Pick<BusinessContact, "contact" | "address">,
): DocumentInput {
  if (payment && !hasCashPayment(payment)) {
    throw new Error("A withholding tax credit alone cannot have a payment receipt.");
  }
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
    // author choose that date and the method (unless already recorded), and acknowledge this exact payment.
    v.paymentDate = payment.paidOn;
    v.receivedKobo = payment.amountKobo;
    v.paymentReference = payment.reference;
    if (payment.paymentMethod) {
      v.paymentMethod =
        payment.paymentMethod === "pos"
          ? "card"
          : payment.paymentMethod === "cheque"
            ? "other"
            : payment.paymentMethod;
    }
    v.purpose = "Payment towards invoice " + sale.reference + ".";
    const noteParts: string[] = [];
    if (payment.balanceAfterKobo !== undefined)
      noteParts.push(
        "Invoice balance when this payment was recorded " + formatNaira(payment.balanceAfterKobo) + ".",
      );
    if (payment.paymentMethod === "pos") noteParts.push("Payment method recorded: POS.");
    else if (payment.paymentMethod === "cheque") noteParts.push("Payment method recorded: Cheque.");
    if (payment.whtWithheldKobo && BigInt(payment.whtWithheldKobo) > 0n) {
      noteParts.push(
        "Withholding tax deducted by customer: " +
          formatNaira(payment.whtWithheldKobo) +
          (payment.whtCreditRef ? " (credit note ref: " + payment.whtCreditRef + ")" : "") +
          ".",
      );
    }
    if (noteParts.length) v.notes = noteParts.join(" ");
  } else {
    v.issueDate = sale.issueDate;
    if (sale.kind === "quotation") v.validUntil = sale.dueDate;
    else v.dueDate = sale.dueDate;
    if (sale.taxAmountKobo && BigInt(sale.taxAmountKobo) > 0n) {
      v.taxMode = "supplied";
      v.taxAmountKobo = sale.taxAmountKobo;
      if (sale.taxLabel?.trim()) v.taxLabel = sale.taxLabel.trim();
    } else {
      v.taxMode = "none";
    }
    if (sale.discountKobo && BigInt(sale.discountKobo) > 0n) {
      v.discountMode = "supplied";
      v.discountKobo = sale.discountKobo;
    } else {
      v.discountMode = "none";
    }
    if (sale.notes?.trim()) v.notes = sale.notes.trim();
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

/**
 * Create a pre-filled TPL-12 (Payment reminder letter) guided draft from an unpaid or overdue invoice.
 * Preserves recorded cash and WHT allocations without inventing late fees or confirming unverified payments.
 */
export function paymentReminderDraft(
  sale: BusinessSale,
  payments: readonly BusinessPayment[],
  issuer: string,
  today: string,
  style?: DocumentStationery,
  contact?: Pick<BusinessContact, "contact" | "address">,
): DocumentInput {
  const data = emptyGuidedData("TPL-12");
  const v = data.values;
  v.issuerName = issuer.trim() || style?.heading?.trim() || "";
  if (style?.address?.trim()) v.issuerAddress = style.address.trim();
  v.recipientName = sale.customer;
  const recipientDetails = [contact?.address?.trim(), contact?.contact?.trim()].filter(Boolean).join("\n");
  if (recipientDetails) v.recipientAddress = recipientDetails;
  v.documentNumber = "REM-" + sale.reference;
  v.issueDate = today;
  v.invoiceIssueDate = sale.issueDate;
  if (sale.dueDate) v.invoiceDueDate = sale.dueDate;
  v.balanceDate = today;
  const summaryLines = sale.lines
    .map((l) => l.description.trim())
    .filter(Boolean)
    .join(", ")
    .slice(0, 180);
  v.billingBasis = "Invoice " + sale.reference + (summaryLines ? " (" + summaryLines + ")" : "");
  v.invoiceAmountKobo = sale.totalKobo;
  const active = payments.filter((p) => !p.voidReason && p.invoiceId === sale.id);
  const allocations: { reference: string; amountKobo: string }[] = [];
  for (const p of active) {
    if (hasCashPayment(p)) {
      allocations.push({
        reference: `Receipt ${p.receipt} (${p.reference})`,
        amountKobo: p.amountKobo,
      });
    }
    if (p.whtWithheldKobo && BigInt(p.whtWithheldKobo) > 0n) {
      allocations.push({
        reference: `WHT credit${p.whtCreditRef ? " " + p.whtCreditRef : ""} (${p.receipt})`,
        amountKobo: p.whtWithheldKobo,
      });
    }
  }
  if (allocations.length > 0) {
    v.paymentsKnown = "listed";
    data.tables.payments = allocations;
  } else {
    v.paymentsKnown = "none";
  }
  const content = compileGuidedContent(data) as CanonicalDocument;
  if (style) content.formatting.stationery = { ...style, signatory: "" };
  return { title: "Payment reminder — " + sale.reference, content };
}
