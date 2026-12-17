import { baselineTemplates } from "@workspace/valo-core";
import { FormTextError, parseFormText } from "@workspace/valo-core/form-text";
import { formFit } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedTemplateId } from "@workspace/valo-core/guided";
import { ValoProblem } from "../../platform/valo-problem";
import { isManualTemplate, registeredTemplate, type Revision } from "./library-rows";

/**
 * How a revision's form text fits the fill-in form of the template it is filed as (forms v2): the
 * staff preview of the fit. A form is joined only to an edition whose text it fits.
 */
export function formTextFit(row: Pick<Revision, "title" | "formText">) {
  if (row.formText === null) return null;
  const template = registeredTemplate(row.title);
  if (!template) return { templateId: null, state: "no_template" as const, problems: [] };
  const spec = GUIDED_SPECS_V2[template.id as GuidedTemplateId];
  if (!spec) return { templateId: template.id, state: "no_form" as const, problems: [] };
  let problems: string[];
  try {
    problems = formFit(spec, parseFormText(row.formText));
  } catch (error) {
    if (!(error instanceof FormTextError)) throw error;
    problems = [error.message];
  }
  return {
    templateId: template.id,
    state: problems.length ? ("does_not_fit" as const) : ("fits" as const),
    problems: problems.slice(0, 200).map((problem) => problem.slice(0, 400)),
  };
}
export const normalize = (s: string) => s.replace(/\r\n?/g, "\n").trim();
export function hasControlCharacters(value: string, multiline = false) {
  for (const character of value)
    if (character.charCodeAt(0) < 32 && !(multiline && (character === "\n" || character === "\t")))
      return true;
  return false;
}
/** The most items a template's needs list holds, and the longest each may be. */
const NEEDS_LINES = 12,
  NEEDS_LINE_LENGTH = 120;
/**
 * A template's entry details as a draft gives them (docs/architecture/library-entries.md), checked and
 * normalised: what it is for, what a customer needs (one item to a line), its limits, its related
 * guides' library items and whether AI drafted it. Each one left out is null. Only a template has them.
 */
export function entryDetails(input: {
  kind: Revision["kind"];
  purpose?: string | null | undefined;
  needs?: string | null | undefined;
  limits?: string | null | undefined;
  relatedItems?: readonly string[] | undefined;
  aiDrafted?: boolean | null | undefined;
}) {
  const text = (value: string | null | undefined) => (value?.trim() ? normalize(value) : null);
  const purpose = text(input.purpose),
    limits = text(input.limits);
  const lines = (input.needs ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const relatedItems = input.relatedItems?.length ? [...new Set(input.relatedItems)] : null;
  const aiDrafted = input.aiDrafted ?? null;
  const details = { purpose, needs: lines.length ? lines.join("\n") : null, limits, relatedItems, aiDrafted };
  if (Object.values(details).every((detail) => detail === null)) return details;
  if (!isManualTemplate(input.kind))
    throw new ValoProblem(
      422,
      "Only a template says what it is for, what you need, its limits, its related guides and how it was written. Clear them to save this item.",
    );
  if (purpose !== null && (purpose.length > 400 || hasControlCharacters(purpose, true)))
    throw new ValoProblem(422, "Say what the template is for in up to 400 characters.");
  if (limits !== null && (limits.length > 800 || hasControlCharacters(limits, true)))
    throw new ValoProblem(422, "Give the template's limits in up to 800 characters.");
  if (
    lines.length > NEEDS_LINES ||
    lines.some((line) => line.length > NEEDS_LINE_LENGTH || hasControlCharacters(line))
  )
    throw new ValoProblem(
      422,
      `List what a customer needs in up to ${NEEDS_LINES} lines of up to ${NEEDS_LINE_LENGTH} characters each, one item to a line.`,
    );
  if (relatedItems !== null && relatedItems.length > 6)
    throw new ValoProblem(422, "Choose up to 6 related guides.");
  return details;
}
/** The registered template numbers, TPL-01 to TPL-40, that a regulatory article's record may name. */
const registeredNumbers = new Set(baselineTemplates.map((entry) => entry.id));
/**
 * A regulatory article's record as a draft gives it (docs/architecture/guidance-record.md, CMP-001),
 * checked and normalised: whom and when it applies to, what a business does and keeps to show it, and
 * the registered numbers of its related templates. Each one left out is null. Only a regulatory article
 * has them, and it is released only with whom it applies to.
 */
export function guidanceRecord(input: {
  kind: Revision["kind"];
  appliesTo?: string | null | undefined;
  actionEvidence?: string | null | undefined;
  relatedTemplates?: readonly string[] | undefined;
}) {
  const text = (value: string | null | undefined) => (value?.trim() ? normalize(value) : null);
  const appliesTo = text(input.appliesTo),
    actionEvidence = text(input.actionEvidence);
  const relatedTemplates = input.relatedTemplates?.length
    ? [...new Set(input.relatedTemplates.map((number) => number.trim()))]
    : null;
  const record = { appliesTo, actionEvidence, relatedTemplates };
  if (Object.values(record).every((field) => field === null)) return record;
  if (input.kind !== "regulatory_article")
    throw new ValoProblem(
      422,
      "Only a regulatory article says whom it applies to, what to do and keep, and its related templates. Clear them to save this item.",
    );
  if (appliesTo !== null && (appliesTo.length > 800 || hasControlCharacters(appliesTo, true)))
    throw new ValoProblem(422, "Say whom the article applies to in up to 800 characters.");
  if (actionEvidence !== null && (actionEvidence.length > 800 || hasControlCharacters(actionEvidence, true)))
    throw new ValoProblem(422, "Say what to do and keep in up to 800 characters.");
  if (
    relatedTemplates !== null &&
    (relatedTemplates.length > 6 || relatedTemplates.some((number) => !registeredNumbers.has(number)))
  )
    throw new ValoProblem(422, "Name up to 6 related templates by their registered numbers, such as TPL-16.");
  return record;
}
