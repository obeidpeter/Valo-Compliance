/**
 * What a document's file prints around its blocks, and what it prints them as: the notice, the line
 * under the title, the fields with their names, and the blocks. The renderers in the API draw this
 * (docs/architecture/editor.md), and so can the web app's preview, without loading a renderer.
 */
import {
  DOCUMENT_FIELD_LABELS,
  GUIDED_DOCUMENT_NOTE,
  GUIDED_PREFIX,
  guidedRenderableBlocks,
  printedCalendarDate,
} from "./guided-runtime-v1";
import { GUIDED_V2_PREFIX } from "./guided-v2";
import { stationeryDetailsLine } from "./sales";

/** Printed at the top of a released guide's file and on every page of it. A guide is released in
 * development only, so the notice says so, as the template notice does. */
export const GUIDANCE_NOTICE =
  "GENERAL GUIDANCE — DEVELOPMENT RELEASE. General information, not legal advice and not a decision about your business. Check the official sources before you act.";
export const PRACTICAL_GUIDE_NOTICE =
  "PRACTICAL BUSINESS GUIDE — DEVELOPMENT RELEASE. The worked example is fictional. Check the details of your own transaction.";
/** Notice for an unpublished layout sample. */
export const GUIDANCE_DRAFT_NOTICE =
  "UNPUBLISHED DRAFT GUIDE — LAYOUT SAMPLE. This draft has not been reviewed or released. Do not rely on it.";
/** A guide's document ends with named parts ("What it covers: …"). Their blocks' ids start with this,
 * and a guide's file prints each part's name in bold. */
export const GUIDE_PART_PREFIX = "guide-";

/** Printed at the top of a customer's own document and on every page of it. The file may be read by
 * someone the customer sends it to, so it speaks of "the business". It still says what the notice
 * before it said: an incomplete draft (EDT-005), details nobody verified, and not proof of payment
 * or a government tax invoice (PAY-009), an official approval or legal advice. */
export const DRAFT_NOTICE =
  "INCOMPLETE DRAFT — details as the business entered them. Not proof of payment, a government tax invoice, an official approval or legal advice.";
/** Printed where the draft notice is, on a finished file: one made only of a complete version
 * (docs/architecture/finished-file.md). It keeps what the draft notice says of the details and of what
 * the file is not (EDP-008), and drops only the claim that it is an incomplete draft. The words are a
 * proposal for the owner. */
export const FINISHED_NOTICE =
  "Prepared with Valo from the details the business entered. Not proof of payment, a government tax invoice, an official approval or legal advice.";
export const TEMPLATE_NOTICE =
  "BLANK DEVELOPMENT TEMPLATE — complete with your own business information. Not regulatory guidance or verified business facts.";
export const PURCHASE_NOTICE =
  "VALO DEVELOPMENT PURCHASE RECEIPT — server-verified test transaction record only. Not proof of delivery, bank outcome, a government tax invoice or official approval.";
export const LIVE_PURCHASE_NOTICE =
  "Valo purchase receipt. Not a customer-generated business invoice, government receipt or official tax invoice.";
export type RenderMode =
  | "business_draft"
  | "business_finished"
  | "customer_statement"
  | "manual_template_pdf"
  | "template_sample"
  | "purchase_receipt"
  | "purchase_receipt_live"
  | "guidance"
  | "guidance_draft"
  | "practical_guide"
  /** A requirements-check rule's sheet: the sample files a rule on the reviewed route is released
   * with (docs/architecture/reviewed-route.md, part 3). It prints as a guide does, under the
   * guidance notice, and names the rule's version. */
  | "rule_sheet";
export const guide = (mode: RenderMode) =>
  mode === "guidance" || mode === "guidance_draft" || mode === "practical_guide" || mode === "rule_sheet";
/** A customer's own document, as a marked draft or as a finished file. */
export const customer = (mode: RenderMode) => mode === "business_draft" || mode === "business_finished";
const usesBrandStationery = (mode: RenderMode) =>
  customer(mode) || mode === "customer_statement" || mode === "manual_template_pdf";
/** A named part's name and the rest of its text, or nothing when the block is not one. */
export function guidePart(mode: RenderMode, block: { id: string; type: string; text: string }) {
  if (!guide(mode) || block.type !== "paragraph" || !block.id.startsWith(GUIDE_PART_PREFIX)) return null;
  const end = block.text.indexOf(":");
  return end > 0 && end <= 40
    ? { name: block.text.slice(0, end + 1), rest: block.text.slice(end + 1) }
    : null;
}
export const noticeFor = (mode: RenderMode) =>
  mode === "purchase_receipt_live"
    ? LIVE_PURCHASE_NOTICE
    : mode === "purchase_receipt"
      ? PURCHASE_NOTICE
      : mode === "template_sample"
        ? TEMPLATE_NOTICE
        : mode === "practical_guide"
          ? PRACTICAL_GUIDE_NOTICE
          : mode === "guidance" || mode === "rule_sheet"
            ? GUIDANCE_NOTICE
            : mode === "guidance_draft"
              ? GUIDANCE_DRAFT_NOTICE
              : mode === "business_finished" ||
                  mode === "customer_statement" ||
                  mode === "manual_template_pdf"
                ? FINISHED_NOTICE
                : DRAFT_NOTICE;
type Fields = Record<keyof typeof DOCUMENT_FIELD_LABELS, string>;
/** The line under a document's title. A customer's own document says "version", as the site does. A
 * template sample and a purchase receipt are left as they were: their words belong with the
 * templates' own review and with the purchases screen's. A guide names its own version, and a rule's
 * sheet the rule's. */
export const savedLine = (mode: RenderMode, revision: number) =>
  mode === "purchase_receipt_live"
    ? "Valo · Purchase receipt"
    : mode === "customer_statement"
      ? "Valo · Customer statement"
      : mode === "manual_template_pdf"
        ? `Valo · Template edition v${revision}`
        : mode === "rule_sheet"
          ? `Valo · Rule version ${revision}`
          : guide(mode)
            ? `Valo · Guide version ${revision}`
            : customer(mode)
              ? `Valo · Saved version ${revision}`
              : `Valo · Saved revision ${revision}`;
/**
 * A document's own fields as its file prints them, each with its name. A document made from
 * questions prints its note alone: its other fields are answers, printed with their questions.
 *
 * A customer's own document names each field as the editor does and prints a date with the month
 * as a word. A template sample and a purchase receipt are left as they were. A guide is something
 * to read, with no business details to fill in, so it prints none of them.
 */
export function printedFields(
  fields: Fields,
  guided: boolean,
  mode: RenderMode,
): (readonly [string, string])[] {
  if (guide(mode)) return [];
  if (mode === "purchase_receipt_live") {
    const labels: readonly (readonly [keyof Fields, string])[] = [
      ["issuerName", "Issued by"],
      ["documentNumber", "Order reference"],
      ["issueDate", "Issued on"],
      ["notes", "Notes"],
    ];
    return labels.flatMap(([key, label]) => {
      const raw = fields[key]?.trim() ?? "";
      if (!raw) return [];
      const value = key === "issueDate" ? printedCalendarDate(raw) : raw;
      return [[label, value] as const];
    });
  }
  if (mode === "customer_statement" || mode === "manual_template_pdf") {
    const names = ["issuerName", "recipientName", "documentNumber", "issueDate", "dueDate", "notes"] as const;
    return names.flatMap((name) => {
      const raw = fields[name]?.trim() ?? "";
      if (!raw) return [];
      const value = name === "issueDate" || name === "dueDate" ? printedCalendarDate(raw) : raw;
      return [[DOCUMENT_FIELD_LABELS[name], value] as const];
    });
  }
  if (!customer(mode)) return guided ? [["Notes", fields.notes]] : Object.entries(fields);
  const names = guided
    ? (["notes"] as const)
    : (["issuerName", "recipientName", "documentNumber", "issueDate", "dueDate", "notes"] as const);
  return names.map((name) => [
    DOCUMENT_FIELD_LABELS[name],
    name === "issueDate" || name === "dueDate" ? printedCalendarDate(fields[name]) : fields[name],
  ]);
}
/**
 * A block as a file prints it: the contract's paragraph, list and table, and, for a form that fills a
 * template's own wording (forms v2), a heading of level 2 or 3 and a table whose first row is its
 * header, repeated on each page. A document without these prints exactly as before.
 */
export type PrintedBlock = {
  id: string;
  type: "paragraph" | "list" | "table" | "heading";
  text: string;
  rows: string[][];
  level?: 2 | 3 | undefined;
  headerRows?: 0 | 1 | undefined;
};
// A customer reading a branded quote, invoice or receipt needs the field name,
// not the prompt that helped the author fill it in. Preserve every answer, all
// acknowledgements and the original text of released forms and other documents.
const saleLabels: Readonly<Record<string, string>> = {
  issuerName: "From",
  issuerAddress: "Business address or contact",
  recipientName: "Customer",
  recipientAddress: "Customer address or contact",
  documentNumber: "Reference",
  issueDate: "Issued",
  dueDate: "Payment due",
  validUntil: "Valid until",
  billingBasis: "Billing basis",
  scope: "Scope",
  exclusions: "Exclusions",
  acceptance: "Acceptance and delivery",
  taxMode: "Tax",
  discountMode: "Discount",
  paymentDate: "Payment date",
  receivedKobo: "Amount received",
  paymentMethod: "Payment method",
  paymentReference: "Payment reference",
  purpose: "Purpose",
  notes: "Additional notes",
  paymentInstructions: "Payment instructions",
};
function saleBlock(block: PrintedBlock, finished: boolean): PrintedBlock {
  const question = /^valo-guided-v1:(TPL-0[123]):field:(\w+)$/.exec(block.id);
  const split = block.text.indexOf("\n");
  if (question && block.type === "paragraph" && split > 0) {
    const key = question[2]!;
    const label = key === "recipientName" && question[1] === "TPL-03" ? "Payer" : saleLabels[key];
    if (label) return { ...block, text: label + block.text.slice(split) };
  }
  if (
    finished &&
    /^valo-guided-v1:TPL-0[12]:calc:financial-summary-v1$/.test(block.id) &&
    block.type === "table" &&
    block.rows.at(-1)?.[0] === "Draft total from supplied amounts"
  ) {
    const last = block.rows.at(-1)!;
    return { ...block, rows: [...block.rows.slice(0, -1), ["Total", ...last.slice(1)]] };
  }
  return block;
}

/** A letterhead takes space on the page. Show the fixed question label and the
 * first line of its answer together. Never collapse the author's line breaks. */
export function letterheadAnswer(block: PrintedBlock, branded: boolean) {
  if (
    !branded ||
    block.type !== "paragraph" ||
    !block.id.startsWith(GUIDED_PREFIX) ||
    !block.id.includes(":field:")
  )
    return null;
  const split = block.text.indexOf("\n");
  return split > 0 ? { name: block.text.slice(0, split), rest: " " + block.text.slice(split + 1) } : null;
}
/** The tables a document's amounts make (money.ts), on a typed document with its financial details:
 * the items with their totals, and the summary. Their first row names their columns. */
const TOTALS_TABLES = new Set(["financial-items-v1", "financial-summary-v1"]);
/** The tables made from a form's questions (v1): its own tables, and the totals its answers make. */
const QUESTION_TABLE = new RegExp(`^${GUIDED_PREFIX}[^:]+:(table|calc):`);
/**
 * Whether a table prints its first row as a heading row, repeated at the top of each page (EDT-006).
 * A form's table (v2) and a customer's own table say so (`headerRows: 1`). A table made from questions
 * and the totals tables say nothing, but their first row is always their column names, so the page
 * reads the heading from the table's kind: no saved document changes.
 */
export function printsHeadingRow(
  block: { id: string; type: string; headerRows?: 0 | 1 | undefined },
  content: { financialInput?: unknown },
) {
  if (block.type !== "table") return false;
  if (block.headerRows === 1) return true;
  if (block.id.startsWith(GUIDED_PREFIX)) return QUESTION_TABLE.test(block.id);
  return content.financialInput !== undefined && TOTALS_TABLES.has(block.id);
}
/** A document made from a form, v1's questions or v2's filled wording, prints only its note among its
 * fields: the names and dates are in its own text. */
export const madeFromForm = (blocks: readonly { id: string }[]) =>
  blocks.some((b) => b.id.startsWith(GUIDED_PREFIX) || b.id.startsWith(GUIDED_V2_PREFIX));
export const usesFormLayout = (blocks: readonly PrintedBlock[]) =>
  blocks.some((b) => b.type === "heading" || Boolean(b.headerRows));

/** The document a page is printed from, as the renderers parse it. */
export type PrintedDocument = { title: string; content: Parameters<typeof guidedRenderableBlocks>[0] };
/** What a field left empty prints: in the files, in the preview and in "Copy text". */
export const NOT_SUPPLIED = "[Not supplied]";
/** One of a document's fields as its page prints it, with whether the business supplied it. */
export type PrintedField = { name: string; value: string; supplied: boolean };
/**
 * A document's printed page: the notice, the title, the line under it, the fields with their names
 * and the blocks. The Word file, the PDF, the editor's preview and "Copy text" each draw this, and
 * add no text of their own (docs/architecture/editor.md, EDT-002). A list prints no blank line, and a
 * list with no line left prints nothing. A table that prints its first row as a heading row says so.
 */
export function printedPage(
  document: PrintedDocument,
  revision: number,
  mode: RenderMode = "business_draft",
) {
  const { title, content } = document;
  const branded = usesBrandStationery(mode) && Boolean(content.formatting.stationery);
  const brandedSale = branded && content.blocks.some((b) => /^valo-guided-v1:TPL-0[123]:form$/.test(b.id));
  const finished = mode === "business_finished";
  const blocks = guidedRenderableBlocks(content).flatMap((source): PrintedBlock[] => {
    const block = brandedSale ? saleBlock(source, finished) : source;
    if (block.type === "table")
      return [printsHeadingRow(block, content) ? { ...block, headerRows: 1 } : block];
    if (block.type !== "list") return [block];
    const lines = block.text.split("\n").filter((line) => line.trim());
    return lines.length ? [{ ...block, text: lines.join("\n") }] : [];
  });
  return {
    ...(usesBrandStationery(mode) && content.formatting.stationery
      ? { stationery: content.formatting.stationery }
      : {}),
    notice: noticeFor(mode),
    title,
    savedLine: savedLine(mode, revision),
    fields: printedFields(content.fields, madeFromForm(content.blocks), mode).map(
      ([name, value]): PrintedField => ({
        name,
        value:
          brandedSale && finished && name === DOCUMENT_FIELD_LABELS.notes && value === GUIDED_DOCUMENT_NOTE
            ? GUIDED_DOCUMENT_NOTE.replace(/^Draft made/, "Made")
            : value || NOT_SUPPLIED,
        supplied: Boolean(value),
      }),
    ),
    blocks,
  };
}
export type PrintedPage = ReturnType<typeof printedPage>;

/**
 * A page's text in reading order, as plain text: the notice, the title and the line under it, each
 * field as "Name: value", then the blocks, a list's items each after "- " and a table's cells joined
 * by " | ". "Copy text" copies this, and the tests compare the preview's and the files' words with it.
 */
export function printedPageText(page: PrintedPage) {
  const details = page.stationery ? stationeryDetailsLine(page.stationery) : "";
  const lines = [
    page.notice,
    "",
    ...[page.stationery?.heading, page.stationery?.address, details].filter(Boolean),
    page.title,
    page.savedLine,
    "",
  ];
  for (const field of page.fields) lines.push(`${field.name}: ${field.value}`);
  lines.push("");
  for (const block of page.blocks) {
    if (block.type === "table") for (const row of block.rows) lines.push(row.join(" | "));
    else if (block.type === "list") for (const item of block.text.split("\n")) lines.push(`- ${item}`);
    else lines.push(block.text);
    lines.push("");
  }
  if (page.stationery?.signatory) lines.push("Prepared by " + page.stationery.signatory);
  return lines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
/** Every word a page prints, in reading order, with nothing added: what the preview, the Word file
 * and the PDF must each say (the tests compare them with this). */
export function printedPageWords(page: PrintedPage) {
  const details = page.stationery ? stationeryDetailsLine(page.stationery) : "";
  return [
    page.notice,
    ...(page.stationery ? [page.stationery.heading, page.stationery.address, details] : []),
    page.title,
    page.savedLine,
    ...page.fields.flatMap((field) => [field.name, field.value]),
    ...page.blocks.flatMap((block) => (block.type === "table" ? block.rows.flat() : [block.text])),
    ...(page.stationery?.signatory ? ["Prepared by " + page.stationery.signatory] : []),
  ]
    .flatMap((text) => text.split(/\s+/))
    .filter(Boolean);
}
