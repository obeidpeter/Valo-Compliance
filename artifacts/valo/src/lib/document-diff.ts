import type { CanonicalDocument } from "@workspace/api-client-react";
import { FIELD_LABELS } from "./api";
import { documentAnswers } from "./form-view";
import { formatDay, formatNaira } from "./format";
import { askedAs, lineSubtotalKobo } from "./guided-money";

export type DocumentDiffEntry = {
  label: string;
  olderValue: string;
  currentValue: string;
};

function safeGuided(content: CanonicalDocument) {
  try {
    return documentAnswers(content);
  } catch {
    // Non-guided or unsupported guided content compares via standard fields and blocks.
    return null;
  }
}

function displayOrBlank(raw: string | undefined, kind: "text" | "date" | "money" = "text"): string {
  const value = (raw ?? "").trim();
  if (!value) return "Blank";
  if (kind === "date") return formatDay(value);
  if (kind === "money") return /^\d+$/.test(value) ? formatNaira(value) : value;
  return value.length > 90 ? value.slice(0, 87) + "…" : value;
}

function describeRowCount(rows: readonly Record<string, string>[]): string {
  return `${rows.length} ${rows.length === 1 ? "row" : "rows"}`;
}

function tableSubtotalKobo(rows: readonly Record<string, string>[]): string | null {
  let total = 0n;
  let hasAmount = false;
  for (const r of rows) {
    if (!r.quantity || !r.unitPriceKobo) continue;
    const sub = lineSubtotalKobo(r.quantity, r.unitPriceKobo);
    if (sub !== null) {
      total += BigInt(sub);
      hasAmount = true;
    }
  }
  return hasAmount ? String(total) : null;
}

function describeFormatting(formatting: CanonicalDocument["formatting"]): string {
  const parts = [formatting.font === "serif" ? "Classic (serif)" : "Plain (sans)"];
  if (formatting.stationery) {
    parts.push(
      `Letterhead: ${formatting.stationery.layout}, ${formatting.stationery.colour}` +
        (formatting.stationery.heading ? ` (${formatting.stationery.heading})` : ""),
    );
  } else {
    parts.push(formatting.accent === "forest" ? "Green accent" : "Dark grey accent");
  }
  return parts.join(" · ");
}

/**
 * Summarizes visible differences between an older saved version and the currently open document so
 * the user can inspect what restoring will change before overwriting their latest draft.
 */
export function summarizeDocumentDiff(
  current: { title: string; content: CanonicalDocument },
  older: { title: string; content: CanonicalDocument },
): DocumentDiffEntry[] {
  const changes: DocumentDiffEntry[] = [];

  if (current.title.trim() !== older.title.trim()) {
    changes.push({
      label: "Title",
      olderValue: displayOrBlank(older.title),
      currentValue: displayOrBlank(current.title),
    });
  }

  const currentGuided = safeGuided(current.content);
  const olderGuided = safeGuided(older.content);

  // Versions of a document made from a form are compared question by question; a document keeps
  // the form it was started with, so its versions are of the same form.
  if (
    currentGuided &&
    olderGuided &&
    currentGuided.value.templateId === olderGuided.value.templateId &&
    currentGuided.value.schemaVersion === olderGuided.value.schemaVersion
  ) {
    const spec = currentGuided.view;
    for (const field of spec.fields) {
      const a = (olderGuided.value.values[field.id] ?? "").trim();
      const b = (currentGuided.value.values[field.id] ?? "").trim();
      if (a === b) continue;
      const kind = field.type === "money_kobo" ? "money" : field.type === "date" ? "date" : "text";
      changes.push({
        label: askedAs(field),
        olderValue: displayOrBlank(a, kind),
        currentValue: displayOrBlank(b, kind),
      });
    }
    for (const table of spec.tables) {
      const olderRows = olderGuided.value.tables[table.id] ?? [];
      const currentRows = currentGuided.value.tables[table.id] ?? [];
      if (JSON.stringify(olderRows) !== JSON.stringify(currentRows)) {
        changes.push({
          label: table.label,
          olderValue: describeRowCount(olderRows),
          currentValue: describeRowCount(currentRows),
        });
        const olderSubtotal = tableSubtotalKobo(olderRows);
        const currentSubtotal = tableSubtotalKobo(currentRows);
        if (olderSubtotal !== currentSubtotal) {
          changes.push({
            label: `${table.label} subtotal`,
            olderValue: olderSubtotal ? formatNaira(olderSubtotal) : "Blank",
            currentValue: currentSubtotal ? formatNaira(currentSubtotal) : "Blank",
          });
        }
      }
    }
    const oldNotes = (older.content.fields.notes ?? "").trim();
    const curNotes = (current.content.fields.notes ?? "").trim();
    if (oldNotes !== curNotes && !spec.fields.some((f) => f.id === "notes")) {
      changes.push({
        label: FIELD_LABELS.notes,
        olderValue: displayOrBlank(oldNotes),
        currentValue: displayOrBlank(curNotes),
      });
    }
    if (JSON.stringify(older.content.formatting) !== JSON.stringify(current.content.formatting)) {
      changes.push({
        label: "Letterhead & styling",
        olderValue: describeFormatting(older.content.formatting),
        currentValue: describeFormatting(current.content.formatting),
      });
    }
    return changes;
  }

  for (const key of [
    "issuerName",
    "recipientName",
    "documentNumber",
    "issueDate",
    "dueDate",
    "notes",
  ] as const) {
    const a = (older.content.fields[key] ?? "").trim();
    const b = (current.content.fields[key] ?? "").trim();
    if (a === b) continue;
    const kind = key === "issueDate" || key === "dueDate" ? "date" : "text";
    changes.push({
      label: FIELD_LABELS[key],
      olderValue: displayOrBlank(a, kind),
      currentValue: displayOrBlank(b, kind),
    });
  }

  if (JSON.stringify(older.content.blocks) !== JSON.stringify(current.content.blocks)) {
    changes.push({
      label: "Body sections",
      olderValue: `${older.content.blocks.length} ${older.content.blocks.length === 1 ? "block" : "blocks"}`,
      currentValue: `${current.content.blocks.length} ${current.content.blocks.length === 1 ? "block" : "blocks"}`,
    });
  }

  if (
    JSON.stringify(older.content.financialInput ?? null) !==
    JSON.stringify(current.content.financialInput ?? null)
  ) {
    const oldLines = older.content.financialInput?.lines.length ?? 0;
    const curLines = current.content.financialInput?.lines.length ?? 0;
    changes.push({
      label: "Financial details",
      olderValue: `${oldLines} ${oldLines === 1 ? "line" : "lines"}`,
      currentValue: `${curLines} ${curLines === 1 ? "line" : "lines"}`,
    });
  }

  if (JSON.stringify(older.content.formatting) !== JSON.stringify(current.content.formatting)) {
    changes.push({
      label: "Letterhead & styling",
      olderValue: describeFormatting(older.content.formatting),
      currentValue: describeFormatting(current.content.formatting),
    });
  }

  return changes;
}
