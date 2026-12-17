import { emptyFormData } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { lineTotal } from "@workspace/valo-core/money";
import { withoutSignatory } from "./document-copy";
import type { CanonicalDocument } from "@workspace/api-client-react";
import { GUIDED_TEMPLATE_IDS, type GuidedData, type GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import {
  compileGuidedContent,
  emptyGuidedData,
  guidedDataFromBlocks,
  guidedFieldIssue,
} from "@workspace/valo-core/guided-runtime";

export type ConversionTargetId = "TPL-01" | "TPL-03" | "TPL-05" | "TPL-12" | "TPL-16";

export type DocumentConversionOption = {
  targetId: ConversionTargetId;
  label: string;
  description: string;
  defaultTitle: string;
};

/**
 * A guided document's answers: a v1 form's, read from its blocks, or a v2 form's (forms v2), which
 * asks v1's questions by the same names, so a conversion reads either alike.
 */
function readGuided(content: CanonicalDocument): Pick<GuidedData, "templateId" | "values" | "tables"> | null {
  if (content.formAnswers) {
    const { templateId, values, tables } = content.formAnswers;
    return (GUIDED_TEMPLATE_IDS as readonly string[]).includes(templateId)
      ? { templateId: templateId as GuidedTemplateId, values, tables }
      : null;
  }
  try {
    return guidedDataFromBlocks(content.blocks);
  } catch {
    // Unsupported or altered guided metadata offers no automatic conversion.
    return null;
  }
}

/**
 * What a converted document keeps of the one it is made from. A form document's own parts (forms
 * v2), its wording, answers and kept passages, stay with it: the new document takes only its note
 * and its formatting. Any other document passes its own text through, as before.
 */
function keptFrom(content: CanonicalDocument): CanonicalDocument {
  content = withoutSignatory(content);
  if (!content.formAnswers) return content;
  const { formAnswers: _answers, ...rest } = content;
  return { ...rest, blocks: [], selectedClauses: [] };
}

function copyIfValid(target: GuidedData, fieldId: string, raw: string | undefined) {
  const value = raw?.trim() ?? "";
  if (!value) return;
  const field = GUIDED_SPECS_V1[target.templateId].fields.find((f) => f.id === fieldId);
  if (!field || guidedFieldIssue(field, value)) return;
  target.values[fieldId] = value;
}

/** Computes an invoice's exact kobo total from its items, discount, and tax when all are valid. */
function invoiceTotalKobo(source: Pick<GuidedData, "values" | "tables">): string | null {
  const rows = source.tables.items ?? [];
  if (!rows.length) return null;
  let subtotal = 0n;
  try {
    for (const row of rows) {
      if (!row.quantity?.trim() || !row.unitPriceKobo?.trim()) return null;
      subtotal += lineTotal(row.quantity.trim(), row.unitPriceKobo.trim());
    }
  } catch {
    // Incomplete or non-numeric item rows leave the invoice amount empty for manual entry.
    return null;
  }
  const discount =
    source.values.discountMode === "supplied" && /^[0-9]+$/.test(source.values.discountKobo ?? "")
      ? BigInt(source.values.discountKobo!)
      : 0n;
  const tax =
    source.values.taxMode === "supplied" && /^[0-9]+$/.test(source.values.taxAmountKobo ?? "")
      ? BigInt(source.values.taxAmountKobo!)
      : 0n;
  if (discount > subtotal) return null;
  const total = subtotal - discount + tax;
  return total > 0n ? String(total) : null;
}

const SHARED_EMPLOYMENT_FIELDS = [
  "issuerName",
  "issuerAddress",
  "recipientName",
  "recipientAddress",
  "role",
  "reportsTo",
  "duties",
  "workplace",
  "startDate",
  "termType",
  "endDate",
  "terminationTerms",
  "grossPayKobo",
  "payPeriod",
  "payBasis",
  "hours",
  "leaveTerms",
  "benefits",
  "probation",
  "probationTerms",
  "policies",
  "legalChecks",
] as const;

/**
 * Returns the next natural workflow document conversions for a saved guided document:
 * - Quotation (TPL-02) -> Invoice (TPL-01)
 * - Invoice (TPL-01) -> Payment receipt (TPL-03), Payment reminder letter (TPL-12), Delivery note (TPL-05)
 * - Purchase order (TPL-04) -> Delivery note (TPL-05)
 * - Offer letter (TPL-17) -> Employment contract (TPL-16)
 */
export function availableConversions(content: CanonicalDocument): DocumentConversionOption[] {
  const guided = readGuided(content);
  if (!guided) return [];
  if (guided.templateId === "TPL-02") {
    return [
      {
        targetId: "TPL-01",
        label: "Turn into an Invoice",
        description:
          "Copies your business details, customer, scope, and line items. Leaves the invoice reference and dates blank for you to confirm.",
        defaultTitle: "Invoice",
      },
    ];
  }
  if (guided.templateId === "TPL-01") {
    return [
      {
        targetId: "TPL-03",
        label: "Issue a Receipt",
        description:
          "Copies your business details, payer, and invoice reference. Leaves payment date, amount received, method, and confirmation blank.",
        defaultTitle: "Receipt",
      },
      {
        targetId: "TPL-12",
        label: "Send a Payment Reminder",
        description:
          "Copies your business details, customer, invoice dates, billing basis and total. Leaves payment allocations and reminder date for you to confirm.",
        defaultTitle: "Payment reminder letter",
      },
      {
        targetId: "TPL-05",
        label: "Create a Delivery Note",
        description:
          "Copies your business details, customer, reference and item quantities. Leaves dispatch/receipt status blank until delivery happens.",
        defaultTitle: "Delivery note",
      },
    ];
  }
  if (guided.templateId === "TPL-04") {
    return [
      {
        targetId: "TPL-05",
        label: "Create a Delivery Note",
        description:
          "Copies order parties, delivery destination, reference and ordered item quantities. Leaves delivery status blank for confirmation.",
        defaultTitle: "Delivery note",
      },
    ];
  }
  if (guided.templateId === "TPL-17") {
    return [
      {
        targetId: "TPL-16",
        label: "Turn into Employment Contract",
        description:
          "Copies the agreed role, pay, hours, leave and term details from this offer. Leaves contract reference, confidentiality, grievance and final review for you to confirm.",
        defaultTitle: "Employment contract",
      },
    ];
  }
  return [];
}

/**
 * Converts a saved guided document to its next workflow step (v1 fallback) without inventing dates,
 * references, payment confirmations, delivery statuses, or legal sign-offs.
 */
export function convertGuidedDocument(
  content: CanonicalDocument,
  targetId: ConversionTargetId,
): { title: string; content: CanonicalDocument } | null {
  const source = readGuided(content);
  if (!source) return null;

  if (source.templateId === "TPL-02" && targetId === "TPL-01") {
    const next = emptyGuidedData("TPL-01");
    for (const id of [
      "issuerName",
      "issuerAddress",
      "recipientName",
      "recipientAddress",
      "taxMode",
      "taxAmountKobo",
      "taxLabel",
      "taxBasis",
      "discountMode",
      "discountKobo",
      "notes",
    ]) {
      copyIfValid(next, id, source.values[id]);
    }
    copyIfValid(next, "billingBasis", source.values.scope);
    const sourceRows = source.tables.items ?? [];
    if (sourceRows.length > 0) {
      next.tables.items = sourceRows.map((row) => ({
        description: row.description ?? "",
        quantity: row.quantity ?? "",
        unit: row.unit ?? "",
        otherUnit: row.otherUnit ?? "",
        unitPriceKobo: row.unitPriceKobo ?? "",
      }));
    }
    const customer = source.values.recipientName?.trim();
    return {
      title: customer ? `Invoice — ${customer}`.slice(0, 120) : "Invoice",
      content: compileGuidedContent(next, keptFrom(content)) as CanonicalDocument,
    };
  }

  if (source.templateId === "TPL-01" && targetId === "TPL-03") {
    const next = emptyGuidedData("TPL-03");
    for (const id of ["issuerName", "issuerAddress", "recipientName", "recipientAddress"]) {
      copyIfValid(next, id, source.values[id]);
    }
    const invNumber = source.values.documentNumber?.trim();
    const billing = source.values.billingBasis?.trim();
    const purpose = invNumber
      ? billing
        ? `Payment for invoice ${invNumber}: ${billing}`.slice(0, 5000)
        : `Payment for invoice ${invNumber}`
      : (billing ?? "");
    copyIfValid(next, "purpose", purpose);
    const payer = source.values.recipientName?.trim();
    return {
      title: payer ? `Receipt — ${payer}`.slice(0, 120) : "Receipt",
      content: compileGuidedContent(next, keptFrom(content)) as CanonicalDocument,
    };
  }

  if (source.templateId === "TPL-01" && targetId === "TPL-12") {
    const next = emptyGuidedData("TPL-12");
    for (const id of [
      "issuerName",
      "issuerAddress",
      "recipientName",
      "recipientAddress",
      "paymentInstructions",
    ]) {
      copyIfValid(next, id, source.values[id]);
    }
    copyIfValid(next, "invoiceIssueDate", source.values.issueDate);
    copyIfValid(next, "invoiceDueDate", source.values.dueDate);
    const invNumber = source.values.documentNumber?.trim();
    const billing = source.values.billingBasis?.trim();
    const basis = invNumber
      ? billing
        ? `Invoice ${invNumber}: ${billing}`.slice(0, 5000)
        : `Invoice ${invNumber}`
      : (billing ?? "");
    copyIfValid(next, "billingBasis", basis);
    const total = invoiceTotalKobo(source);
    if (total) copyIfValid(next, "invoiceAmountKobo", total);
    const customer = source.values.recipientName?.trim();
    return {
      title: customer ? `Payment reminder — ${customer}`.slice(0, 120) : "Payment reminder letter",
      content: compileGuidedContent(next, keptFrom(content)) as CanonicalDocument,
    };
  }

  if ((source.templateId === "TPL-01" || source.templateId === "TPL-04") && targetId === "TPL-05") {
    const next = emptyGuidedData("TPL-05");
    for (const id of ["issuerName", "issuerAddress", "recipientName", "recipientAddress"]) {
      copyIfValid(next, id, source.values[id]);
    }
    if (source.templateId === "TPL-04") {
      copyIfValid(next, "destination", source.values.deliveryLocation);
    } else {
      copyIfValid(next, "destination", source.values.recipientAddress);
    }
    const sourceRows = source.tables.items ?? [];
    if (sourceRows.length > 0) {
      next.tables.deliveryItems = sourceRows.map((row) => ({
        description: row.description ?? "",
        quantity: row.quantity ?? "",
        unit: row.unit ?? "",
        otherUnit: row.otherUnit ?? "",
        condition: "",
      }));
    }
    const party = source.values.recipientName?.trim();
    return {
      title: party ? `Delivery note — ${party}`.slice(0, 120) : "Delivery note",
      content: compileGuidedContent(next, keptFrom(content)) as CanonicalDocument,
    };
  }

  if (source.templateId === "TPL-17" && targetId === "TPL-16") {
    const next = emptyGuidedData("TPL-16");
    for (const id of SHARED_EMPLOYMENT_FIELDS) {
      copyIfValid(next, id, source.values[id]);
    }
    const employee = source.values.recipientName?.trim();
    return {
      title: employee ? `Employment contract — ${employee}`.slice(0, 120) : "Employment contract",
      content: compileGuidedContent(next, keptFrom(content)) as CanonicalDocument,
    };
  }

  return null;
}

/**
 * Converts a saved guided document into v2 form answers when the target template has a released v2 form,
 * preserving the released template's own wording and mapping v2-only cross-reference fields cleanly.
 */
export function convertGuidedFormAnswers(
  content: CanonicalDocument,
  targetId: ConversionTargetId,
): { title: string; formAnswers: GuidedDataV2 } | null {
  const source = readGuided(content);
  const targetSpec = GUIDED_SPECS_V2[targetId];
  if (!source || !targetSpec) return null;

  const copyIntoV2 = (target: GuidedDataV2, fieldId: string, raw: string | undefined) => {
    const value = raw?.trim() ?? "";
    if (!value) return;
    const field = targetSpec.fields.find((f) => f.id === fieldId);
    if (!field || guidedFieldIssue(field, value)) return;
    target.values[fieldId] = value;
  };

  if (source.templateId === "TPL-02" && targetId === "TPL-01") {
    const next = emptyFormData(targetSpec);
    for (const id of [
      "issuerName",
      "issuerAddress",
      "recipientName",
      "recipientAddress",
      "taxMode",
      "taxAmountKobo",
      "taxLabel",
      "taxBasis",
      "discountMode",
      "discountKobo",
      "notes",
    ]) {
      copyIntoV2(next, id, source.values[id]);
    }
    copyIntoV2(next, "billingBasis", source.values.scope);
    copyIntoV2(next, "relatedReference", source.values.documentNumber);
    const sourceRows = source.tables.items ?? [];
    if (sourceRows.length > 0) {
      next.tables.items = sourceRows.map((row) => ({
        description: row.description ?? "",
        quantity: row.quantity ?? "",
        unit: row.unit ?? "",
        otherUnit: row.otherUnit ?? "",
        unitPriceKobo: row.unitPriceKobo ?? "",
      }));
    }
    const customer = source.values.recipientName?.trim();
    return {
      title: customer ? `Invoice — ${customer}`.slice(0, 120) : "Invoice",
      formAnswers: next,
    };
  }

  if (source.templateId === "TPL-01" && targetId === "TPL-03") {
    const next = emptyFormData(targetSpec);
    for (const id of ["issuerName", "issuerAddress", "recipientName", "recipientAddress"]) {
      copyIntoV2(next, id, source.values[id]);
    }
    const invNumber = source.values.documentNumber?.trim();
    const billing = source.values.billingBasis?.trim();
    const purpose = invNumber
      ? billing
        ? `Payment for invoice ${invNumber}: ${billing}`.slice(0, 5000)
        : `Payment for invoice ${invNumber}`
      : (billing ?? "");
    copyIntoV2(next, "purpose", purpose);
    copyIntoV2(next, "relatedReference", invNumber);
    const payer = source.values.recipientName?.trim();
    return {
      title: payer ? `Receipt — ${payer}`.slice(0, 120) : "Receipt",
      formAnswers: next,
    };
  }

  if (source.templateId === "TPL-01" && targetId === "TPL-12") {
    const next = emptyFormData(targetSpec);
    for (const id of [
      "issuerName",
      "issuerAddress",
      "recipientName",
      "recipientAddress",
      "paymentInstructions",
    ]) {
      copyIntoV2(next, id, source.values[id]);
    }
    const invNumber = source.values.documentNumber?.trim();
    copyIntoV2(next, "invoiceReference", invNumber);
    copyIntoV2(next, "invoiceIssueDate", source.values.issueDate);
    copyIntoV2(next, "invoiceDueDate", source.values.dueDate);
    copyIntoV2(next, "billingBasis", source.values.billingBasis || (invNumber ? `Invoice ${invNumber}` : ""));
    const total = invoiceTotalKobo(source);
    if (total) copyIntoV2(next, "invoiceAmountKobo", total);
    const customer = source.values.recipientName?.trim();
    return {
      title: customer ? `Payment reminder — ${customer}`.slice(0, 120) : "Payment reminder letter",
      formAnswers: next,
    };
  }

  if ((source.templateId === "TPL-01" || source.templateId === "TPL-04") && targetId === "TPL-05") {
    const next = emptyFormData(targetSpec);
    for (const id of ["issuerName", "issuerAddress", "recipientName", "recipientAddress"]) {
      copyIntoV2(next, id, source.values[id]);
    }
    copyIntoV2(next, "relatedOrder", source.values.documentNumber);
    copyIntoV2(
      next,
      "destination",
      source.templateId === "TPL-04" ? source.values.deliveryLocation : source.values.recipientAddress,
    );
    const sourceRows = source.tables.items ?? [];
    if (sourceRows.length > 0) {
      next.tables.deliveryItems = sourceRows.map((row) => ({
        description: row.description ?? "",
        quantity: row.quantity ?? "",
        unit: row.unit ?? "",
        otherUnit: row.otherUnit ?? "",
        condition: "",
      }));
    }
    const party = source.values.recipientName?.trim();
    return {
      title: party ? `Delivery note — ${party}`.slice(0, 120) : "Delivery note",
      formAnswers: next,
    };
  }

  if (source.templateId === "TPL-17" && targetId === "TPL-16") {
    const next = emptyFormData(targetSpec);
    for (const id of SHARED_EMPLOYMENT_FIELDS) {
      copyIntoV2(next, id, source.values[id]);
    }
    const employee = source.values.recipientName?.trim();
    return {
      title: employee ? `Employment contract — ${employee}`.slice(0, 120) : "Employment contract",
      formAnswers: next,
    };
  }

  return null;
}
