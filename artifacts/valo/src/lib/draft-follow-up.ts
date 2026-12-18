import type { CustomerAIPreview, CustomerAITask, FinancialInput } from "@workspace/api-client-react";

/**
 * What the drafting assistant still needs, as the questions a customer reads (AI-001). The server
 * names each missing answer by its field (`missingCustomerFields` in the API); the preview asks these
 * instead, and "Answer these and ask again" reopens the request with what was sent, at the first one.
 * Each question says where the answer goes, and `target` is the field the request's form focuses.
 */
export const FOLLOW_UP = {
  issuerName: { question: "Who is it from? Add your business's name.", target: "#ai-issuerName" },
  recipientName: { question: "Who is it for? Add your customer's name.", target: "#ai-recipientName" },
  documentNumber: { question: "What reference number should it carry?", target: "#ai-documentNumber" },
  issueDate: { question: "What date should it show?", target: "#ai-issueDate" },
  lineItems: {
    question: "What are you charging for? Add at least one item with its price under Financial details.",
    target: '[data-testid="section-ai-financial"]',
  },
  amountDue: {
    question: "How much is still owed? Add the amount under Financial details.",
    target: '[data-testid="section-ai-financial"]',
  },
  dueDate: { question: "When was the payment due?", target: "#ai-dueDate" },
  balanceReconciliation: {
    question:
      "The payments you recorded already cover what was owed. Is the amount or a payment wrong? Check them under Financial details.",
    target: '[data-testid="section-ai-financial"]',
  },
  proposalPurposeAndScope: {
    question: "What is the proposal for, and what will you do? Add it in your notes.",
    target: '[data-testid="input-note-0"]',
  },
} as const satisfies Record<string, { question: string; target: string }>;

export type FollowUpKey = keyof typeof FOLLOW_UP;

/** Said when the server names an answer the site has no question for: never the field's own name. */
export const OTHER_FOLLOW_UP = "Something else is still needed. Check each part of the form, then ask again.";

const known = (key: string): key is FollowUpKey => Object.hasOwn(FOLLOW_UP, key);

/** The questions for the answers a draft still needs, in the server's order. */
export function followUpQuestions(missing: readonly string[]): string[] {
  const questions = missing.filter(known).map((key) => FOLLOW_UP[key].question);
  return missing.some((key) => !known(key)) ? [...questions, OTHER_FOLLOW_UP] : questions;
}

/** Where the request's form puts the focus: the field of the first answer still needed. */
export function firstFollowUpTarget(missing: readonly string[]): string | null {
  const key = missing.find(known);
  return key ? FOLLOW_UP[key].target : null;
}

/** The request's form as it starts again from a draft that needs more: what was sent, from the preview. */
export type ReopenedRequest = {
  task: CustomerAITask;
  fields: {
    issuerName: string;
    recipientName: string;
    documentNumber: string;
    issueDate: string;
    dueDate: string;
  };
  lines: { text: string; send: boolean }[];
  financial: FinancialInput | null;
};

const SYSTEM_BLOCK_IDS = new Set([
  "draft-opening",
  "payment-timing",
  "payment-reconciliation",
  "financial-items-v1",
  "financial-summary-v1",
]);

function cleanReopenedText(raw: string): string {
  const trimmed = raw.trim().replace(/^#{1,4}\s+/, "");
  const lines = trimmed.split("\n");
  if (
    lines.length >= 2 &&
    lines[0]!.length <= 60 &&
    !/[.:;!?]$/.test(lines[0]!.trim()) &&
    !lines[1]!.trim()
  ) {
    return lines.slice(2).join("\n").trim() || trimmed;
  }
  return trimmed;
}

/**
 * The preview of a draft holds what was sent: its fields, each note as a paragraph of its own
 * (`draft-manual-<n>`, or narrative paragraphs when reopening a finished AI draft), and its financial
 * details. Nothing else is carried over: the tone and the drafting instruction start again, and the
 * customer agrees to the notice again before asking.
 */
export function reopenedRequest(p: Pick<CustomerAIPreview, "task" | "content">): ReopenedRequest {
  const f = p.content.fields;
  const manualNotes = p.content.blocks
    .filter((block) => /^draft-manual-\d+$/.test(block.id) && block.text.trim())
    .map((block) => ({ text: block.text, send: true }));
  const hasManualBlocks = p.content.blocks.some((block) => block.id.startsWith("draft-manual-"));
  const notes =
    manualNotes.length > 0 || hasManualBlocks
      ? manualNotes
      : p.content.blocks
          .filter(
            (block) => block.type === "paragraph" && !SYSTEM_BLOCK_IDS.has(block.id) && block.text.trim(),
          )
          .map((block) => ({ text: cleanReopenedText(block.text), send: true }))
          .filter((entry) => entry.text.length > 0);
  return {
    task: p.task,
    fields: {
      issuerName: f.issuerName,
      recipientName: f.recipientName,
      documentNumber: f.documentNumber,
      issueDate: f.issueDate,
      dueDate: f.dueDate,
    },
    lines: notes.length ? notes : [{ text: "", send: true }],
    financial: p.content.financialInput ?? null,
  };
}
