import type {
  BusinessPayment,
  BusinessSale,
  CanonicalDocument,
  CustomerAITask,
  DocumentInput,
  DocumentStationery,
  FinancialInput,
} from "@workspace/api-client-react";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { emptyFormData } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { formatKobo } from "@workspace/valo-core/money";
import { hasCashPayment, stationeryIssuerAddress } from "@workspace/valo-core/sales";

export type AISalesImportResult = {
  fields: {
    recipientName: string;
    documentNumber: string;
    issueDate: string;
    dueDate: string;
  };
  lines: { text: string; send: boolean }[];
  financial: FinancialInput;
};

/**
 * Builds composer fields, fact notes, and exact-kobo FinancialInput from a Sales Book sale and its
 * recorded payments (including WHT credits). Never invents tax rates, fees, or unrecorded payments.
 */
export function aiInputsFromSalesInvoice(
  sale: BusinessSale,
  payments: readonly BusinessPayment[],
  task: CustomerAITask,
): AISalesImportResult {
  const fields = {
    recipientName: sale.customer,
    documentNumber: sale.reference,
    issueDate: sale.issueDate,
    dueDate: sale.dueDate ?? "",
  };

  if (task === "payment_reminder") {
    const active = payments.filter((p) => !p.voidReason && p.invoiceId === sale.id);
    const recordedPayments: { reference: string; amountKobo: string }[] = [];
    for (const p of active) {
      if (hasCashPayment(p)) {
        recordedPayments.push({
          reference: `Receipt ${p.receipt} (${p.reference})`,
          amountKobo: p.amountKobo,
        });
      }
      if (p.whtWithheldKobo && BigInt(p.whtWithheldKobo) > 0n) {
        recordedPayments.push({
          reference: `WHT credit${p.whtCreditRef ? ` ${p.whtCreditRef}` : ""} (${p.receipt})`,
          amountKobo: p.whtWithheldKobo,
        });
      }
    }
    const financial: FinancialInput = {
      kind: "payment_reminder",
      lines: [],
      taxAmountKobo: null,
      taxLabel: "VAT",
      discountKobo: null,
      amountDueKobo: null,
      paymentRecord: {
        invoiceAmountKobo: sale.totalKobo,
        payments: recordedPayments,
      },
    };
    const itemSummary = sale.lines
      .map((l) => l.description.trim())
      .filter(Boolean)
      .slice(0, 3)
      .join(", ");
    const duePhrase = sale.dueDate ? `, due on ${sale.dueDate}` : "";
    const note = `Payment follow-up for invoice ${sale.reference} issued on ${sale.issueDate}${duePhrase}${itemSummary ? ` (${itemSummary})` : ""}.`;
    const lines = [{ text: note, send: true }];
    if (sale.notes?.trim()) lines.push({ text: sale.notes.trim(), send: true });
    return { fields, lines, financial };
  }

  const financial: FinancialInput = {
    kind: task,
    lines: sale.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      unitPriceKobo: l.unitPriceKobo,
    })),
    taxAmountKobo: sale.taxAmountKobo && BigInt(sale.taxAmountKobo) > 0n ? sale.taxAmountKobo : null,
    taxLabel: sale.taxLabel?.trim() || "VAT",
    discountKobo: sale.discountKobo && BigInt(sale.discountKobo) > 0n ? sale.discountKobo : null,
    amountDueKobo: null,
  };
  const lines = sale.notes?.trim() ? [{ text: sale.notes.trim(), send: true }] : [{ text: "", send: true }];
  return { fields, lines, financial };
}

export type AIGuidedTemplateId = "TPL-01" | "TPL-02" | "TPL-12";

export function aiPreviewGuidedTemplate(task: CustomerAITask): AIGuidedTemplateId | null {
  if (task === "invoice") return "TPL-01";
  if (task === "quotation") return "TPL-02";
  if (task === "payment_reminder") return "TPL-12";
  return null;
}

const SKIPPED_NARRATIVE_IDS = new Set([
  "draft-opening",
  "payment-timing",
  "payment-reconciliation",
  "financial-items-v1",
  "financial-summary-v1",
]);

function extractNarrativeNotes(content: CanonicalDocument): string {
  const parts = content.blocks
    .filter((b) => b.type === "paragraph" && !SKIPPED_NARRATIVE_IDS.has(b.id) && b.text.trim())
    .map((b) => {
      const cleaned = b.text.trim().replace(/^#{1,4}\s+/, "");
      const lines = cleaned.split("\n");
      if (
        lines.length >= 2 &&
        lines[0]!.length <= 60 &&
        !/[.:;!?]$/.test(lines[0]!.trim()) &&
        !lines[1]!.trim()
      ) {
        return lines.slice(2).join("\n").trim() || cleaned;
      }
      return cleaned;
    })
    .filter(Boolean);
  return parts.join("\n\n").slice(0, 1200);
}

/**
 * Converts an AI drafting preview (invoice, quotation, or payment reminder) into guided form
 * answers (v2-first with v1 fallback DocumentInput) so users can continue in a clean finished form.
 */
export function aiPreviewToGuidedForm(
  task: CustomerAITask,
  title: string,
  content: CanonicalDocument,
  today: string,
  style?: DocumentStationery,
): {
  templateId: AIGuidedTemplateId;
  title: string;
  formAnswers: GuidedDataV2 | null;
  fallbackDocument: DocumentInput;
} | null {
  const templateId = aiPreviewGuidedTemplate(task);
  if (!templateId) return null;

  const f = content.fields;
  const fi = content.financialInput;
  const narrativeNotes = extractNarrativeNotes(content);
  const issuer = f.issuerName.trim() || style?.heading?.trim() || "";
  const issuerAddress = style ? stationeryIssuerAddress(style) : "";
  const replyContact = [style?.email?.trim(), style?.phone?.trim()].filter(Boolean).join(" · ");

  // Build v1 fallback DocumentInput
  const v1 = emptyGuidedData(templateId);
  const v = v1.values;
  v.issuerName = issuer;
  if (issuerAddress) v.issuerAddress = issuerAddress;
  if (style?.bankInstructions?.trim() && (templateId === "TPL-01" || templateId === "TPL-12")) {
    v.paymentInstructions = style.bankInstructions.trim();
  }
  if (replyContact && templateId === "TPL-12") v.replyContact = replyContact;
  v.recipientName = f.recipientName.trim();
  v.documentNumber = f.documentNumber.trim();

  if (templateId === "TPL-12") {
    v.issueDate = today;
    if (f.issueDate) v.invoiceIssueDate = f.issueDate;
    if (f.dueDate) v.invoiceDueDate = f.dueDate;
    v.balanceDate = today;
    v.billingBasis =
      (f.documentNumber.trim() ? `Invoice ${f.documentNumber.trim()}` : "") +
      (narrativeNotes ? (f.documentNumber.trim() ? " — " : "") + narrativeNotes.slice(0, 140) : "");
    if (fi?.paymentRecord?.invoiceAmountKobo) {
      v.invoiceAmountKobo = fi.paymentRecord.invoiceAmountKobo;
      if (fi.paymentRecord.payments.length > 0) {
        v.paymentsKnown = "listed";
        v1.tables.payments = fi.paymentRecord.payments.map((p) => ({
          reference: p.reference,
          amountKobo: p.amountKobo,
        }));
      } else {
        v.paymentsKnown = "none";
      }
    } else if (fi?.amountDueKobo) {
      v.invoiceAmountKobo = fi.amountDueKobo;
      v.paymentsKnown = "none";
    }
    const extraReminderNotes: string[] = [];
    if (fi?.disputedKobo && BigInt(fi.disputedKobo) > 0n) {
      extraReminderNotes.push(`Disputed portion noted: ${formatKobo(BigInt(fi.disputedKobo))}.`);
    }
    if (narrativeNotes) extraReminderNotes.push(narrativeNotes);
    if (extraReminderNotes.length) v.dispute = extraReminderNotes.join("\n\n").slice(0, 1200);
  } else {
    if (f.issueDate) v.issueDate = f.issueDate;
    if (templateId === "TPL-02") {
      if (f.dueDate) v.validUntil = f.dueDate;
    } else if (f.dueDate) {
      v.dueDate = f.dueDate;
    }
    if (fi?.taxAmountKobo && BigInt(fi.taxAmountKobo) > 0n) {
      v.taxMode = "supplied";
      v.taxAmountKobo = fi.taxAmountKobo;
      if (fi.taxLabel.trim()) v.taxLabel = fi.taxLabel.trim();
    } else {
      v.taxMode = "none";
    }
    if (fi?.discountKobo && BigInt(fi.discountKobo) > 0n) {
      v.discountMode = "supplied";
      v.discountKobo = fi.discountKobo;
    } else {
      v.discountMode = "none";
    }
    const adjustmentNotes: string[] = [];
    if (fi?.deliveryKobo && BigInt(fi.deliveryKobo) > 0n) {
      adjustmentNotes.push(`Agreed delivery: ${formatKobo(BigInt(fi.deliveryKobo))}.`);
    }
    if (fi?.discountPercent?.trim() && v.discountMode === "none") {
      adjustmentNotes.push(`Agreed discount percentage: ${fi.discountPercent.trim()}%.`);
    }
    if (fi?.taxPercent?.trim() && v.taxMode === "none") {
      adjustmentNotes.push(
        `User-specified tax percentage: ${fi.taxPercent.trim()}%` +
          (fi.taxBaseKobo && BigInt(fi.taxBaseKobo) > 0n
            ? ` on taxable base ${formatKobo(BigInt(fi.taxBaseKobo))}`
            : "") +
          ".",
      );
    }
    if (narrativeNotes) adjustmentNotes.push(narrativeNotes);
    if (adjustmentNotes.length) v.notes = adjustmentNotes.join("\n\n").slice(0, 1200);
    if (fi?.lines.length) {
      v1.tables.items = fi.lines.map((line) => ({
        description: line.description,
        quantity: line.quantity,
        unitPriceKobo: line.unitPriceKobo,
        unit: "each",
        otherUnit: "",
      }));
    }
  }

  const fallbackContent = compileGuidedContent(v1) as CanonicalDocument;
  if (style) fallbackContent.formatting.stationery = { ...style, signatory: "" };
  const cleanTitle = title.trim().slice(0, 160) || "Draft";

  const spec = GUIDED_SPECS_V2[templateId];
  let formAnswers: GuidedDataV2 | null = null;
  if (spec) {
    const v2 = emptyFormData(spec);
    const allowed = new Set(spec.fields.map((field) => field.id));
    for (const [key, val] of Object.entries(v)) {
      if (allowed.has(key) && val) v2.values[key] = val;
    }
    if (templateId === "TPL-12") {
      if (allowed.has("invoiceReference") && f.documentNumber.trim()) {
        v2.values.invoiceReference = f.documentNumber.trim();
      }
      if (allowed.has("creditsKobo")) v2.values.creditsKobo = "0";
      if (v1.tables.payments?.length) v2.tables.payments = v1.tables.payments;
    } else if (v1.tables.items?.length) {
      v2.tables.items = v1.tables.items;
    }
    formAnswers = v2;
  }

  return {
    templateId,
    title: cleanTitle,
    formAnswers,
    fallbackDocument: { title: cleanTitle, content: fallbackContent },
  };
}
