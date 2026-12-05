import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GUIDED_TEMPLATE_IDS } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { DRAFT_NOTICE, printedPage } from "@workspace/valo-core/printed-page";
import {
  GOLDEN_DIRECTORY,
  GOLDEN_SAMPLE_KINDS,
  LONGEST_NAME,
  goldenSamples,
  goldenText,
} from "../test-support/golden-samples";
import { assertFilesPrintPage } from "../test-support/printed-files";
import { closeRenderer, printsWhole } from "./valo-render";

// UAT-03's golden sample comparison (docs/architecture/acceptance-pack.md, slice 3): each guided
// template's page is compared with a kept sample of it, line for line, and its Word file and PDF with
// that page, word for word. A change to what a template prints fails here until the kept samples are
// written again (`golden-samples:write`) and the difference is read. The kept samples were printed by
// the code and are checked below for their answers; no person has yet read them as correct.

/** Where a page first differs from its kept sample, as the line and its two versions. */
function firstDifference(kept: string, printed: string) {
  const [a, b] = [kept.split("\n"), printed.split("\n")];
  const line = a.findIndex((each, index) => each !== b[index]);
  const at = line === -1 ? a.length : line;
  return `line ${at + 1}: kept ${JSON.stringify(a[at] ?? "(nothing)")}, printed ${JSON.stringify(b[at] ?? "(nothing)")}`;
}

test("each guided template's page prints its kept golden sample line for line, and its Word file and PDF print that page word for word: its questions answered at length and with only what is required, an incomplete draft, and its v2 form", async () => {
  const samples = await goldenSamples();
  assert.equal(samples.length, GUIDED_TEMPLATE_IDS.length * GOLDEN_SAMPLE_KINDS.length);
  const kept = (await readdir(GOLDEN_DIRECTORY)).filter((file) => file.endsWith(".txt")).sort();
  assert.deepEqual(
    kept,
    samples.map((sample) => `${sample.name}.txt`).sort(),
    "a kept sample for each golden sample, and none for anything else",
  );
  // CI keeps each sample's files and page for a person to open (the `uat-03-golden-samples` artifact).
  const keep = process.env.VALO_GOLDEN_FILES;
  if (keep) await mkdir(keep, { recursive: true });
  const directory = await mkdtemp(join(tmpdir(), "valo-golden-samples-"));
  const changed: string[] = [];
  const longTables: string[] = [];
  const broken: string[] = [];
  try {
    for (const sample of samples) {
      const printed = goldenText(sample);
      const expected = await readFile(join(GOLDEN_DIRECTORY, `${sample.name}.txt`), "utf8");
      if (printed !== expected) changed.push(`${sample.name}, ${firstDifference(expected, printed)}`);
      const files = await assertFilesPrintPage(sample.name, sample.document, sample.mode, directory);
      // Each amount or number alone in a table's cell prints whole, on one line of the PDF (EDT-006).
      const lines = files.text.split("\n");
      for (const block of printedPage(sample.document, 7, sample.mode).blocks)
        for (const cell of block.type === "table" ? block.rows.flat() : [])
          if (printsWhole(cell) && !lines.some((line) => line.includes(cell)))
            broken.push(`${sample.name} breaks ${cell}`);
      // A table as long as it may be runs over several pages of the PDF.
      if (sample.name.endsWith("-questions-at-length") && GUIDED_SPECS_V1[sample.templateId].tables.length)
        if (files.pages < 2) longTables.push(`${sample.name} prints on ${files.pages} page`);
      if (keep)
        await Promise.all([
          writeFile(join(keep, `${sample.name}.pdf`), files.pdf),
          writeFile(join(keep, `${sample.name}.docx`), files.docx),
          writeFile(join(keep, `${sample.name}.txt`), printed),
        ]);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
    await closeRenderer();
  }
  assert.deepEqual(
    changed,
    [],
    "pages that differ from their kept samples: if the change is meant, run golden-samples:write and read the difference before committing it",
  );
  assert.deepEqual(longTables, [], "each long table runs over several pages");
  assert.deepEqual(broken.slice(0, 20), [], "amounts and numbers each print whole, on one line");
});

test("the kept golden samples print every answer given at length whole, the longest names, every row of each table, amounts in naira, nothing for an answer left out, and an incomplete draft as a draft", async () => {
  const samples = await goldenSamples();
  const problems: string[] = [];
  for (const sample of samples) {
    const kept = await readFile(join(GOLDEN_DIRECTORY, `${sample.name}.txt`), "utf8");
    const lines = new Set(kept.split("\n"));
    const spec = GUIDED_SPECS_V1[sample.templateId];
    const money = spec.fields.some((field) => field.type === "money_kobo");
    if (sample.name.endsWith("-questions-at-length")) {
      // Each written answer prints whole, line breaks and all, and no name is cut short.
      for (const field of spec.fields) {
        const answer = sample.data!.values[field.id] ?? "";
        if (["text", "long_text"].includes(field.type) && answer && !kept.includes(answer))
          problems.push(`${sample.name} does not print "${field.label}" whole`);
      }
      if (!kept.includes(LONGEST_NAME)) problems.push(`${sample.name} does not print the longest name`);
      // Each row of each table, by its first written cell.
      for (const table of spec.tables)
        for (const [index, row] of (sample.data!.tables[table.id] ?? []).entries()) {
          const first = table.columns.find((column) => column.type === "text" && row[column.id]);
          if (first && !kept.includes(row[first.id]!))
            problems.push(`${sample.name} leaves out row ${index + 1} of "${table.label}"`);
        }
      if (money && !kept.includes("₦")) problems.push(`${sample.name} prints no amount in naira`);
    }
    if (sample.name.endsWith("-questions-required-only") || sample.name.endsWith("-incomplete-draft")) {
      // A question left out prints nothing: neither its question nor an invented answer.
      for (const field of spec.fields)
        if (!sample.data!.values[field.id] && lines.has(field.label))
          problems.push(`${sample.name} prints "${field.label}", which was left out`);
    }
    if (sample.name.endsWith("-incomplete-draft")) {
      if (!kept.startsWith(DRAFT_NOTICE)) problems.push(`${sample.name} does not open with the draft notice`);
    } else if (kept.startsWith(DRAFT_NOTICE)) problems.push(`${sample.name} is printed as a draft`);
  }
  assert.deepEqual(problems, []);
});
