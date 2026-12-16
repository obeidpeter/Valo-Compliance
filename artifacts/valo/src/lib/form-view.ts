import type { GuidedData, GuidedSpec, GuidedTemplateId } from "@workspace/valo-core/guided";
import { guidedDataFromBlocks, guidedDataIssues } from "@workspace/valo-core/guided-runtime";
import { formAnswerIssues } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type {
  GuidedDataV2,
  GuidedFieldV2,
  GuidedSpecV2,
  GuidedTableV2,
} from "@workspace/valo-core/guided-v2";

/**
 * A form's questions as the editor shows them, whichever version of the forms it is. A v1 form is
 * its spec; a v2 form (forms v2, which fills a released template's own wording) borrows v1's
 * description and its one section of questions, since it asks v1's questions in v1's words.
 */
export type FormSectionItem = { kind: "section"; id: string } | { kind: "table"; id: string };

export type FormView = {
  schemaVersion: 1 | 2;
  templateId: GuidedTemplateId;
  title: string;
  description: string;
  fields: readonly GuidedFieldV2[];
  tables: readonly GuidedTableV2[];
  sections: GuidedSpec["sections"];
  /** Optional interleaved render order of sections and tables (e.g. putting items table before tax & discount). */
  itemOrder?: readonly FormSectionItem[];
  notices: readonly string[];
};
export type FormValue = {
  schemaVersion: 1 | 2;
  templateId: GuidedTemplateId;
  values: Record<string, string>;
  tables: Record<string, Record<string, string>[]>;
};

/** The note a v2 form's questions carry: v1's first, which holds for v2 as it is. */
const V2_NOTICE = "Answers are your business facts and negotiated terms, not legal findings.";

type SectionGroup = {
  id: string;
  label: string;
  startsAt?: string;
  afterTable?: string;
};

/**
 * Splits a template's fields into scannable, logical sections while strictly preserving every
 * field's original relative order (required by v2 form/example invariants). For itemised billing
 * forms, interleaves the `items` table before discount/tax/payment so users see their subtotal
 * before entering adjustments.
 */
function buildSections(
  templateId: GuidedTemplateId,
  fields: readonly GuidedFieldV2[],
  tables: readonly GuidedTableV2[],
): { sections: GuidedSpec["sections"]; itemOrder?: FormSectionItem[] } {
  const ids = fields.map((f) => f.id);
  const tableIds = new Set(tables.map((t) => t.id));

  const splitByMarkers = (
    defs: readonly SectionGroup[],
  ): { sections: GuidedSpec["sections"]; itemOrder: FormSectionItem[] } => {
    const indexes = defs
      .map((d, i) => ({
        def: d,
        idx: i === 0 ? 0 : d.startsAt ? ids.indexOf(d.startsAt) : -1,
      }))
      .filter((entry) => entry.idx >= 0)
      .sort((a, b) => a.idx - b.idx);

    if (indexes.length <= 1) {
      return {
        sections: [{ id: "answers", label: "Document questions", fieldIds: ids }],
        itemOrder: [
          { kind: "section", id: "answers" },
          ...tables.map((t): FormSectionItem => ({ kind: "table", id: t.id })),
        ],
      };
    }

    const sections: { id: string; label: string; fieldIds: string[] }[] = [];
    const itemOrder: FormSectionItem[] = [];
    const placedTables = new Set<string>();

    for (let i = 0; i < indexes.length; i++) {
      const start = indexes[i]!.idx;
      const end = i + 1 < indexes.length ? indexes[i + 1]!.idx : ids.length;
      const slice = ids.slice(start, end);
      if (slice.length === 0) continue;
      const def = indexes[i]!.def;
      if (def.afterTable && tableIds.has(def.afterTable) && !placedTables.has(def.afterTable)) {
        itemOrder.push({ kind: "table", id: def.afterTable });
        placedTables.add(def.afterTable);
      }
      sections.push({ id: def.id, label: def.label, fieldIds: slice });
      itemOrder.push({ kind: "section", id: def.id });
    }
    for (const t of tables) {
      if (!placedTables.has(t.id)) itemOrder.push({ kind: "table", id: t.id });
    }
    return { sections, itemOrder };
  };

  if (templateId === "TPL-01" || templateId === "TPL-02" || templateId === "TPL-04") {
    return splitByMarkers([
      { id: "parties", label: "Parties, reference & dates" },
      { id: "pricing", label: "Tax, discount & payment", startsAt: "taxMode", afterTable: "items" },
    ]);
  }
  if (templateId === "TPL-03") {
    return splitByMarkers([
      { id: "parties", label: "Parties & reference" },
      { id: "payment", label: "Payment details", startsAt: "paymentDate" },
      { id: "confirmation", label: "Confirmation & notes", startsAt: "receivedConfirmed" },
    ]);
  }
  if (templateId === "TPL-16" || templateId === "TPL-17") {
    return splitByMarkers([
      { id: "parties", label: "Employer, employee & reference" },
      { id: "role", label: "Role, workplace & duration", startsAt: "role" },
      { id: "pay", label: "Pay, hours & leave", startsAt: "grossPayKobo" },
      { id: "terms", label: "Probation, policies & checks", startsAt: "probation" },
    ]);
  }
  if (fields.length >= 12) {
    const scopeStart =
      ids.find((id) => ["startDate", "services", "purpose", "scope", "confidentialInfo"].includes(id)) ??
      ids[Math.floor(ids.length / 3)];
    const termsStart =
      ids.find((id) => ["feeKobo", "confidentialityTerms", "liabilityTerms", "notes"].includes(id)) ??
      ids[Math.floor((ids.length * 2) / 3)];
    return splitByMarkers([
      { id: "parties", label: "Parties & reference" },
      ...(scopeStart ? [{ id: "scope", label: "Scope & timing", startsAt: scopeStart }] : []),
      ...(termsStart && termsStart !== scopeStart
        ? [{ id: "terms", label: "Commercial & legal terms", startsAt: termsStart }]
        : []),
    ]);
  }
  if (fields.length >= 7) {
    const secondStart = ids[Math.min(6, Math.floor(ids.length / 2))];
    return splitByMarkers([
      { id: "parties", label: "Parties & reference" },
      ...(secondStart ? [{ id: "details", label: "Document details", startsAt: secondStart }] : []),
    ]);
  }
  return {
    sections: [{ id: "answers", label: "Document questions", fieldIds: ids }],
  };
}

export function formViewV1(spec: GuidedSpec): FormView {
  const { sections, itemOrder } = buildSections(spec.templateId, spec.fields, spec.tables);
  return {
    schemaVersion: 1,
    templateId: spec.templateId,
    title: spec.title,
    description: spec.description,
    fields: spec.fields,
    tables: spec.tables,
    sections,
    ...(itemOrder ? { itemOrder } : {}),
    notices: spec.notices,
  };
}

export function formViewV2(spec: GuidedSpecV2): FormView {
  const v1 = GUIDED_SPECS_V1[spec.templateId];
  const { sections, itemOrder } = buildSections(spec.templateId, spec.fields, spec.tables);
  return {
    schemaVersion: 2,
    templateId: spec.templateId,
    title: spec.title,
    description: v1.description,
    fields: spec.fields,
    tables: spec.tables,
    sections,
    ...(itemOrder ? { itemOrder } : {}),
    notices: [V2_NOTICE],
  };
}

/**
 * The answers' issues, keyed as v1 keys them: by question, by `table:row:column` for a cell and by
 * table for its rows. An answer a v2 form does not take at all is reported under `form`.
 */
export function formIssues(view: FormView, value: FormValue): Record<string, string> {
  if (view.schemaVersion === 1)
    return guidedDataIssues(GUIDED_SPECS_V1[view.templateId], value as GuidedData);
  const spec = GUIDED_SPECS_V2[view.templateId];
  if (!spec) return { form: "These answers belong to a form this site does not have." };
  const { refused, drafts } = formAnswerIssues(spec, value as GuidedDataV2);
  return refused.length ? { ...drafts, form: refused.join(" ") } : drafts;
}

/**
 * A guided document's questions and answers, whichever version of the forms made it: a v2 form's
 * answers are the document's own (`formAnswers`), a v1 form's are read from its blocks. Null for a
 * document typed by hand. Throws when they cannot be read: a v1 form's blocks that were altered, or a
 * form this site does not have.
 */
export function documentAnswers(content: {
  blocks: Parameters<typeof guidedDataFromBlocks>[0];
  formAnswers?: { templateId: string } | undefined;
}): { view: FormView; value: FormValue } | null {
  if (content.formAnswers) {
    const spec = GUIDED_SPECS_V2[content.formAnswers.templateId as GuidedTemplateId];
    if (!spec) throw Error("UNSUPPORTED_FORM_DOCUMENT");
    return { view: formViewV2(spec), value: content.formAnswers as FormValue };
  }
  const answers = guidedDataFromBlocks(content.blocks);
  return answers ? { view: formViewV1(GUIDED_SPECS_V1[answers.templateId]), value: answers } : null;
}
