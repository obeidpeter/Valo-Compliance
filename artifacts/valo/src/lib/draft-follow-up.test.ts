import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanonicalDocument, FinancialInput } from "@workspace/api-client-react";
import {
  FOLLOW_UP,
  OTHER_FOLLOW_UP,
  firstFollowUpTarget,
  followUpQuestions,
  reopenedRequest,
} from "./draft-follow-up";

// AI-001: the drafting assistant's follow-up questions in plain words (docs/architecture/finishing-plan.md,
// Phase 6). The server names each missing answer by its field; a customer reads a question instead.
test("the drafting assistant asks for what it still needs in questions, never by a field's name, in the server's order", () => {
  const keys = Object.keys(FOLLOW_UP) as (keyof typeof FOLLOW_UP)[];
  const questions = followUpQuestions(keys);
  assert.deepEqual(
    questions,
    keys.map((key) => FOLLOW_UP[key].question),
  );
  for (const question of questions) {
    assert.match(question, /\?/, question);
    for (const key of keys) assert.ok(!question.includes(key), `"${question}" names ${key}`);
    assert.doesNotMatch(question, /\b[a-z]+[A-Z]\w*/, question);
  }
  // In the order the server gives, which is not the order of the fields' names.
  assert.deepEqual(followUpQuestions(["issuerName", "dueDate"]), [
    FOLLOW_UP.issuerName.question,
    FOLLOW_UP.dueDate.question,
  ]);
  // An answer the site has no question for is asked about in general words, once, and never by its name.
  assert.deepEqual(followUpQuestions(["issueDate", "somethingNew", "anotherField"]), [
    FOLLOW_UP.issueDate.question,
    OTHER_FOLLOW_UP,
  ]);
  assert.deepEqual(followUpQuestions([]), []);
  // The request's form focuses the first answer it has a field for.
  assert.equal(firstFollowUpTarget(["somethingNew", "recipientName", "issueDate"]), "#ai-recipientName");
  assert.equal(firstFollowUpTarget(["lineItems"]), '[data-testid="section-ai-financial"]');
  assert.equal(firstFollowUpTarget(["somethingNew"]), null);
});

test("a draft that needs more opens the request again with its fields, its notes and its financial details, and nothing else", () => {
  const financialInput: FinancialInput = {
    kind: "invoice",
    lines: [{ description: "Synthetic chairs", quantity: "2", unitPriceKobo: "150000" }],
    taxAmountKobo: null,
    taxLabel: "VAT",
    discountKobo: null,
    amountDueKobo: null,
  };
  const content: CanonicalDocument = {
    fields: {
      issuerName: "Synthetic Traders Ltd",
      recipientName: "",
      documentNumber: "INV-SYN-1",
      issueDate: "",
      dueDate: "2026-12-12",
      notes: "Business draft prepared from supplied fields.",
    },
    blocks: [
      { id: "draft-manual-0", type: "paragraph", text: "Synthetic delivery to the Ikeja shop.", rows: [] },
      { id: "draft-manual-1", type: "paragraph", text: "   ", rows: [] },
      { id: "draft-manual-2", type: "paragraph", text: "Synthetic set-up on the same day.", rows: [] },
      { id: "invoice-lines", type: "table", text: "", rows: [["Synthetic chairs", "2", "₦1,500.00"]] },
    ],
    selectedClauses: [],
    financialInput,
    formatting: { font: "serif", accent: "forest" },
  };
  assert.deepEqual(reopenedRequest({ task: "invoice", content }), {
    task: "invoice",
    fields: {
      issuerName: "Synthetic Traders Ltd",
      recipientName: "",
      documentNumber: "INV-SYN-1",
      issueDate: "",
      dueDate: "2026-12-12",
    },
    lines: [
      { text: "Synthetic delivery to the Ikeja shop.", send: true },
      { text: "Synthetic set-up on the same day.", send: true },
    ],
    financial: financialInput,
  });
  // No notes: the form starts with one empty note, as it does when opened afresh.
  const empty = reopenedRequest({
    task: "invoice",
    content: { ...content, blocks: [{ id: "draft-manual-empty", type: "paragraph", text: "", rows: [] }] },
  });
  assert.deepEqual(empty.lines, [{ text: "", send: true }]);
  // A payment reminder's preview also holds the sentences Valo writes about the payment's timing and
  // what to do if it was paid. They are not the customer's notes, so they are not carried as notes.
  const reminder = reopenedRequest({
    task: "payment_reminder",
    content: {
      ...content,
      blocks: [
        { id: "payment-timing", type: "paragraph", text: "Upcoming payment: synthetic.", rows: [] },
        {
          id: "payment-reconciliation",
          type: "paragraph",
          text: "If you have already paid, synthetic.",
          rows: [],
        },
        { id: "draft-manual-0", type: "paragraph", text: "Synthetic invoice INV-SYN-1.", rows: [] },
      ],
    },
  });
  assert.deepEqual(reminder.lines, [{ text: "Synthetic invoice INV-SYN-1.", send: true }]);
  // No financial details: the form starts them afresh.
  const { financialInput: _omitted, ...withoutMoney } = content;
  assert.equal(reopenedRequest({ task: "business_proposal", content: withoutMoney }).financial, null);
  // Reopening an AI-organized draft (whose narrative blocks are not draft-manual-N) carries its paragraphs
  // so the user can revise inputs or switch tone without losing their notes.
  const organized = reopenedRequest({
    task: "business_proposal",
    content: {
      ...content,
      blocks: [
        { id: "ai-section-0", type: "paragraph", text: "Scope: deliver 12 units.", rows: [] },
        { id: "financial-summary-v1", type: "table", text: "", rows: [["Total", "₦3,000.00"]] },
        { id: "payment-timing", type: "paragraph", text: "System timing line.", rows: [] },
      ],
    },
  });
  assert.deepEqual(organized.lines, [{ text: "Scope: deliver 12 units.", send: true }]);
});
