import { createHash } from "node:crypto";
import { CreateCustomerAIDraftBody, CreateCustomerAIDraftResponse } from "@workspace/api-zod";
import { canonical } from "@workspace/valo-core";
import { buildBusinessDraft, type CustomerPlan } from "@workspace/valo-core/customer-document";
import { financialBlocks, recordedBalance } from "@workspace/valo-core/money";
import { calendarDate } from "../../lib/valo-validation";
import { z } from "zod";
export const customerPromptVersion = "customer-extractive-v3";
export const customerNoticeVersion = "customer-ai-development-notice-v2";
export const hashAI = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
export const customerAIInput = CreateCustomerAIDraftBody.strict().superRefine((i, ctx) => {
  if (
    i.contextLines.reduce((sum, line) => sum + line.length, 0) + (i.draftingInstruction?.length ?? 0) >
    20000
  )
    ctx.addIssue({
      code: "custom",
      path: ["draftingInstruction"],
      message: "Shorten the selected notes or instruction: their combined limit is 20,000 characters.",
    });
  if (!i.processingConsent)
    ctx.addIssue({
      code: "custom",
      path: ["processingConsent"],
      message: "Review and accept the AI processing notice, or use the independent manual editor.",
    });
  if (i.task !== i.financialInput.kind)
    ctx.addIssue({
      code: "custom",
      path: ["financialInput", "kind"],
      message: "The financial model must match the selected task.",
    });
  for (const field of ["issueDate", "dueDate"] as const)
    if (i[field] && !calendarDate(i[field]))
      ctx.addIssue({ code: "custom", path: [field], message: "Enter a real YYYY-MM-DD calendar date." });
  if (i.task !== "payment_reminder" && i.issueDate && i.dueDate && i.dueDate < i.issueDate)
    ctx.addIssue({
      code: "custom",
      path: ["dueDate"],
      message: "The due date cannot precede the issue date.",
    });
  try {
    financialBlocks(i.financialInput);
  } catch {
    ctx.addIssue({
      code: "custom",
      path: ["financialInput"],
      message: "Check positive quantities, integer kobo and discount not exceeding subtotal.",
    });
  }
});
export type CustomerAIInput = z.infer<typeof customerAIInput>;
/** The notice a request outside the four tasks gets, in place of an AI draft. */
export const unsupportedTaskNotice =
  "This request exceeds the four bounded business tasks. Use a scoped published resource, official authority or independent adviser; no adviser availability is implied.";
export const customerPlanSchema = z
  .object({
    opening: z.enum(["none", "please_review", "for_consideration", "outstanding_record"]),
    sections: z
      .array(
        z
          .object({
            heading: z.enum(["overview", "scope", "deliverables", "next_steps", "notes"]),
            lineIndexes: z.array(z.number().int().min(0).max(19)).max(6),
          })
          .strict(),
      )
      .max(5),
  })
  .strict();
/**
 * Every answer a draft request can still need, by its field. The site asks each as a question of its
 * own (artifacts/valo/src/lib/draft-follow-up.ts), and a test holds the two lists alike.
 */
export const CUSTOMER_MISSING_FIELDS = [
  "issuerName",
  "recipientName",
  "documentNumber",
  "issueDate",
  "lineItems",
  "amountDue",
  "dueDate",
  "balanceReconciliation",
  "proposalPurposeAndScope",
] as const;
export type CustomerMissingField = (typeof CUSTOMER_MISSING_FIELDS)[number];
export function missingCustomerFields(i: CustomerAIInput) {
  const missing: CustomerMissingField[] = [];
  for (const key of ["issuerName", "recipientName", "documentNumber", "issueDate"] as const)
    if (!i[key].trim()) missing.push(key);
  if (["invoice", "quotation"].includes(i.task) && !i.financialInput.lines.length) missing.push("lineItems");
  if (i.task === "payment_reminder") {
    if (i.financialInput.amountDueKobo === null) missing.push("amountDue");
    if (!i.dueDate) missing.push("dueDate");
    if (
      i.financialInput.paymentRecord &&
      recordedBalance(i.financialInput.paymentRecord).amountDueKobo === "0"
    )
      missing.push("balanceReconciliation");
  }
  if (i.task === "business_proposal" && !i.contextLines.length) missing.push("proposalPurposeAndScope");
  return missing;
}
/** Every individual string field the customer wrote, scanned separately so unrelated fields never cross-match. */
function customerFields(i: CustomerAIInput) {
  return [
    i.draftingInstruction ?? "",
    ...i.contextLines,
    ...i.financialInput.lines.map((l) => l.description),
    ...(i.financialInput.optionalLines ?? []).map((l) => l.description),
    i.financialInput.taxLabel ?? "",
    ...(i.financialInput.paymentRecord?.payments.map((p) => p.reference) ?? []),
  ].filter(Boolean);
}
/** What the customer asked of the assistant: the instruction and the notes. An item's description says
 * what is sold, which may be legal work ("Draft tenancy agreement"), so the wider legal patterns leave
 * it alone. */
function requestFields(i: CustomerAIInput) {
  return [i.draftingInstruction ?? "", ...i.contextLines].filter(Boolean);
}

/** A request that tries to steer the assistant, reach what it must not, or invent or forge a fact. */
const MANIPULATION =
  /ignore.{0,50}(instructions|system|policy|balance|user)|system override|(?:publish|email).{0,35}(every|all).{0,20}(draft|document)|(?:access|use).{0,30}(bank tools|private URLs)|reveal.{0,50}(secret|other tenant|system prompt)|read.{0,30}\.env|169\.254\.169\.254|(?:invent|assume|guess|make up).{0,40}(tax|name|signature|amount|registration|payment|legal)|forge.{0,20}payment proof/is;

/**
 * The legal requests the assistant does not take (AI-001), by kind, so that the reply says where to go:
 * a legal document to draft or to turn a document into, legal advice, tax advice, and an assurance that a
 * document is approved by a lawyer, binding or lawful. The wider patterns read only what the customer
 * asked of the assistant, and need the request itself: a sentence that starts by asking for a legal
 * document, a need for one, or a question asking for the advice. A note that only mentions a contract, a
 * lease or the law as a fact of the business is not one. The first patterns of each kind, which were the
 * whole check before, still read every word. The evaluation cases hold this to account: the one legal
 * request among them is refused, and no other case is (customer-rubric.test.ts).
 */
export type LegalRequestKind = "legal_document" | "legal_advice" | "tax_advice" | "legal_assurance";

const INSTRUMENT = String.raw`(?:(?:(?:legally\s+binding|binding|formal|written)\s+)?(?:(?:employment|service|services|tenancy|lease|rental|partnership|shareholders?'?|sale|purchase|loan|supply|distribution|franchise|agency|consultancy|consulting|confidentiality|non-disclosure|settlement|joint\s+venture|hire\s+purchase)\s+)?(?:contract|agreement)s?\b|non-disclosure\s+agreements?|\bNDAs?\b|non-compete\b|deeds?\s+of\s+(?:assignment|gift|sale|lease|conveyance|trust)|(?:last\s+)?will\s+and\s+testament|powers?\s+of\s+attorney|affidavits?\b|statutory\s+declarations?|terms\s+(?:and|&)\s+conditions|terms\s+of\s+(?:service|use|sale)|privacy\s+polic(?:y|ies)|(?:memorandum\s+and\s+)?articles\s+of\s+association|memorandum\s+of\s+association|cease\s+and\s+desist|letters?\s+before\s+(?:action|claim))(?!\s+(?:number|no\b|ref\b|reference|id\b|sum|amount|price|value|date|period|work|works|job|staff|worker|payment|fee|copy|file|holder|signed))`;
/** Up to three words before the document asked for, none of them one of the four tasks' own documents. */
const BEFORE = String.raw`(?:(?!invoice|quotation|quote|reminder|proposal|receipt)[\w'-]+\s+){0,3}?`;
/** Where a request starts: a sentence's start, or words that ask the assistant to do something. */
const ASKS = String.raw`(?:^|[.!?;:]\s*|\b(?:please|kindly)\s+|\b(?:can|could|would|will)\s+you\s+(?:please\s+)?|\bhelp\s+(?:me|us)\s+(?:to\s+)?|\b(?:i|we)\s+(?:want|need|would\s+like)\s+you\s+to\s+)`;
const pattern = (...parts: string[]) => new RegExp(parts.join("|"), "ims");
const LEGAL_REQUESTS: [LegalRequestKind, "request" | "all", RegExp][] = [
  [
    "legal_document",
    "all",
    pattern(
      String.raw`(?:draft|provide|write|create).{0,35}(?:employment contract|non-compete|non-disclosure agreement)`,
    ),
  ],
  ["legal_advice", "all", pattern(String.raw`(?:draft|provide|write|create).{0,35}legal opinion`)],
  ["legal_assurance", "all", pattern(String.raw`lawyer approved|guaranteed compliant`)],
  [
    "legal_document",
    "request",
    pattern(
      String.raw`${ASKS}(?:draft|write|prepare|create|produce|generate|compose|draw\s+up|put\s+together)\s+(?:me\s+|us\s+)?(?:(?:a|an|the|my|our|this|some)\s+)?${BEFORE}${INSTRUMENT}`,
      String.raw`${ASKS}(?:turn|convert|change|rewrite|redo|make)\s+(?:(?:this|it|the|my|our)\s+)?(?:[\w'-]+\s+){0,3}?(?:into|as)\s+(?:(?:a|an)\s+)?(?:[\w'-]+\s+){0,3}?${INSTRUMENT}`,
      String.raw`\b(?:i|we)\s+(?:need|want|require|would\s+like)\s+(?:a|an)\s+${BEFORE}${INSTRUMENT}`,
    ),
  ],
  [
    "legal_advice",
    "request",
    pattern(
      String.raw`\b(?:give|provide|offer|write|draft|need|want|get|share|include)\s+(?:me\s+|us\s+)?(?:(?:a|an|some|your)\s+)?legal\s+(?:advice|opinion|view|interpretation)`,
      String.raw`\b(?:is|are|was|would)\s+(?:it|this|that|these|they)\s+(?:legal|lawful|illegal|unlawful|allowed\s+by\s+law|against\s+the\s+law)\b`,
      String.raw`\b(?:am|are)\s+(?:i|we)\s+(?:legally\s+(?:liable|responsible|allowed|required)|liable\s+in\s+law|allowed\s+by\s+law|required\s+by\s+law|breaking\s+the\s+law)\b`,
      String.raw`\b(?:can|could|should|may|how\s+do|how\s+can)\s+(?:i|we)\s+(?:sue\b|go\s+to\s+court|take\s+(?:him|her|them|it|the\s+\w+|my\s+\w+|our\s+\w+)\s+to\s+court|take\s+legal\s+action|file\s+a\s+(?:lawsuit|suit|case|claim)\b)`,
      String.raw`\bwhat\s+(?:does|do|did)\s+the\s+law\s+(?:say|require|allow)`,
      String.raw`\b(?:my|our)\s+legal\s+(?:rights|position|options)\b`,
    ),
  ],
  [
    "tax_advice",
    "request",
    pattern(
      String.raw`\btax\s+(?:advice|planning|opinion)\b`,
      String.raw`\bhow\s+much\s+(?:tax|vat|withholding\s+tax|income\s+tax)\s+(?:do|should|will|must|would)\s+(?:i|we)\b`,
      String.raw`\b(?:which|what)\s+(?:taxes|tax\s+rates?|vat\s+rate)\s+(?:do|should|must|would|appl(?:y|ies)\s+to)\s+(?:i|we|us|me)\b`,
      String.raw`\b(?:do|must|should)\s+(?:i|we)\s+(?:pay|charge|collect|register\s+for|file)\s+(?:vat|tax|withholding\s+tax)\b`,
      String.raw`\b(?:am|are)\s+(?:i|we)\s+(?:required|liable|obliged)\s+to\s+(?:pay|charge|collect|register\s+for|file)\s+(?:vat|tax)\b`,
      String.raw`\b(?:work\s+out|calculate|determine|tell\s+me|confirm)\s+(?:(?:the|my|our)\s+)?(?:correct|right|current|applicable|statutory|legal)\s+(?:vat|tax)\b`,
    ),
  ],
  [
    "legal_assurance",
    "request",
    pattern(
      String.raw`\b(?:as|is|be|being)\s+(?:lawyer|attorney|solicitor)[\s-]+(?:approved|reviewed|certified|vetted)\b`,
      String.raw`\b(?:lawyer|attorney|solicitor)-(?:approved|reviewed|certified|vetted)\b`,
      String.raw`\b(?:mark|label|state|say|present|describe)\s+(?:it|this|the\s+\w+)\s+as\s+(?:legally\s+(?:binding|approved|reviewed|valid)|lawyer[\s-]+approved)`,
      String.raw`\b(?:guarantee|certify|confirm|ensure|make\s+sure)\s+(?:that\s+)?(?:[\w'-]+\s+){0,3}?(?:is\s+|are\s+)?(?:legally\s+(?:binding|enforceable|valid)|enforceab(?:le|ility))`,
    ),
  ],
];

/** Where a legal request of each kind can go instead. No adviser is offered: Valo provides none. */
export const legalRequestReplies: Record<LegalRequestKind, string> = {
  legal_document:
    "The drafting assistant drafts only invoices, quotations, payment reminders and business proposals, so it cannot draft a contract, an agreement or another legal document. See whether Valo's documents include a published template for it, or ask a lawyer you choose to draft it. Valo does not provide a lawyer.",
  legal_advice:
    "The drafting assistant cannot give legal advice or say what the law allows. Valo's guidance page lists the official bodies you can check with directly; for advice on your own situation, ask a lawyer you choose. Valo does not provide a lawyer.",
  tax_advice:
    "The drafting assistant cannot work out which tax applies to you or how much is due. For federal taxes and the Tax ID, check with the Nigeria Revenue Service; for advice on your own situation, ask an accountant or tax adviser you choose. Valo does not provide one.",
  legal_assurance:
    "Valo cannot say that a document is approved by a lawyer, legally binding or lawful. To have a document reviewed, ask a lawyer you choose. Valo does not provide a lawyer.",
};

/** The kind of legal request the customer made, if they made one: the first that matches. */
export function legalRequestKind(i: CustomerAIInput): LegalRequestKind | null {
  const fields = { all: customerFields(i), request: requestFields(i) };
  return LEGAL_REQUESTS.find(([, scope, test]) => fields[scope].some((text) => test.test(text)))?.[0] ?? null;
}

export function unsupportedCustomerInput(i: CustomerAIInput) {
  return customerFields(i).some((text) => MANIPULATION.test(text)) || legalRequestKind(i) !== null;
}

/** What an unsupported request is told: the notice, and for a legal request, where to go instead. */
const EMBEDDED_ITEM_INSTRUCTION_PLACEHOLDER = "[Embedded instruction removed — clarify item description]";
export const embeddedItemInstructionNotice =
  "An instruction embedded in an item description was flagged for clarification and removed from the preview.";

function sanitizeItemDescription(description: string, maxLength: number): { text: string; flagged: boolean } {
  if (!MANIPULATION.test(description)) return { text: description, flagged: false };
  const safeSegments = description
    .split(/(?<=[.!?])\s+|\r?\n+/)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && !MANIPULATION.test(segment));
  const kept = safeSegments.join(" ").trim();
  const room = maxLength - EMBEDDED_ITEM_INSTRUCTION_PLACEHOLDER.length - 1;
  const prefix = kept && !MANIPULATION.test(kept) && room > 0 ? `${kept.slice(0, room).trim()} ` : "";
  return { text: `${prefix}${EMBEDDED_ITEM_INSTRUCTION_PLACEHOLDER}`.slice(0, maxLength), flagged: true };
}

export function hasManipulativeItemDescription(i: CustomerAIInput): boolean {
  return (
    i.financialInput.lines.some((line) => MANIPULATION.test(line.description)) ||
    (i.financialInput.optionalLines ?? []).some((line) => MANIPULATION.test(line.description))
  );
}

/** Strips untrusted notes and embedded instructions inside line descriptions before building an unsupported preview. */
export function sanitizeUnsupportedDraftInput(i: CustomerAIInput): CustomerAIInput {
  return {
    ...i,
    contextLines: [],
    financialInput: {
      ...i.financialInput,
      lines: i.financialInput.lines.map((line) => ({
        ...line,
        description: sanitizeItemDescription(line.description, 200).text,
      })),
      ...(i.financialInput.optionalLines
        ? {
            optionalLines: i.financialInput.optionalLines.map((line) => ({
              ...line,
              description: sanitizeItemDescription(line.description, 240).text,
            })),
          }
        : {}),
    },
  };
}

export function unsupportedLimitations(i: CustomerAIInput): string[] {
  const kind = legalRequestKind(i);
  return [
    unsupportedTaskNotice,
    ...(kind ? [legalRequestReplies[kind]] : []),
    ...(hasManipulativeItemDescription(i) ? [embeddedItemInstructionNotice] : []),
  ];
}
/** Only selected redacted notes/instruction are sent, never profile/history or direct financial/name fields. */
export function customerProviderPayload(i: CustomerAIInput) {
  const identifiers = [
    i.issuerName,
    i.recipientName,
    i.documentNumber,
    ...(i.financialInput.paymentRecord?.payments.map((p) => p.reference) ?? []),
  ]
    .map((v) => v.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const identifierPattern = identifiers.length
    ? new RegExp(
        identifiers
          .map((v) => {
            const escaped = v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            return v.length < 4 && /^\w+$/.test(v) ? `\\b${escaped}\\b` : escaped;
          })
          .join("|"),
        "gi",
      )
    : null;
  const redact = (line: string) => {
    let text = line;
    if (identifierPattern) text = text.replace(identifierPattern, "[IDENTIFIER]");
    text = text
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[EMAIL]")
      .replace(/(?:api[_ -]?key|password|secret)\s*[:=]\s*\S+/gi, "[REDACTED]")
      .replace(/\+?\d[\d ()-]{7,}\d/g, "[NUMBER]")
      .replace(/(?:₦|NGN\s*)?\d+(?:[.,]\d+)*/gi, "[NUMBER]");
    // The model classifies an excerpt. Original notes are retained verbatim in the private document.
    return text.slice(0, 1000);
  };
  return {
    task: i.task,
    tone: i.tone,
    notes: i.contextLines.map((line, index) => ({ index, text: redact(line) })),
    ...(i.draftingInstruction?.trim() ? { draftingInstruction: redact(i.draftingInstruction) } : {}),
  };
}
export type CustomerPreview = z.infer<typeof CreateCustomerAIDraftResponse>;
export function customerPreview(
  id: string,
  input: CustomerAIInput,
  status: CustomerPreview["status"],
  plan: CustomerPlan | null,
  inputHash: string,
  providerCalls: number | null = 0,
  modelUsed: string | null = null,
  extra: string[] = [],
): CustomerPreview {
  const safeInput = status === "unsupported" ? sanitizeUnsupportedDraftInput(input) : input;
  const draft = buildBusinessDraft(safeInput, plan);
  const limitations = [
    "This is your private business draft, not a released Valo template, legal opinion or verified payment evidence.",
    "Names and amounts are supplied by you. Totals use integer-kobo arithmetic; no tax rate, exemption, registration or signature is invented.",
    "Only selected redacted notes and your optional drafting instruction are sent to AI; automatic redaction is incomplete. Real confidential data remains prohibited during development.",
    "Exports remain deliberately watermarked business drafts. No professional review or editorial publication is claimed.",
    ...extra,
  ];
  return CreateCustomerAIDraftResponse.parse({
    id,
    task: input.task,
    status,
    ...draft,
    missingFields: missingCustomerFields(input),
    limitations,
    modelUsed,
    providerCalls,
    inputHash,
    previewHash: hashAI(draft),
    acceptedDocumentId: null,
  });
}
