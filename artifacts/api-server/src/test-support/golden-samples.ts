/**
 * Synthetic engineering input only: each guided template's golden samples, the documents whose
 * printed pages are kept in `golden-samples/` and compared with what their Word files and PDFs print
 * (docs/architecture/acceptance-pack.md, slice 3; UAT-03). For each of the twelve templates:
 *
 * - `questions-at-length`: its questions answered at length. Names as long as a name may be, every
 *   other answer given in full, each table as long as it may be, up to 40 rows, amounts in the
 *   millions of naira, and each choice the one that asks the most. Printed as a finished file.
 * - `questions-required-only`: only what its questions require. Every optional answer left out and
 *   each choice the one that asks the least. Printed as a finished file.
 * - `incomplete-draft`: those answers with the first required one left out as well. Printed as a
 *   draft, which a document missing a required answer can only be (EDT-005).
 * - `v2-form`: its v2 form with every question answered, printed as a finished file.
 */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { GUIDED_TEMPLATE_IDS, type GuidedField, type GuidedTemplateId } from "@workspace/valo-core/guided";
import {
  compileGuidedContent,
  emptyGuidedData,
  guidedDataIssues,
  guidedVisible,
} from "@workspace/valo-core/guided-runtime";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import type { GuidedData, GuidedSpec, GuidedTable } from "@workspace/valo-core/guided";
import { printedPage, printedPageText, type PrintedDocument } from "@workspace/valo-core/printed-page";
import { LONG_NAME } from "@workspace/valo-core/printed-page-samples";
import { guidedTemplateDocuments } from "./guided-template-documents";

export type GoldenSample = {
  /** The kept file's name, without its extension: the template and the sample. */
  name: string;
  templateId: GuidedTemplateId;
  document: PrintedDocument;
  mode: "business_draft" | "business_finished";
  /** The answers it was made from, for a sample made from questions. */
  data?: GuidedData;
};

/** Where the kept samples are: one text file for each sample, named after it. */
export const GOLDEN_DIRECTORY = resolve(import.meta.dirname, "golden-samples");

/** A sample's page as its kept file holds it: the text "Copy text" copies, at revision 7. */
export const goldenText = (sample: GoldenSample) =>
  printedPageText(printedPage(sample.document, 7, sample.mode)) + "\n";

export const GOLDEN_SAMPLE_KINDS = [
  "questions-at-length",
  "questions-required-only",
  "incomplete-draft",
  "v2-form",
] as const;

/** A name as long as a name may be: 160 characters, with hyphens and several words. */
export const LONGEST_NAME = `${LONG_NAME} of Lagos, Abuja, Kano and Port Harcourt, Synthetic Holdings Cooperative`;
assert.equal(LONGEST_NAME.length, 160);

const NOT_A_FACT = /^(unknown|unanswered|not_applicable)$/i;

/** The questions a choice's option opens: those asked only when the choice is that option, among
 * the document's questions and tables, or a table's columns for a choice in a table. */
const opened = (questions: readonly { when?: GuidedField["when"] }[], field: GuidedField, option: string) =>
  questions.filter((each) => each.when?.field === field.id && each.when.equals === option).length;

/** The option that asks the most, or the least, of the options that state a fact. */
function choose(spec: GuidedSpec, field: GuidedField, most: boolean, table?: GuidedTable) {
  const questions = table ? table.columns : [...spec.fields, ...spec.tables];
  const options = field.options!.filter((option) => !NOT_A_FACT.test(option.value));
  const counted = options.map((option) => ({ option, count: opened(questions, field, option.value) }));
  const best = Math.max(...counted.map((each) => (most ? each.count : -each.count)));
  return counted.find((each) => (most ? each.count : -each.count) === best)!.option.value;
}

/** A long answer: two paragraphs, each naming the question it answers. */
const longText = (label: string, n: number) =>
  [1, 2]
    .map(
      (paragraph) =>
        `Paragraph ${paragraph} of the answer to "${label}" (${n}), written at length to show that a ` +
        `long answer prints whole, from its first word to its last, with ₦1,500.00 in naira.`,
    )
    .join("\n\n");

/** An answer at length to a question of the given type: the `n`th of its kind in the document. */
function atLength(spec: GuidedSpec, field: GuidedField, n: number, date: () => string) {
  switch (field.type) {
    case "date":
      return date();
    case "integer":
      return String(12 + n);
    case "quantity":
      return `${1 + (n % 9)}.25`;
    case "money_kobo":
      return String(123_456_789 + n * 100);
    case "select":
      return choose(spec, field, true);
    case "acknowledgement":
      return "yes";
    case "long_text":
      return longText(field.label, n);
    default:
      if (["issuerName", "recipientName"].includes(field.id))
        return field.id === "issuerName" ? LONGEST_NAME : `Recipient ${LONGEST_NAME}`.slice(0, 160);
      if (field.id === "documentNumber") return "SYN-2026-11-0001-LONG-REFERENCE";
      return `Synthetic ${field.label.toLowerCase()} written out in full (${n}), for ${LONG_NAME}`.slice(
        0,
        400,
      );
  }
}

/** A short answer that states a fact, for a required question. */
function required(spec: GuidedSpec, field: GuidedField, date: () => string) {
  switch (field.type) {
    case "date":
      return date();
    case "integer":
      return "1";
    case "quantity":
      return "2";
    case "money_kobo":
      return "150000";
    case "select":
      return choose(spec, field, false);
    case "acknowledgement":
      return "yes";
    default:
      return `Synthetic ${field.label.toLowerCase()}`.slice(0, 160);
  }
}

/** The order a template's dates fall in, where it is not the order its questions ask them: a
 * receipt's payment comes before the receipt, a reminder's invoice before the reminder, and an offer's
 * answer before the work starts. */
const DATE_ORDER: Partial<Record<GuidedTemplateId, readonly string[]>> = {
  "TPL-03": ["paymentDate", "issueDate"],
  "TPL-12": ["invoiceIssueDate", "invoiceDueDate", "balanceDate", "issueDate"],
  "TPL-17": ["issueDate", "responseDate", "startDate", "endDate"],
};

/** Each of a template's dates, a week apart in the order they fall. */
function datesOf(spec: GuidedSpec) {
  const date = dates();
  const order = DATE_ORDER[spec.templateId] ?? [];
  const rest = spec.fields.filter((field) => field.type === "date" && !order.includes(field.id));
  return new Map([...order, ...rest.map((field) => field.id)].map((id) => [id, date()]));
}

/** Dates a week apart, from 18 Nov 2026, so each comes after the one before. */
function dates() {
  let next = Date.UTC(2026, 10, 18);
  return () => {
    const day = new Date(next).toISOString().slice(0, 10);
    next += 7 * 86_400_000;
    return day;
  };
}

/** A template's questions answered at length, or with only what they require. */
export function goldenAnswers(id: GuidedTemplateId, how: "at-length" | "required-only"): GuidedData {
  const spec = GUIDED_SPECS_V1[id];
  const data = emptyGuidedData(id);
  const days = datesOf(spec);
  const date = (field: GuidedField) => () => days.get(field.id)!;
  let n = 0;
  // Choices first, so that the questions they open are known.
  for (const field of spec.fields)
    if (field.type === "select" && (how === "at-length" || field.required))
      data.values[field.id] = choose(spec, field, how === "at-length");
  for (const field of spec.fields) {
    if (field.type === "select") continue;
    if (!guidedVisible(field, data.values)) continue;
    if (how === "required-only" && !field.required) continue;
    data.values[field.id] =
      how === "at-length" ? atLength(spec, field, ++n, date(field)) : required(spec, field, date(field));
  }
  for (const table of spec.tables) data.tables[table.id] = rows(spec, table, data, how);
  return data;
}

/** A table's rows: as many as it may hold, up to 40, at length; as few as it needs otherwise. */
function rows(spec: GuidedSpec, table: GuidedTable, data: GuidedData, how: "at-length" | "required-only") {
  if (!guidedVisible(table, data.values)) return [];
  const count = how === "at-length" ? Math.min(table.maxRows, 40) : table.minRows;
  const date = dates();
  return Array.from({ length: count }, (_, row) => {
    const cells: Record<string, string> = {};
    for (const column of table.columns)
      if (column.type === "select") cells[column.id] = choose(spec, column, how === "at-length", table);
    for (const column of table.columns) {
      if (column.type === "select" || !guidedVisible(column, { ...data.values, ...cells })) continue;
      if (how === "required-only" && !column.required) continue;
      cells[column.id] =
        how === "required-only"
          ? required(spec, column, date)
          : column.type === "money_kobo" && table.id === "payments"
            ? // The payments a reminder lists stay well below what the invoice asked.
              String((row + 1) * 12_345)
            : column.type === "text"
              ? `Synthetic ${column.label.toLowerCase()} ${row + 1}`
              : column.type === "long_text"
                ? // One paragraph in a table's cell, so that 40 rows stay readable.
                  `Synthetic ${column.label.toLowerCase()} for row ${row + 1}, written out over two ` +
                  `lines of the cell to show that a long answer in a table prints whole.`
                : atLength(spec, column, row + 1, date);
    }
    return cells;
  });
}

/** Every guided template's golden samples, each with the name of its kept file. */
export async function goldenSamples(): Promise<GoldenSample[]> {
  const forms = new Map(
    (await guidedTemplateDocuments()).flatMap(([name, document]) => {
      const id = /^(TPL-\d{2}) made from its v2 form$/.exec(name)?.[1];
      return id ? [[id, document] as const] : [];
    }),
  );
  return GUIDED_TEMPLATE_IDS.flatMap((id): GoldenSample[] => {
    const title = GUIDED_SPECS_V1[id].title;
    const long = goldenAnswers(id, "at-length");
    const short = goldenAnswers(id, "required-only");
    for (const [answers, how] of [
      [long, "at length"],
      [short, "with only what is required"],
    ] as const)
      assert.deepEqual(
        guidedDataIssues(GUIDED_SPECS_V1[id], answers),
        {},
        `${id} answered ${how} is complete`,
      );
    const missing = structuredClone(short);
    const first = GUIDED_SPECS_V1[id].fields.find(
      (field) => field.required && field.type !== "select" && guidedVisible(field, short.values),
    )!;
    missing.values[first.id] = "";
    assert.ok(guidedDataIssues(GUIDED_SPECS_V1[id], missing)[first.id], `${id} without "${first.label}"`);
    const form = forms.get(id);
    assert.ok(form, `${id} has a v2 form`);
    return [
      {
        name: `${id}-questions-at-length`,
        templateId: id,
        document: { title, content: compileGuidedContent(long) },
        mode: "business_finished",
        data: long,
      },
      {
        name: `${id}-questions-required-only`,
        templateId: id,
        document: { title, content: compileGuidedContent(short) },
        mode: "business_finished",
        data: short,
      },
      {
        name: `${id}-incomplete-draft`,
        templateId: id,
        document: { title, content: compileGuidedContent(missing) },
        mode: "business_draft",
        data: missing,
      },
      { name: `${id}-v2-form`, templateId: id, document: form, mode: "business_finished" },
    ];
  });
}
