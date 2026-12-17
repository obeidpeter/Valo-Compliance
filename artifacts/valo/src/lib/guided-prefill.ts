import type {
  BusinessDocument,
  CanonicalDocument,
  DocumentStationery,
  Profile,
} from "@workspace/api-client-react";
import type { GuidedData, GuidedTemplateId } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import { emptyGuidedData, guidedDataFromBlocks, guidedFieldIssue } from "@workspace/valo-core/guided-runtime";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import { formatKobo } from "@workspace/valo-core/money";
import type { FormText } from "@workspace/valo-core/form-text";
import { printedPage, printedPageText } from "@workspace/valo-core/printed-page";
import { stationeryIssuerAddress } from "@workspace/valo-core/sales";
import { finishedFileState } from "./api";
import { formatCount, formatDay } from "./format";
import type { FormValue } from "./form-view";

/** The questions of a document's form, of either version: a v2 form asks v1's questions, by reference. */
function formFields(current: FormValue) {
  return current.schemaVersion === 2
    ? (GUIDED_SPECS_V2[current.templateId]?.fields ?? [])
    : GUIDED_SPECS_V1[current.templateId].fields;
}

/** A saved document's answers, from a form of either version, or null for one typed by hand. */
function savedAnswers(doc: Pick<BusinessDocument, "content">): Record<string, string> | null {
  if (doc.content.formAnswers) return doc.content.formAnswers.values;
  try {
    return guidedDataFromBlocks(doc.content.blocks)?.values ?? null;
  } catch {
    // Unsupported block shapes are read as a document typed by hand: only its header is reused.
    return null;
  }
}

/**
 * Sender/issuer fields that a business owner may explicitly choose to copy from an earlier saved
 * document into a new guided document. Recipient, reference, date, line-item, tax, and
 * acknowledgement fields are intentionally excluded.
 */
export const REUSABLE_ISSUER_FIELD_IDS = [
  "issuerName",
  "issuerAddress",
  "issuerLegalForm",
  "issuerRegistration",
  "paymentInstructions",
] as const;

export type ReusableIssuerFieldId = (typeof REUSABLE_ISSUER_FIELD_IDS)[number];

export type ReusableIssuerDetails = Partial<Record<ReusableIssuerFieldId, string>>;

/** Counterparty/customer fields that a business owner may explicitly choose to reuse for repeat billing. */
export const REUSABLE_CUSTOMER_FIELD_IDS = [
  "recipientName",
  "recipientAddress",
  "recipientLegalForm",
  "recipientRegistration",
] as const;

export type ReusableCustomerFieldId = (typeof REUSABLE_CUSTOMER_FIELD_IDS)[number];

export type ReusableCustomerDetails = Partial<Record<ReusableCustomerFieldId, string>>;

/**
 * Returns the trimmed saved business name when it is valid to prefill as a document's issuing
 * business, employer, or first-party name — never returning blanks, placeholder markers, or values
 * that violate guided field constraints.
 */
export function savedBusinessName(profile: Pick<Profile, "businessName"> | null | undefined): string {
  const candidate = profile?.businessName?.trim() ?? "";
  if (!candidate) return "";
  const issuerField = GUIDED_SPECS_V1["TPL-01"].fields.find((field) => field.id === "issuerName");
  if (!issuerField || guidedFieldIssue(issuerField, candidate)) return "";
  return candidate;
}

/**
 * Builds initial guided answers for a new document, carrying forward only the business owner's
 * saved business name (`issuerName`). Legal-form authority assumptions, street addresses, governing
 * jurisdiction, dates, amounts, and counterparty details stay empty so Valo never assumes or clears
 * required facts the owner has not confirmed for this document.
 */
export function prefillGuidedData(
  templateId: GuidedTemplateId,
  profile: Pick<Profile, "businessName"> | null | undefined,
  stationery?: DocumentStationery | null | undefined,
): GuidedData {
  const data = emptyGuidedData(templateId);
  const fields = GUIDED_SPECS_V1[templateId].fields;
  const assign = (fieldId: string, raw: string | undefined) => {
    const candidate = raw?.trim() ?? "";
    if (!candidate) return;
    const field = fields.find((item) => item.id === fieldId);
    if (field && !guidedFieldIssue(field, candidate)) {
      data.values[fieldId] = candidate;
    }
  };
  assign("issuerName", savedBusinessName(profile) || stationery?.heading);
  if (stationery) {
    assign("issuerAddress", stationeryIssuerAddress(stationery));
    assign("issuerRegistration", stationery.registrationNumber);
    assign("paymentInstructions", stationery.bankInstructions);
    assign("replyContact", [stationery.email?.trim(), stationery.phone?.trim()].filter(Boolean).join(" · "));
  }
  return data;
}

/** Extracts confirmed sender/issuer details from a previously saved document for opt-in reuse. */
export function extractReusableIssuerDetails(doc: Pick<BusinessDocument, "content">): ReusableIssuerDetails {
  const details: ReusableIssuerDetails = {};
  const answers = savedAnswers(doc);
  if (answers) {
    for (const id of REUSABLE_ISSUER_FIELD_IDS) {
      const value = answers[id]?.trim();
      if (value) details[id] = value;
    }
    return details;
  }
  const issuerName = doc.content.fields.issuerName.trim();
  if (issuerName) details.issuerName = issuerName;
  return details;
}

/**
 * Applies explicitly chosen sender/issuer details onto a guided document's answers, keeping only
 * fields defined on the target template that satisfy field validation.
 */
export function applyIssuerDetailsToGuided<T extends FormValue>(
  current: T,
  details: ReusableIssuerDetails,
): { data: T; appliedLabels: string[] } {
  const fields = formFields(current);
  const values = { ...current.values };
  const appliedLabels: string[] = [];

  for (const id of REUSABLE_ISSUER_FIELD_IDS) {
    const candidate = details[id]?.trim();
    if (!candidate) continue;
    const field = fields.find((item) => item.id === id);
    if (!field || guidedFieldIssue(field, candidate)) continue;
    values[id] = candidate;
    appliedLabels.push(field.label);
  }

  return { data: { ...current, values }, appliedLabels };
}

/** Extracts counterparty/customer details from a saved document for opt-in repeat billing reuse. */
export function extractReusableCustomerDetails(
  doc: Pick<BusinessDocument, "content">,
): ReusableCustomerDetails {
  const details: ReusableCustomerDetails = {};
  const answers = savedAnswers(doc);
  if (answers) {
    for (const id of REUSABLE_CUSTOMER_FIELD_IDS) {
      const value = answers[id]?.trim();
      if (value) details[id] = value;
    }
    return details;
  }
  const recipientName = doc.content.fields.recipientName.trim();
  if (recipientName) details.recipientName = recipientName;
  return details;
}

/** Applies explicitly selected customer/counterparty details onto a guided document's answers. */
export function applyCustomerDetailsToGuided<T extends FormValue>(
  current: T,
  details: ReusableCustomerDetails,
): { data: T; appliedLabels: string[] } {
  const fields = formFields(current);
  const values = { ...current.values };
  const appliedLabels: string[] = [];

  for (const id of REUSABLE_CUSTOMER_FIELD_IDS) {
    const candidate = details[id]?.trim();
    if (!candidate) continue;
    const field = fields.find((item) => item.id === id);
    if (!field || guidedFieldIssue(field, candidate)) continue;
    values[id] = candidate;
    appliedLabels.push(field.label);
  }

  return { data: { ...current, values }, appliedLabels };
}

/** Returns deduplicated customer/recipient names extracted from previously saved documents. */
export function uniqueSavedCustomerNames(docs: readonly Pick<BusinessDocument, "content">[]): string[] {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const doc of docs) {
    const name = extractReusableCustomerDetails(doc).recipientName?.trim();
    if (!name) continue;
    const norm = name.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    names.push(name);
  }
  return names;
}

/** Pending edits have no saved version. A printout or copy of them stays marked as a draft. */
export function previewPage(
  title: string,
  content: CanonicalDocument,
  revision: number | null,
  formText?: FormText | null,
) {
  const finished = revision !== null && finishedFileState(content, formText) === "complete";
  const page = printedPage(
    { title, content },
    revision ?? 0,
    finished ? "business_finished" : "business_draft",
  );
  return revision === null ? { ...page, savedLine: "Valo · Unsaved preview" } : page;
}

/**
 * "Copy text": the document's printed page as plain text, for quick copy-paste into WhatsApp or email.
 * It says what the preview and the files say, word for word, from the same description
 * (docs/architecture/editor.md): the notice the file would carry now, the title and its version, the
 * details, then the document itself.
 */
export function formatDocumentPlainText(
  title: string,
  content: CanonicalDocument,
  revision: number | null,
  formText?: FormText | null,
): string {
  return printedPageText(previewPage(title, content, revision, formText));
}

/**
 * Concise plain-text summary for quick pasting into WhatsApp or email: title, status, key parties
 * and dates, computed financial totals when present, and a short non-advisory note.
 */
export function formatDocumentShareSummary(
  title: string,
  content: CanonicalDocument,
  revision: number | null,
  formText?: FormText | null,
): string {
  const finished = revision !== null && finishedFileState(content, formText) === "complete";
  const heading = title.trim() || "Untitled document";
  const status =
    revision === null ? "Unsaved preview" : `${finished ? "Completed draft" : "Draft"}, version ${revision}`;
  const lines: string[] = [`${heading} (${status})`];

  const { issuerName, recipientName, documentNumber, issueDate, dueDate, notes } = content.fields;
  if (issuerName.trim()) lines.push(`From: ${issuerName.trim()}`);
  if (recipientName.trim()) lines.push(`To: ${recipientName.trim()}`);
  if (documentNumber.trim()) lines.push(`Reference: ${documentNumber.trim()}`);
  if (issueDate.trim()) lines.push(`Date: ${formatDay(issueDate.trim())}`);
  if (dueDate.trim()) lines.push(`Due date: ${formatDay(dueDate.trim())}`);

  const itemsBlock = content.blocks.find(
    (b) => b.type === "table" && (b.id === "financial-items-v1" || b.id.endsWith(":calc:financial-items-v1")),
  );
  const v2Answers = content.formAnswers as GuidedDataV2 | undefined;
  const v2Spec = v2Answers ? GUIDED_SPECS_V2[v2Answers.templateId as GuidedTemplateId] : undefined;
  const v1Answers = (() => {
    try {
      return guidedDataFromBlocks(content.blocks);
    } catch {
      return null;
    }
  })();

  let itemCount = itemsBlock ? Math.max(0, itemsBlock.rows.length - 1) : 0;
  if (itemCount === 0) {
    const answerRows = v2Answers?.tables?.items ?? v1Answers?.tables?.items;
    if (answerRows) {
      itemCount = answerRows.filter((row) =>
        Object.values(row).some((value) => value.trim().length > 0),
      ).length;
    }
  }
  if (itemCount > 0) {
    lines.push(`Items: ${formatCount(itemCount)}`);
  }

  const summaryBlock = content.blocks.find(
    (b) =>
      b.type === "table" && (b.id === "financial-summary-v1" || b.id.endsWith(":calc:financial-summary-v1")),
  );
  let hasFinancialSummary = false;
  if (summaryBlock && summaryBlock.rows.length > 1) {
    const dataRows = summaryBlock.rows.slice(1).filter((row) => row.length >= 2 && row[0] && row[1]);
    const keyRows =
      dataRows.length <= 4
        ? dataRows
        : dataRows.filter(([label]) =>
            /^(subtotal|draft total|amount recorded due|recorded balance)/i.test(label!.trim()),
          );
    for (const [label, value] of keyRows.length ? keyRows : dataRows.slice(-2)) {
      lines.push(`${label!.trim()}: ${value!.trim()}`);
      hasFinancialSummary = true;
    }
  } else if (v2Answers && v2Spec) {
    const calc = v2Spec.calculated;
    const subtotal = calc?.["calc.subtotal"]?.(v2Answers);
    const discount = calc?.["calc.discount"]?.(v2Answers);
    const total = calc?.["calc.total"]?.(v2Answers);
    if (subtotal) {
      lines.push(`Subtotal: ${subtotal}`);
      hasFinancialSummary = true;
    }
    if (discount) {
      lines.push(`Discount: ${discount}`);
      hasFinancialSummary = true;
    }
    const taxKobo = v2Answers.values.taxAmountKobo?.trim();
    if (v2Answers.values.taxMode === "supplied" && taxKobo && /^(0|[1-9]\d{0,23})$/.test(taxKobo)) {
      const taxLabel = v2Answers.values.taxLabel?.trim() || "Tax";
      lines.push(`${taxLabel}: ${formatKobo(taxKobo)}`);
      hasFinancialSummary = true;
    }
    if (total) {
      lines.push(`Total: ${total}`);
      hasFinancialSummary = true;
    }
    const receivedKobo = v2Answers.values.receivedKobo?.trim();
    if (receivedKobo && /^(0|[1-9]\d{0,23})$/.test(receivedKobo)) {
      lines.push(`Amount received: ${formatKobo(receivedKobo)}`);
      hasFinancialSummary = true;
    }
  } else if (v1Answers?.values?.receivedKobo) {
    const receivedKobo = v1Answers.values.receivedKobo.trim();
    if (/^(0|[1-9]\d{0,23})$/.test(receivedKobo)) {
      lines.push(`Amount received: ${formatKobo(receivedKobo)}`);
      hasFinancialSummary = true;
    }
  }

  if (!hasFinancialSummary && notes.trim()) {
    const compact = notes.trim().replace(/\s+/g, " ");
    lines.push(`Notes: ${compact.length > 180 ? `${compact.slice(0, 177).trimEnd()}…` : compact}`);
  }

  lines.push("");
  lines.push("Prepared in Valo. Your own draft — not legal, tax or accounting advice.");
  return lines.join("\n");
}
