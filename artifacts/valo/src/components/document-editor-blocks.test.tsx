import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { DocumentBlock } from "@workspace/api-client-react";
import { BlockEditor, withHeadingRow } from "./document-editor-blocks";
import { blankContent } from "../lib/api";
import { afterDocumentSave, checkConflictVersion, planDocumentSave } from "../lib/document-save";

test("a slow document save cannot mark later edits saved or continue in an expired session", () => {
  const draft = { title: "Synthetic title", content: blankContent() };
  const input = {
    snapshot: draft,
    revision: 3,
    currentSession: true,
    lastSaved: "",
    inFlight: false,
    questionOpen: false,
    conflict: false,
    online: true,
  };
  assert.equal(planDocumentSave({ ...input, online: false }).action, "offline");
  const sent = planDocumentSave(input);
  assert.equal(sent.action, "send");
  const changed = { ...draft, title: "Later edit" };
  assert.equal(afterDocumentSave(true, changed, sent.sent), "dirty");
  assert.equal(afterDocumentSave(false, changed, sent.sent), "ignore");
  assert.equal(afterDocumentSave(true, draft, sent.sent), "saved");
  assert.equal(planDocumentSave({ ...input, lastSaved: sent.sent }).action, "unchanged");
  for (const blocked of [
    { currentSession: false },
    { inFlight: true },
    { questionOpen: true },
    { conflict: true },
  ])
    assert.equal(planDocumentSave({ ...input, ...blocked }).action, "wait");
  const followUp = planDocumentSave({ ...input, snapshot: changed, revision: 4, lastSaved: sent.sent });
  assert.equal(followUp.action, "send");
  assert.equal(followUp.data.expectedRevision, 4);
  assert.equal(followUp.data.title, changed.title);
});

test("a conflict requires a current copy of the right document and an explicit choice for an intervening save", () => {
  const expected = { id: "synthetic", base: 3, conflict: 5 };
  const copy = (revision: number) => ({ id: expected.id, revision });
  assert.equal(checkConflictVersion("mine", expected, copy(3)), "retry");
  assert.equal(checkConflictVersion("theirs", expected, copy(4)), "retry");
  assert.equal(checkConflictVersion("theirs", expected, { id: "other", revision: 5 }), "retry");
  assert.equal(checkConflictVersion("mine", expected, copy(5)), "ready");
  assert.equal(checkConflictVersion("mine", expected, copy(6)), "changed");
  assert.equal(checkConflictVersion("theirs", expected, copy(6)), "ready");
});

// EDT-006 (docs/architecture/editor.md, slice 2): a customer's own table can print its first row as a
// heading row, which the files repeat at the top of each page.
const table: DocumentBlock = {
  id: "section-3",
  type: "table",
  text: "",
  rows: [
    ["Item", "Amount"],
    ["Synthetic chairs", "₦6,000.00"],
  ],
};
const shown = (block: DocumentBlock) =>
  renderToStaticMarkup(
    <BlockEditor
      block={block}
      index={2}
      count={3}
      onChange={() => {}}
      onMove={() => {}}
      onDelete={() => {}}
    />,
  );

test("a table's first row is marked as its heading with the block editor's choice, and the mark comes off again", () => {
  const marked = withHeadingRow(table, true);
  assert.deepEqual(marked, { ...table, headerRows: 1 });
  assert.deepEqual(withHeadingRow(marked, false), table);
  assert.ok(!("headerRows" in withHeadingRow(marked, false)));
  // The choice reads as checked only while the table is marked, and the editor shows its first row
  // as the heading.
  const checkbox = (html: string) => html.match(/<input type="checkbox"[^>]*>/)?.[0] ?? "";
  assert.match(shown(table), /First row is a heading/);
  assert.doesNotMatch(checkbox(shown(table)), /checked/);
  assert.match(checkbox(shown(marked)), /checked/);
  assert.match(shown(marked), /<tr class="font-medium">/);
  assert.doesNotMatch(shown(table), /<tr class="font-medium">/);
  // A paragraph and a list have no such choice.
  assert.doesNotMatch(
    shown({ id: "section-1", type: "paragraph", text: "Synthetic words.", rows: [] }),
    /First row is a heading/,
  );
});
