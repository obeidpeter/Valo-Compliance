import type {
  BusinessContact,
  BusinessSale,
  BusinessPayment,
  CanonicalDocument,
  DocumentStationery,
  DocumentInput,
} from "@workspace/api-client-react";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { emptyFormData } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { hasCashPayment, stationeryIssuerAddress } from "@workspace/valo-core/sales";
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
  const issuerAddress = style ? stationeryIssuerAddress(style) : "";
  if (issuerAddress) v.issuerAddress = issuerAddress;
  if (!payment && sale.kind === "invoice" && style?.bankInstructions?.trim()) {
    v.paymentInstructions = style.bankInstructions.trim();
  }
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
  const issuerAddress = style ? stationeryIssuerAddress(style) : "";
  if (issuerAddress) v.issuerAddress = issuerAddress;
  if (style?.bankInstructions?.trim()) v.paymentInstructions = style.bankInstructions.trim();
  const reply = [style?.email?.trim(), style?.phone?.trim()].filter(Boolean).join(" · ");
  if (reply) v.replyContact = reply;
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

/**
 * Builds v2 form answers for a Sales Book invoice (TPL-01), quotation (TPL-02), or cash receipt (TPL-03)
 * so new documents started from the Sales Book use the released template's own wording whenever available.
 */
export function salesFormAnswers(
  sale: BusinessSale,
  payment: BusinessPayment | undefined,
  issuer: string,
  style?: DocumentStationery,
  contact?: Pick<BusinessContact, "contact" | "address">,
): { templateId: "TPL-01" | "TPL-02" | "TPL-03"; title: string; formAnswers: GuidedDataV2 } | null {
  if (payment && !hasCashPayment(payment)) {
    throw new Error("A withholding tax credit alone cannot have a payment receipt.");
  }
  const templateId = payment ? "TPL-03" : sale.kind === "invoice" ? "TPL-01" : "TPL-02";
  const spec = GUIDED_SPECS_V2[templateId];
  if (!spec) return null;
  const fallback = salesDraft(sale, payment, issuer, style, contact);
  const v2 = emptyFormData(spec);
  const allowedFields = new Set(spec.fields.map((f) => f.id));
  // Reuse the exact value mapping built for v1, filtering to v2's fields and adding v2 cross-references.
  const v1Values = (() => {
    const data = emptyGuidedData(templateId);
    const v = data.values;
    v.issuerName = issuer.trim() || style?.heading?.trim() || "";
    const issuerAddress = style ? stationeryIssuerAddress(style) : "";
    if (issuerAddress) v.issuerAddress = issuerAddress;
    if (!payment && sale.kind === "invoice" && style?.bankInstructions?.trim()) {
      v.paymentInstructions = style.bankInstructions.trim();
    }
    v.recipientName = sale.customer;
    const recipientDetails = [contact?.address?.trim(), contact?.contact?.trim()].filter(Boolean).join("\n");
    if (recipientDetails) v.recipientAddress = recipientDetails;
    v.documentNumber = payment?.receipt ?? sale.reference;
    if (payment) {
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
    }
    return v;
  })();
  for (const [k, val] of Object.entries(v1Values)) {
    if (allowedFields.has(k) && val) v2.values[k] = val;
  }
  if (payment && allowedFields.has("relatedReference")) {
    v2.values.relatedReference = sale.reference;
  }
  if (!payment) {
    v2.tables.items = sale.lines.map(({ description, quantity, unitPriceKobo }) => ({
      description,
      quantity,
      unitPriceKobo,
      unit: "each",
      otherUnit: "",
    }));
  }
  return { templateId, title: fallback.title, formAnswers: v2 };
}

/** Builds v2 form answers for a TPL-12 payment reminder letter from an unpaid Sales Book invoice. */
export function paymentReminderFormAnswers(
  sale: BusinessSale,
  payments: readonly BusinessPayment[],
  issuer: string,
  today: string,
  style?: DocumentStationery,
  contact?: Pick<BusinessContact, "contact" | "address">,
): { templateId: "TPL-12"; title: string; formAnswers: GuidedDataV2 } | null {
  const spec = GUIDED_SPECS_V2["TPL-12"];
  if (!spec) return null;
  const v2 = emptyFormData(spec);
  const v = v2.values;
  v.issuerName = issuer.trim() || style?.heading?.trim() || "";
  const issuerAddress = style ? stationeryIssuerAddress(style) : "";
  if (issuerAddress) v.issuerAddress = issuerAddress;
  if (style?.bankInstructions?.trim()) v.paymentInstructions = style.bankInstructions.trim();
  const reply = [style?.email?.trim(), style?.phone?.trim()].filter(Boolean).join(" · ");
  if (reply) v.replyContact = reply;
  v.recipientName = sale.customer;
  const recipientDetails = [contact?.address?.trim(), contact?.contact?.trim()].filter(Boolean).join("\n");
  if (recipientDetails) v.recipientAddress = recipientDetails;
  v.issueDate = today;
  v.invoiceReference = sale.reference;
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
  v.creditsKobo = "0";
  const active = payments.filter((p) => !p.voidReason && p.invoiceId === sale.id);
  const allocations: { reference: string; amountKobo: string }[] = [];
  for (const p of active) {
    if (hasCashPayment(p)) {
      allocations.push({ reference: `Receipt ${p.receipt} (${p.reference})`, amountKobo: p.amountKobo });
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
    v2.tables.payments = allocations;
  } else {
    v.paymentsKnown = "none";
  }
  return { templateId: "TPL-12", title: "Payment reminder — " + sale.reference, formAnswers: v2 };
}
