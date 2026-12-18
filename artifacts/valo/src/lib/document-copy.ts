import type { CanonicalDocument } from "@workspace/api-client-react";
import { compileGuidedContent, guidedDataFromBlocks } from "@workspace/valo-core/guided-runtime";
import type { GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";

/** Remove only an automatically added sale reference. Keep a customer's own title intact. */
export function anotherTitle({ title, content }: { title: string; content: CanonicalDocument }) {
  const reference = content.fields.documentNumber;
  for (const label of ["Quotation", "Invoice", "Payment receipt"])
    if (reference && title === label + " — " + reference) return label;
  return title;
}

/** A named sign-off applies only to the document the author chose it for. */
export function withoutSignatory(content: CanonicalDocument): CanonicalDocument {
  const stationery = content.formatting.stationery;
  return stationery?.signatory
    ? { ...content, formatting: { ...content.formatting, stationery: { ...stationery, signatory: "" } } }
    : content;
}

/** A receipt can reuse the two parties' details. The payment and the person's
 * acknowledgement must be recorded afresh, including the balance at that time. */
function receiptTransactionField(templateId: string, id: string) {
  return (
    templateId === "TPL-03" &&
    !["issuerName", "issuerAddress", "recipientName", "recipientAddress"].includes(id)
  );
}

/**
 * The content a new document starts with when it is made "like" a saved one: everything the saved
 * one holds, except its own reference and its dates, which are left blank so that the customer gives
 * the new document its own. Sign-offs and receipt details are chosen anew. Null when the saved
 * document's questions cannot be read, since a copy of it could not be trusted.
 */
export function anotherLike(content: CanonicalDocument): CanonicalDocument | null {
  // A form document (forms v2) is made like another through its form: see `anotherFormLike`.
  if (content.formAnswers) return null;
  content = withoutSignatory(content);
  let answers: ReturnType<typeof guidedDataFromBlocks>;
  try {
    answers = guidedDataFromBlocks(content.blocks);
  } catch {
    // The saved layout is unsupported or was altered. The editor says so; no copy is offered.
    return null;
  }
  if (!answers)
    return { ...content, fields: { ...content.fields, documentNumber: "", issueDate: "", dueDate: "" } };
  const values = { ...answers.values };
  for (const field of GUIDED_SPECS_V1[answers.templateId].fields)
    if (
      field.type === "date" ||
      field.id === "documentNumber" ||
      receiptTransactionField(answers.templateId, field.id)
    )
      values[field.id] = "";
  return compileGuidedContent({ ...answers, values }, content) as CanonicalDocument;
}

/** The questions that name one transaction, left blank in a copy. */
const REFERENCES: readonly string[] = [
  "documentNumber",
  "relatedReference",
  "invoiceReference",
  "relatedOrder",
];

/**
 * The answers a new form document (forms v2) starts with when it is made like a saved one: all of
 * the saved one's answers, except references, dates and transaction-specific receipt answers.
 * A reference names one transaction: the document's own, and the order, quotation or project a v2
 * invoice relates to. The new document fills the wording of its template's edition released at the
 * time. Null for a document not made from a v2 form, or from a form this site does not have.
 */
export function anotherFormLike(content: CanonicalDocument): GuidedDataV2 | null {
  const answers = content.formAnswers;
  const spec = answers && GUIDED_SPECS_V2[answers.templateId as GuidedTemplateId];
  if (!answers || !spec) return null;
  const values = { ...answers.values };
  for (const field of spec.fields)
    if (
      field.type === "date" ||
      REFERENCES.includes(field.id) ||
      receiptTransactionField(spec.templateId, field.id)
    )
      values[field.id] = "";
  return {
    schemaVersion: 2,
    templateId: spec.templateId,
    values,
    tables: structuredClone(answers.tables),
  };
}
