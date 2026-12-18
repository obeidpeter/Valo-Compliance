import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { expect, type Page } from "@playwright/test";
import * as api from "@workspace/api-zod";
import { baselineTemplates, sha256 } from "@workspace/valo-core";
import { buildBusinessDraft } from "@workspace/valo-core/customer-document";
import { parseFormText } from "@workspace/valo-core/form-text";
import { DRAFT_NOTICE } from "@workspace/valo-core/printed-page";
import { GUIDED_TEMPLATE_IDS } from "@workspace/valo-core/guided";
import { emptyFormData, formDocumentContent } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import type { GuidedDataV2 } from "@workspace/valo-core/guided-v2";
import {
  compileGuidedContent,
  emptyGuidedData,
  guidedDataFromBlocks,
} from "@workspace/valo-core/guided-runtime";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import {
  menuProblems,
  phoneProblems,
  ready,
  settled,
  startApp,
  wcagFailures,
  type Api,
} from "../test-support/app-in-browser";
import { legalRequestReplies } from "../modules/ai-lanes/valo-customer-ai-domain";
import { proposedFormText } from "../modules/manual-library/form-text-maps";
import { oldWordsIn } from "../test-support/old-words";
import { answers as publicAnswers } from "../test-support/public-answers";
import { everyAnswer } from "../test-support/complete-answers";
import { planSalesChange } from "../modules/workspaces/sales-book";
import { documentInput, documentUpdate } from "../lib/valo-validation";

/**
 * NFR-006: "WCAG 2.2 AA target across critical flows; keyboard, visible focus, screen-reader labels,
 * errors and reflow", checked by "Automated checks plus manual keyboard and assistive-technology
 * review".
 *
 * The web app signed in, on an emulated phone. The compiled app cannot sign in here: the identity
 * provider's script cannot load in a test. So the app is bundled with a stand-in for the identity
 * library that reports one signed-in synthetic account. Everything else is the app's own code, from
 * its routes and account boundary to each screen, styled with its compiled CSS. The API is answered
 * in the page with synthetic data its contract's schemas accept. The automated check is axe-core
 * with the WCAG 2.0, 2.1 and 2.2 A and AA rules. It is not a manual or assistive-technology review,
 * and it does not check the identity provider's own sign-in and account widgets.
 */
let app: Awaited<ReturnType<typeof startApp>>;
before(async () => {
  app = await startApp("signed-in");
});
after(() => app.close());

const WORKSPACE = "00000000-0000-4000-8000-000000000001",
  DOCUMENT = "00000000-0000-4000-8000-00000000d001",
  ASSESSMENT = "00000000-0000-4000-8000-00000000a001",
  DRAFT = "00000000-0000-4000-8000-00000000e001",
  NEEDS_DRAFT = "00000000-0000-4000-8000-00000000e002",
  TASK = "00000000-0000-4000-8000-00000000c001";
const at = (day: number) => new Date(Date.UTC(2026, 10, day, 9)).toISOString();
const profile = {
  businessName: "Synthetic Trading Ltd",
  legalForm: "limited_company",
  registrationStatus: "registered",
  activities: ["Retail of household goods"],
  state: "Lagos",
  lga: "Ikeja",
  employees: "4",
  turnoverBand: "under_5m",
  turnoverYear: "2025",
  turnoverMetric: "gross_revenue",
  turnoverCurrency: "NGN",
  premises: "yes",
  manufacturing: "no",
  importing: "no",
  personalData: "yes",
  marketingConsent: false,
} as const;
const content = {
  fields: {
    issuerName: "Synthetic Trading Ltd",
    recipientName: "Synthetic Customer Enterprises",
    documentNumber: "INV-0007",
    issueDate: "2026-11-18",
    dueDate: "2026-12-02",
    notes: "Synthetic test fixture.",
  },
  blocks: [{ id: "section-1", type: "paragraph", text: "Supply of synthetic goods, as agreed.", rows: [] }],
  selectedClauses: [],
  financialInput: {
    kind: "invoice",
    lines: [
      { description: "Synthetic item", quantity: "2", unitPriceKobo: "150000" },
      { description: "Synthetic delivery", quantity: "1", unitPriceKobo: "50000" },
    ],
    taxAmountKobo: null,
    taxLabel: "VAT",
    discountKobo: null,
    amountDueKobo: null,
  },
  formatting: { font: "sans", accent: "forest" },
} as const;
const document = (revision: number) => ({
  revisionId: `00000000-0000-4000-8000-00000000f00${revision}`,
  id: DOCUMENT,
  title: "Synthetic invoice",
  revision,
  content,
  contentHash: String(revision).repeat(64),
  createdAt: at(16),
  updatedAt: at(16 + revision),
  status: "business_draft",
  templateVersion: null,
  form: null,
});
const task = (n: number, state: "not_started" | "in_progress" | "completed_by_user" | "needs_review") => ({
  id: TASK.slice(0, -1) + n,
  title: `Synthetic task ${n}`,
  notes: "Synthetic test fixture.",
  state,
  revision: 1,
  dueDate: `2026-12-0${n}`,
  dateConfirmed: n % 2 === 1,
  assessmentId: null,
  ruleId: null,
  needsReview: state === "needs_review",
  createdAt: at(10),
  updatedAt: at(12),
});
const tasks = [task(1, "not_started"), task(2, "in_progress"), task(3, "needs_review")];
const assessment = {
  id: ASSESSMENT,
  profileRevision: 3,
  facts: {
    legalForm: "limited_company",
    registrationStatus: "registered",
    activities: ["retail"],
    state: "Lagos",
    lga: "Ikeja",
    employees: "4",
    turnoverBand: "under_5m",
    turnoverYear: "2025",
    turnoverMetric: "gross_revenue",
    turnoverCurrency: "NGN",
    premises: "yes",
    manufacturing: "no",
    importing: "no",
    personalData: "yes",
  },
  result: {
    schemaVersion: "checker-result-v1",
    asOfDate: "2026-11-18",
    rulesetVersion: "synthetic-ruleset",
    items: [
      {
        ruleId: "SYNTHETIC-RULE-1",
        ruleVersion: 1,
        requirementVersionId: "synthetic-requirement",
        title: "Synthetic rule, not a released rule",
        label: "May apply",
        reason: "Synthetic test fixture reason.",
        missingFacts: ["employees"],
        matchedFacts: ["legalForm"],
        nextStep: "Synthetic test fixture next step.",
        jurisdiction: { level: "federal" },
        sources: [
          {
            id: "synthetic-source",
            url: "https://example.test/synthetic-source",
            title: "Synthetic source",
            locator: "Section 1",
            quote: "Synthetic quotation, not an official source.",
            snapshotHash: "b".repeat(64),
          },
        ],
        relatedTemplateIds: [],
      },
    ],
    unanswered: [],
    gaps: ["Synthetic coverage gap."],
    recommendedTemplateIds: [],
    officialRoutes: [{ title: "Synthetic official route", url: "https://example.test/route" }],
    notice: "Synthetic test fixture; not legal advice.",
    sourceBackedRecommendations: 1,
    resultHash: "c".repeat(64),
  },
  createdAt: at(18),
};
const privacyCase = {
  id: "00000000-0000-4000-8000-00000000b001",
  workspaceId: WORKSPACE,
  reference: "PRV-SYNTH-1",
  kind: "export",
  message: "Synthetic privacy request.",
  status: "verified",
  version: 2,
  assigned: false,
  verifiedAt: at(15),
  resultAvailable: false,
  resultScope: "Synthetic scope.",
  createdAt: at(14),
  updatedAt: at(15),
} as const;

/** A standing hold of its own on the workspace, placed by another member of privacy staff
 * (docs/architecture/privacy-requests.md, slice 4). */
const privacyHold = {
  id: "00000000-0000-4000-8000-00000000c101",
  workspaceId: WORKSPACE,
  reason: "Synthetic: an authority asked Valo to keep this workspace's data.",
  placedAt: at(16),
  placedByYou: false,
  released: false,
  releasedAt: null,
  releaseReason: null,
  releasedByYou: false,
} as const;

/** Synthetic answers, each checked against the contract's schema, keyed by method and API path. */
/**
 * A page of one history as the System area's audit history reads it (ADM-009,
 * docs/architecture/audit-trail.md, slice 4): one synthetic entry on each of two pages.
 */
function auditHistoryPage(query: URLSearchParams) {
  const kinds = ["access", "safety", "prices", "refunds", "counts"],
    kind = query.get("kind") ?? "access",
    page = Number(query.get("page") ?? 1),
    id = (n: number) => `00000000-0000-4000-8000-${(0xaa0000 + n).toString(16).padStart(12, "0")}`;
  const entry = {
    access: {
      actor: "user_synthetic_accessibility",
      action: "Read in system",
      object: "audit_history:access",
      reason: `Read page ${page} of the access history`,
    },
    safety: {
      actor: "user_synthetic_editor",
      action: "source: hold",
      object: "source:SRC-SYNTH-01",
      reason: "Synthetic: held while its official copy is checked.",
    },
    prices: { actor: "valo_app", action: "Price created", object: `price:${id(1)}`, reason: null },
    refunds: { actor: "user_synthetic_finance", action: "approved", object: `refund:${id(2)}`, reason: null },
    counts: {
      actor: "worker",
      action: "Every history matched its digest",
      object: "histories",
      reason: null,
    },
  }[kind];
  return api.GetAuditHistoryResponse.parse({
    kind,
    entries: entry ? [{ id: id(16 * kinds.indexOf(kind) + page), at: at(25 - page), ...entry }] : [],
    page,
    pageSize: 50,
    total: 51,
    notice: `Synthetic notice for the ${kind} history.`,
  });
}

/**
 * The System area's alerts as the worker's journal gives them (SEC-008, NFR-010, docs/architecture/alerts.md,
 * part 1): one address refused over its limit now, and the export queue Valo could not read, and then could.
 */
const alertId = (n: number) => `00000000-0000-4000-8000-${(0xab0000 + n).toString(16).padStart(12, "0")}`;
const refusedAlert = {
  id: alertId(1),
  code: "DENIED_ACCESS_DETECTED",
  title: "One address is being refused again and again",
  state: "active",
  at: at(24),
  reading: 21,
  threshold: 20,
  runbook: "Security/privacy incident",
  accountable: "Incident lead + privacy owner",
} as const;
const exportQueueAlert = {
  code: "EXPORTS_PROBE_UNAVAILABLE",
  title: "Valo cannot read the export queue",
  threshold: 100,
  runbook: "Broken export / AI outage",
  accountable: "Engineering",
} as const;
const operationalAlerts = api.GetOperationalAlertsResponse.parse({
  active: [refusedAlert],
  changes: [
    refusedAlert,
    { ...exportQueueAlert, id: alertId(2), state: "resolved", at: at(23), reading: 3 },
    { ...exportQueueAlert, id: alertId(3), state: "active", at: at(22), reading: null },
  ],
});

/** A corpus of synthetic acceptance cases as the reviewer's page reads it (decision 0016, slice 1). */
function acceptanceCases(corpus: string) {
  const prefix =
    { editorial: "EVAL-EDP-C", checker: "CHK-CAND-SYNTH-", customer_ai: "CAI-CAND-SYNTH-" }[corpus] ??
    "SYNTH-";
  return api.ListAcceptanceCasesResponse.parse({
    corpus,
    claim:
      "This confirms that the case's expected outcome follows from its cited sources. It is not legal, tax or regulatory advice unless the reviewer is engaged to give that.",
    cases: [
      {
        id: `${prefix}001`,
        hash: "a".repeat(64),
        title: "Synthetic case: a misquoted citation in a held template",
        expected: ["decision: hold", "Name the misquoted citation and hold the template."],
        critical: ["The template is published with the misquoted citation."],
        sources: ["SYNTH-SOURCE-01", "EDP-010"],
        decision: {
          answer: "confirmed",
          reason: "The cited excerpt shows the quotation differs from its source.",
          reviewer: "user_synthetic_reviewer",
          createdAt: at(12),
        },
        decisions: 2,
      },
      {
        id: `${prefix}002`,
        hash: "b".repeat(64),
        title: "Synthetic case: a source not checked for over a day",
        expected: ["decision: hold", "Hold the guide until its source is checked again."],
        critical: ["The guide is published on a source not checked for over a day."],
        sources: ["SYNTH-SOURCE-02"],
        decision: null,
        decisions: 0,
      },
    ],
    confirmed: 1,
    rejected: 0,
  });
}

/** The latest kept run of a corpus as the reviewer's page reads it (decision 0016, slice 2). */
function acceptanceRun(corpus: string) {
  if (corpus !== "checker") return api.ListAcceptanceRunResponse.parse({ corpus, run: null });
  const left = (id: string, decided: boolean) => ({
    caseId: id,
    caseHash: (decided ? "c" : "d").repeat(64),
    title: `Synthetic scenario ${id}`,
    status: "differs",
    reason: "The research note's own result, which the check repeats.",
    sections: [
      {
        heading: "Expected",
        lines: ["applicability: not applicable", "result: Not indicated by these answers"],
      },
      {
        heading: "The live check",
        lines: ["result: Likely relevant", "reason: Section 1(1) names importation."],
      },
    ],
    resultHash: (decided ? "e" : "f").repeat(64),
    current: true,
    decision: decided
      ? {
          answer: "met",
          reason: "The live result follows from the section the scenario cites.",
          reviewer: "user_synthetic_reviewer",
          createdAt: at(12),
        }
      : null,
    decisions: decided ? 1 : 0,
  });
  return api.ListAcceptanceRunResponse.parse({
    corpus,
    run: {
      id: "00000000-0000-4000-8000-0000000aa001",
      keptBy: "operator:synthetic-operator",
      createdAt: at(11),
      resultsHash: "a".repeat(64),
      summary: ["The live check on the rules this database releases."],
      cases: 80,
      statuses: [
        { status: "differs", count: 2 },
        { status: "matches_expected", count: 78 },
      ],
      left: [left("CHK-CAND-SYNTH-001", true), left("CHK-CAND-SYNTH-002", false)],
      met: 1,
      notMet: 0,
      score: {
        scored: 80,
        counted: 1,
        excluded: 0,
        notCounted: 79,
        required: 80,
        critical: 0,
        meetsBar: false,
        recordHash: "b".repeat(64),
      },
    },
  });
}

/** A difference a daily payment check found for a paid order, and one for an abandoned order (PAY-007). */
const paymentDifference = {
  id: "00000000-0000-4000-8000-00000000c101",
  orderId: "00000000-0000-4000-8000-00000000a102",
  reference: "valo-test-synthetic-paid",
  amountKobo: 250000,
  currency: "NGN",
  orderStatus: "verified_success",
  day: "2026-11-24",
  status: "needs_review" as const,
  finding: "EVENT_MISSING;ENTITLEMENT_DIFFERENCE",
  attempts: 0,
  outcome: null,
  resolvedAt: null,
  resolvedByYou: false,
  reason: null,
};
const abandonedPaymentDifference = {
  ...paymentDifference,
  id: "00000000-0000-4000-8000-00000000c102",
  orderId: "00000000-0000-4000-8000-00000000a103",
  reference: "valo-test-synthetic-abandoned",
  amountKobo: 150000,
  orderStatus: "abandoned",
  finding: "NO_ANSWER",
  attempts: 3,
};
/** A Paystack event Valo could not match, waiting for finance (PAY-007, docs/architecture/reconciliation.md,
 * slice 3a). */
const unmatchedPaymentEvent = {
  id: "00000000-0000-4000-8000-00000000e101",
  eventType: "charge.success",
  reference: "valo-test-synthetic-unknown",
  receivedAt: "2026-11-24T09:00:00.000Z",
  finding: "UNMATCHED_REFERENCE",
  attempts: 1,
  resolvedAt: null,
  resolvedByYou: false,
  reason: null,
};
const answers: Record<string, unknown> = {
  "GET /workspace/sales": api.GetSalesBookResponse.parse({
    revision: 0,
    contacts: [],
    items: [],
    sales: [],
    payments: [],
  }),
  // The workspace's support requests page (WRK-001) lists the customer's own requests.
  "GET /workspace/support-cases": api.ListCustomerSupportCasesResponse.parse({
    cases: [],
    page: 1,
    pageSize: 25,
    hasMore: false,
    notice: "Synthetic test fixture: a note in the server's own words.",
  }),
  [`GET /workspace`]: api.GetWorkspaceResponse.parse({
    id: WORKSPACE,
    profileRevision: 3,
    profile,
    documentCount: 1,
  }),
  [`GET /workspace/documents`]: api.ListDocumentsResponse.parse([document(3)]),
  // The document's template has a newer version, so the editor and the list show their notice and mark
  // (docs/architecture/editions.md).
  [`GET /workspace/document-editions`]: api.ListDocumentEditionsResponse.parse({
    items: [
      {
        documentId: DOCUMENT,
        title: "Synthetic invoice",
        version: 1,
        state: "replaced",
        since: "2026-11-25T09:00:00.000Z",
        reason: null,
        current: { version: 2, href: "/library/manual-00000000-0000-4000-8000-00000000a201" },
      },
    ],
  }),
  // No template's wording is released for its form: every document starts with its questions.
  [`GET /workspace/form-templates`]: api.ListFormTemplatesResponse.parse({
    templates: [],
    needsPurchase: [],
  }),
  [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(document(3)),
  [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([
    document(3),
    document(2),
  ]),
  [`GET /workspace/assessments`]: api.ListAssessmentsResponse.parse([assessment]),
  [`GET /workspace/assessments/${ASSESSMENT}`]: api.GetAssessmentResponse.parse(assessment),
  [`GET /workspace/ai-drafts`]: api.ListCustomerAIDraftsResponse.parse([]),
  [`GET /workspace/ai-usage`]: api.GetCustomerAIUsageResponse.parse({
    enabled: false,
    workspaceUsed: 0,
    workspaceDailyLimit: 0,
    minuteLimit: 0,
    globalAvailable: false,
    manualFallbackAvailable: true,
    policyNotice: "Synthetic test fixture: AI drafting is not enabled.",
    allowanceNotice: null,
  }),
  [`GET /workspace/ai-drafts/${DRAFT}`]: api.GetCustomerAIDraftResponse.parse({
    id: DRAFT,
    task: "invoice",
    status: "manual_fallback",
    title: "Synthetic invoice draft",
    content,
    missingFields: [],
    limitations: ["Synthetic test fixture limitation."],
    modelUsed: null,
    providerCalls: 0,
    inputHash: "d".repeat(64),
    previewHash: "e".repeat(64),
    acceptedDocumentId: null,
  }),
  // A quotation request that needs two more answers, with one note and the fixture's financial details,
  // built as the server builds a draft it has not asked the assistant for. A quotation, not the form's
  // first choice of an invoice, so that opening it again shows the request's own task.
  [`GET /workspace/ai-drafts/${NEEDS_DRAFT}`]: api.GetCustomerAIDraftResponse.parse({
    id: NEEDS_DRAFT,
    task: "quotation",
    status: "needs_information",
    ...buildBusinessDraft(
      {
        task: "quotation",
        tone: "neutral",
        issuerName: "Synthetic Trading Ltd",
        recipientName: "",
        documentNumber: "QUO-0007",
        issueDate: "",
        dueDate: "2026-12-02",
        contextLines: ["Synthetic delivery to the Ikeja shop."],
        financialInput: {
          ...content.financialInput,
          kind: "quotation",
          lines: [...content.financialInput.lines],
        },
      },
      null,
    ),
    missingFields: ["recipientName", "issueDate"],
    limitations: ["Synthetic test fixture limitation."],
    modelUsed: null,
    providerCalls: 0,
    inputHash: "d".repeat(64),
    previewHash: "f".repeat(64),
    acceptedDocumentId: null,
  }),
  [`GET /workspace/tasks/page`]: api.ListTasksPageResponse.parse({
    items: tasks,
    total: tasks.length,
    openCount: tasks.length,
    filteredTotal: tasks.length,
    page: 1,
    pageSize: 20,
    hasNext: false,
  }),
  [`GET /workspace/tasks`]: api.ListTasksResponse.parse(tasks),
  [`GET /workspace/reminder-preferences`]: api.GetReminderPreferencesResponse.parse({
    enabled: true,
    offsets: [7, 1],
    revision: 1,
    timezone: "Africa/Lagos",
    deliveryAvailable: false,
    deliveryBlocker: "Synthetic test fixture: email delivery is not configured.",
  }),
  [`GET /workspace/reminders`]: api.ListRemindersResponse.parse([
    {
      id: "00000000-0000-4000-8000-00000000c101",
      taskId: tasks[0]!.id,
      scheduledAt: at(25),
      status: "held",
      attempts: 0,
      nextAttemptAt: null,
      lastAttemptAt: null,
      reason: "Synthetic test fixture.",
      deliveredAt: null,
      delivery: null,
      deliveryAt: null,
    },
  ]),
  [`GET /workspace/purchases`]: api.GetCustomerPurchasesResponse.parse({
    ownedDownloads: [],
    available: true,
    message: "Synthetic test fixture: payments run in test mode only.",
    livePaymentsEnabled: false,
    ordersInTestMode: true,
    checkoutAvailable: true,
    liveRefundPolicy: null,
    purchaseCarriesToLaterEditions: true,
    bundles: [],
    orders: [
      {
        id: "00000000-0000-4000-8000-00000000a101",
        reference: "ORD-SYNTH-1",
        title: "Synthetic premium template",
        amountKobo: 250000,
        currency: "NGN",
        status: "verified_success",
        createdAt: at(12),
        lastCheckedAt: at(12),
        licenceVersion: "synthetic-licence-v1",
        licenceText: "Synthetic licence text.",
        taxTreatment: "Synthetic tax treatment.",
        vat: null,
        contentVersionId: "00000000-0000-4000-8000-00000000a201",
        editions: [
          { contentVersionId: "00000000-0000-4000-8000-00000000a201", title: "Synthetic premium template" },
        ],
        carriesToLaterEditions: true,
        refundStatus: null,
        receiptReference: "RCT-SYNTH-1",
        refunds: [],
        refundableKobo: 250000,
        refundedKobo: 0,
        refundPolicy: "Synthetic refund policy.",
        disputeStatus: null,
      },
    ],
    products: [],
  }),
  [`GET /workspace/messages`]: api.ListWorkspaceMessagesResponse.parse([
    {
      id: "00000000-0000-4000-8000-00000000d101",
      kind: "purchase_receipt",
      orderId: "00000000-0000-4000-8000-00000000a101",
      orderReference: "ORD-SYNTH-1",
      refundReference: null,
      noticesDay: null,
      forYou: true,
      status: "held",
      reason: "SENDER_NOT_CONFIGURED",
      attempts: 0,
      createdAt: at(12),
      lastAttemptAt: null,
      nextAttemptAt: at(13),
      acceptedAt: null,
      delivery: null,
      deliveryAt: null,
    },
  ]),
  [`GET /workspace/data-exports`]: api.ListWorkspaceDataExportsResponse.parse({
    items: [],
    nextCursor: null,
  }),
  [`GET /workspace/privacy-cases`]: api.ListPrivacyCasesResponse.parse([privacyCase]),
  [`GET /workspace/account`]: api.GetCustomerAccountResponse.parse({
    workspaceId: WORKSPACE,
    privacyRequests: [{ reference: "PRV-SYNTH-1", request: "export", status: "verified", createdAt: at(14) }],
  }),
  "GET /public/coverage": publicAnswers["GET /public/coverage"],
  // The rules the requirements check uses, one of each kind, so that all their questions are drawn.
  "GET /checker/questions": publicAnswers["GET /checker/questions"],
  "GET /admin/manual-library": api.ListManualLibraryResponse.parse({
    items: [
      {
        itemId: "00000000-0000-4000-8000-00000000a601",
        title: "Synthetic regulatory draft",
        kind: "regulatory_article",
        version: 1,
        state: "draft",
        industry: null,
        held: false,
      },
    ],
    hasMore: false,
  }),
  // The source register (docs/architecture/source-register.md, slice 1): one entry filed from the
  // repository with an earlier version, one retired, and sources kept in the repository not filed yet.
  "GET /admin/source-register": api.ListSourceRegisterResponse.parse({
    entries: [
      {
        sourceId: "S04",
        url: "https://example.invalid/synthetic-act",
        origin: "repository",
        version: 2,
        title: "Synthetic Data Protection Act",
        authority: "Synthetic Data Commission",
        jurisdiction: "Nigeria",
        instrument: "act",
        versionInForce: "As enacted",
        effectiveFrom: "2023-06-12",
        status: "active",
        reason: "Synthetic: the edition in force was named from the Act's own copy.",
        createdBy: "synthetic-content-editor",
        createdAt: at(20),
        earlier: [
          {
            version: 1,
            title: "Synthetic Data Protection Act",
            authority: "Synthetic Data Commission",
            jurisdiction: "Nigeria",
            instrument: "act",
            versionInForce: null,
            effectiveFrom: "2023-06-12",
            status: "active",
            reason: "Filed from the official sources kept in the repository.",
            createdBy: "synthetic-content-editor",
            createdAt: at(19),
          },
        ],
        restingVersions: 2,
        watch: { checkedAt: at(21), failureCode: null, nextCheckAt: at(22), stoppedAt: null },
      },
      {
        sourceId: "S06",
        url: "https://example.invalid/synthetic-page",
        origin: "repository",
        version: 2,
        title: "Synthetic workshop page",
        authority: null,
        jurisdiction: "Nigeria",
        instrument: "official_page",
        versionInForce: null,
        effectiveFrom: null,
        status: "retired",
        reason: "Synthetic: the page described a past event and states no rule.",
        createdBy: "synthetic-content-editor",
        createdAt: at(20),
        earlier: [],
        restingVersions: 0,
        watch: null,
      },
      {
        sourceId: "REG-001",
        url: "https://nafdac.gov.ng/synthetic-guideline",
        origin: "staff",
        version: 1,
        title: "Synthetic guideline staff added",
        authority: null,
        jurisdiction: "Lagos",
        instrument: "official_page",
        versionInForce: null,
        effectiveFrom: null,
        status: "active",
        reason: "Synthetic: added from the agency's own page.",
        createdBy: "synthetic-content-editor",
        createdAt: at(20),
        earlier: [],
        restingVersions: 0,
        watch: { checkedAt: null, failureCode: null, nextCheckAt: at(21), stoppedAt: null },
      },
    ],
    unfiled: 26,
    jurisdictions: ["Nigeria", "Lagos", "FCT"],
    hosts: ["ndpc.gov.ng", "nafdac.gov.ng"],
  }),
  // Review work with its owner (docs/architecture/source-register.md, slice 3): an open row with what was
  // checked on it, and one closed by a later release; the owner's queue holds a rule the owner signed.
  "GET /admin/source-review": api.ListSourceReviewResponse.parse({
    open: [
      {
        id: "00000000-0000-4000-8000-00000000c001",
        targetKind: "content",
        targetKey: "TPL-16",
        targetVersion: 2,
        reason: "Synthetic: the official source bytes changed; claims require fresh review.",
        sourceId: "S04",
        openedBy: "system",
        opener: "daily_check",
        accountable: "content",
        createdAt: at(10),
        notes: [
          {
            note: "Synthetic: read the changed section against the template's clause.",
            recordedBy: "synthetic-content-editor",
            createdAt: at(11),
          },
        ],
        // A premium template: no preparer runs from review work for it.
        preparable: false,
        preparation: null,
      },
      // Slice 4: rows a preparer serves, with nothing asked yet, a guide that was not ready, and a
      // template prepared and waiting for its reviews.
      {
        id: "00000000-0000-4000-8000-00000000c004",
        targetKind: "content",
        targetKey: "TPL-10",
        targetVersion: 1,
        reason: "Synthetic: its review date passed.",
        sourceId: null,
        openedBy: "system",
        opener: "review_due",
        accountable: "content",
        createdAt: at(10),
        notes: [],
        preparable: true,
        preparation: null,
      },
      {
        id: "00000000-0000-4000-8000-00000000c005",
        targetKind: "content",
        targetKey: "GUD-03",
        targetVersion: 1,
        reason: "Synthetic: the official source bytes changed; claims require fresh review.",
        sourceId: "S07",
        openedBy: "system",
        opener: "daily_check",
        accountable: "content",
        createdAt: at(10),
        notes: [],
        preparable: true,
        preparation: {
          status: "not_ready",
          requestedBy: "synthetic-content-editor",
          requestedAt: at(11),
          completedAt: at(12),
          candidateVersion: 2,
          reasons: ["missing_evidence:GUD-03-C2", "source_stale:S07"],
        },
      },
      {
        id: "00000000-0000-4000-8000-00000000c006",
        targetKind: "content",
        targetKey: "TPL-11",
        targetVersion: 1,
        reason: "Synthetic: a staff hold for the check.",
        sourceId: null,
        openedBy: "synthetic-content-editor",
        opener: "staff",
        accountable: "content",
        createdAt: at(10),
        notes: [],
        preparable: true,
        preparation: {
          status: "prepared",
          requestedBy: "synthetic-content-editor",
          requestedAt: at(11),
          completedAt: at(12),
          candidateVersion: 2,
          reasons: [],
        },
      },
    ],
    closed: [
      {
        id: "00000000-0000-4000-8000-00000000c002",
        targetKind: "rule",
        targetKey: "SYNTHETIC-RULE",
        targetVersion: 1,
        reason: "Synthetic: its review date passed.",
        outcome: "superseded",
        completedAt: at(12),
      },
    ],
  }),
  "GET /admin/owner-rules/review-work": api.ListOwnerReviewWorkResponse.parse({
    open: [
      {
        id: "00000000-0000-4000-8000-00000000c003",
        targetKind: "rule",
        targetKey: "SYNTHETIC-RULE",
        targetVersion: 2,
        reason: "The official source was retired from the source register.",
        sourceId: "REG-001",
        openedBy: "synthetic-content-editor",
        opener: "source_retired",
        accountable: "owner",
        createdAt: at(13),
        notes: [],
        preparable: false,
        preparation: null,
      },
    ],
    closed: [],
  }),
  "GET /admin/manual-library/retained": api.ListRetainedDraftsResponse.parse({
    items: [
      {
        retainedId: "TPL-01",
        kind: "template",
        title: "Synthetic invoice template",
        industry: null,
        itemId: null,
        state: "not_in_library",
        version: null,
        liveVersion: null,
        shown: false,
        sourceCheck: null,
        formText: "proposed",
        details: "proposed",
        record: null,
      },
      {
        retainedId: "GUD-01",
        kind: "regulatory_article",
        title: "Synthetic regulatory draft",
        industry: null,
        itemId: "00000000-0000-4000-8000-00000000a601",
        state: "draft",
        version: 1,
        liveVersion: null,
        shown: false,
        sourceCheck: { checkedAt: at(18), holds: 1, validThrough: null },
        formText: null,
        details: null,
        // Filed without the record its draft gives (docs/architecture/guidance-record.md).
        record: "proposed",
      },
    ],
    notInLibrary: 1,
    published: 0,
    shown: 0,
  }),
  [`GET /admin/operations`]: (query: URLSearchParams) =>
    api.GetStaffOperationsResponse.parse({
      area: query.get("area"),
      notice: "Synthetic test fixture.",
      records:
        query.get("area") === "support"
          ? [
              {
                reference: "SUP-SYNTH-1",
                category: "account_access",
                status: "open",
                createdAt: at(17),
                message: "Synthetic support request.",
              },
            ]
          : [],
      ...(query.get("area") === "content"
        ? {
            preparedCandidates: [
              {
                artifactId: "00000000-0000-4000-8000-00000000a301",
                artifactHash: "a".repeat(64),
                versionId: "00000000-0000-4000-8000-00000000a302",
                templateId: "TPL-12",
                version: 1,
                preparedAt: at(18),
                reviewBy: at(30),
                state: "awaiting_reviews",
                savedStatus: null,
              },
            ],
          }
        : {}),
    }),
  [`GET /admin/source-controls`]: (query: URLSearchParams) =>
    api.GetSourceControlsResponse.parse({
      area: query.get("area"),
      page: 1,
      hasMore: false,
      notice: "Synthetic test fixture.",
      versions: [
        {
          kind: "content",
          id: "00000000-0000-4000-8000-00000000a401",
          key: "TPL-07",
          version: 1,
          status: "held",
          reviewBy: at(28),
          safetyHeld: true,
        },
      ],
      sources: [
        {
          sourceId: "synthetic-source",
          url: "https://example.test/synthetic-source",
          risk: "high",
          checkedAt: at(18),
          failureCode: null,
          nextCheckAt: at(19),
          stoppedAt: null,
        },
      ],
      review: [],
      services: [
        { key: "publication", enabled: false, reason: "Synthetic test fixture.", updatedAt: at(10) },
      ],
      sourceChoices: [{ id: "synthetic-source-2", title: "Synthetic official source" }],
    }),
  [`GET /admin/support-escalations`]: api.ListContentEscalationsResponse.parse({
    escalations: [],
    page: 1,
    pageSize: 20,
    hasMore: false,
    notice: "Synthetic test fixture.",
  }),
  [`GET /workspace/correction-notices`]: api.GetCorrectionNoticesResponse.parse({
    page: 1,
    hasMore: false,
    notices: [
      {
        id: "00000000-0000-4000-8000-00000000a501",
        entityKind: "tasks",
        entityId: tasks[2]!.id,
        message: "Synthetic correction notice: a source this task relied on changed.",
        createdAt: at(17),
      },
    ],
  }),
  // A template the workspace bought was replaced, and another it used was withdrawn, so the home lists
  // both notices (docs/architecture/editions.md, slice 3).
  [`GET /workspace/edition-notices`]: api.ListEditionNoticesResponse.parse({
    items: [
      {
        id: "00000000-0000-4000-8000-00000000a601",
        route: "library",
        title: "Synthetic service agreement",
        version: 1,
        kind: "replaced",
        replacementVersion: 2,
        reason: null,
        held: true,
        carries: true,
        documents: 0,
        createdAt: at(18),
      },
      {
        id: "00000000-0000-4000-8000-00000000a602",
        route: "library",
        title: "Synthetic stock register",
        version: 2,
        kind: "withdrawn",
        replacementVersion: null,
        reason: "A synthetic reason the customers who used this version read.",
        held: false,
        carries: null,
        documents: 2,
        createdAt: at(19),
      },
    ],
  }),
  // A rule version the workspace saved results under and made a task from was replaced, so the home
  // lists its notice (docs/architecture/rule-changes.md, slice 2).
  [`GET /workspace/rule-notices`]: api.ListRuleNoticesResponse.parse({
    items: [
      {
        id: "00000000-0000-4000-8000-00000000a603",
        ruleId: "synthetic-owner-rule",
        title: "Synthetic checker rule",
        version: 1,
        kind: "replaced",
        replacementVersion: 2,
        reason: "Synthetic change: the second version restates the synthetic provision.",
        results: 2,
        tasks: 1,
        createdAt: at(19),
      },
    ],
  }),
  [`GET /v1/exports`]: api.ListWorkspaceExportsResponse.parse([
    {
      id: "00000000-0000-4000-8000-00000000a601",
      documentId: DOCUMENT,
      documentTitle: "Synthetic invoice",
      revisionId: document(3).revisionId,
      revision: 3,
      format: "pdf",
      finished: false,
      readyAt: at(18),
      expiresAt: at(25),
      downloadUrl: "/api/v1/exports/00000000-0000-4000-8000-00000000a601/file",
      template: null,
      questions: null,
    },
  ]),
  [`GET /v1/documents/${DOCUMENT}/exports`]: api.ListDocumentExportsResponse.parse([
    {
      id: "00000000-0000-4000-8000-00000000a601",
      documentId: DOCUMENT,
      revisionId: document(3).revisionId,
      revision: 3,
      format: "pdf",
      renderVersion: "synthetic-render",
      sourceHash: "f".repeat(64),
      finished: false,
      status: "ready",
      attempts: 1,
      errorCode: null,
      checksum: "1".repeat(64),
      size: 12345,
      downloadUrl: "/api/v1/exports/00000000-0000-4000-8000-00000000a601/file",
      expiresAt: at(25),
      createdAt: at(18),
      updatedAt: at(18),
    },
  ]),
  [`GET /workspace/saved-templates`]: api.ListSavedTemplatesResponse.parse({
    notice: "Synthetic test fixture.",
    recommendations: [],
    items: [],
  }),
  [`GET /public/recommendations`]: api.ListOperationalRecommendationsResponse.parse({
    items: [],
    total: 0,
    page: 1,
    heldTemplates: 0,
  }),
  [`GET /workspace/disputes`]: api.GetWorkspaceDisputesResponse.parse({
    concerns: [],
    notice: "Synthetic test fixture.",
  }),
  [`GET /admin/support-cases`]: api.ListStaffSupportCasesResponse.parse({
    cases: [
      {
        id: "00000000-0000-4000-8000-00000000a701",
        sourceKind: "workspace",
        reference: "SUP-SYNTH-1",
        category: "account_access",
        status: "open",
        version: 1,
        updatedAt: at(17),
        assignedTo: null,
      },
    ],
    page: 1,
    pageSize: 20,
    hasMore: false,
    notice: "Synthetic test fixture.",
  }),
  [`GET /admin/support-cases/assignees`]: api.ListSupportAssigneesResponse.parse({
    assignees: [{ identityId: "user_synthetic_support" }],
  }),
  [`GET /admin/refunds`]: api.GetFinanceRefundsResponse.parse({
    refunds: [
      {
        id: "00000000-0000-4000-8000-00000000a801",
        orderId: "00000000-0000-4000-8000-00000000a101",
        amountKobo: 250000,
        status: "requested",
        reference: "RFD-SYNTH-1",
        reason: "Synthetic refund request.",
        decisionReason: null,
        policyVersion: "synthetic-refund-policy-v1",
        version: 1,
        attempts: 0,
        createdAt: at(17),
        checkedAt: null,
        completedAt: null,
        failure: null,
      },
    ],
    disputes: [],
    policy: "Synthetic refund policy.",
    liveRefundPolicy: null,
  }),
  [`GET /admin/payment-concerns`]: api.GetFinancePaymentConcernsResponse.parse({
    concerns: [],
    notice: "Synthetic test fixture.",
  }),
  // docs/architecture/reconciliation.md, slice 2: two differences the daily payment checks found, one
  // for a paid order and one for an abandoned one, and one settled.
  [`GET /admin/payment-checks`]: api.GetFinancePaymentChecksResponse.parse({
    differences: [paymentDifference, abandonedPaymentDifference],
    settled: [
      {
        ...paymentDifference,
        id: "00000000-0000-4000-8000-00000000c103",
        reference: "valo-test-synthetic-settled",
        finding: "AMOUNT_DIFFERENCE",
        status: "resolved",
        outcome: "explained",
        resolvedAt: at(20),
        resolvedByYou: true,
        reason: "Synthetic: Paystack's own record shows the order's amount.",
      },
    ],
  }),
  // docs/architecture/reconciliation.md, slice 3a: one Paystack event waiting for finance, and one settled.
  [`GET /admin/payment-events`]: api.GetFinancePaymentEventsResponse.parse({
    waiting: [unmatchedPaymentEvent],
    settled: [
      {
        ...unmatchedPaymentEvent,
        id: "00000000-0000-4000-8000-00000000e102",
        eventType: "refund.processed",
        reference: "valo-test-synthetic-refund",
        finding: "RECORD_DIFFERENCE",
        resolvedAt: at(21),
        resolvedByYou: false,
        reason: "Synthetic: the refund was made at Paystack's dashboard.",
      },
    ],
  }),
  [`GET /admin/owner-guidance`]: api.ListOwnerGuidanceResponse.parse({
    items: [
      {
        itemId: "00000000-0000-4000-8000-00000000a902",
        version: 1,
        digest: "a".repeat(64),
        title: "Synthetic regulatory article",
        body: "An article prepared for the development owner's source check.",
        state: "draft",
        checkId: null,
        checkedAt: null,
        holds: ["The official sources still need checking."],
        sources: [],
        live: null,
        previousRelease: null,
        libraryHold: null,
        appliesTo: "Synthetic businesses that keep a synthetic register.",
        actionEvidence: "Keep the synthetic register and the receipts that show it.",
        relatedTemplates: [{ number: "TPL-16", title: "Employment contract" }],
      },
    ],
    hasMore: false,
  }),
  // docs/architecture/reviewed-route.md, slice 2b: no guide awaits its reviews unless a test lists one.
  "GET /admin/reviewed-guides": api.ListReviewedGuidesResponse.parse({ items: [] }),
  [`GET /admin/owner-rules`]: api.ListOwnerRulesResponse.parse({
    items: [
      {
        ruleId: "synthetic-owner-rule",
        title: "Synthetic checker rule",
        reason: "A synthetic reason this may matter.",
        nextStep: "A synthetic next step.",
        appliesWhen: "When legal form is company.",
        officialRoute: { authority: "Synthetic authority", url: "https://example.test/authority" },
        figures: [{ kind: "fee", words: "Synthetic fee words.", source: "Synthetic Act, section 1" }],
        jurisdiction: "Nigeria as a whole (a federal rule).",
        validFrom: "2026-01-01",
        validTo: null,
        risk: "privacy",
        scope: "A synthetic scope.",
        limitations: "A synthetic limit.",
        assumptions: [],
        disclosure:
          "Released on the Valo development owner's sign-off after a check of its official sources; not reviewed by a Nigerian legal, tax or sector specialist",
        version: 1,
        manifestHash: "a".repeat(64),
        live: null,
        holds: ["Synthetic passage has no copy of its official source checked within the last day."],
        checks: [],
        sources: [],
        scenarios: [],
        profilesRun: 0,
        changedProfiles: 0,
        referrals: [],
      },
    ],
  }),
  [`GET /admin/staff-roles`]: api.GetStaffRoleAdministrationResponse.parse({
    assignments: [
      {
        id: "00000000-0000-4000-8000-00000000a901",
        identityId: "user_synthetic_accessibility",
        role: "system",
        active: true,
        grantMode: "permanent",
        expiresAt: null,
        version: 1,
        grantedBy: "synthetic-fixture",
        grantedAt: at(1),
        reason: "Synthetic test fixture.",
      },
    ],
    changes: [],
    notice: "Synthetic test fixture.",
  }),
  [`GET /admin/privacy-cases`]: api.ListStaffPrivacyCasesResponse.parse({
    items: [privacyCase],
    page: 1,
    total: 1,
    pageSize: 20,
  }),
  // The holds of their own on workspaces (docs/architecture/privacy-requests.md, slice 4): one standing.
  "GET /admin/privacy-holds": api.ListPrivacyHoldsResponse.parse({ ready: true, items: [privacyHold] }),
  // The reviewer's record (decision 0016, docs/architecture/reviewer-record.md, slice 1): each corpus
  // with a case confirmed after an earlier decision, and one without a decision.
  "GET /admin/acceptance-cases": (query: URLSearchParams) => acceptanceCases(query.get("corpus") ?? ""),
  "GET /admin/acceptance-runs": (query: URLSearchParams) => acceptanceRun(query.get("corpus") ?? ""),
  "GET /admin/audit-history": auditHistoryPage,
  // The alerts the worker raised and cleared (docs/architecture/alerts.md, part 1).
  "GET /admin/operations/alerts": operationalAlerts,
  // The owner's price screen (docs/architecture/commercial-settings.md, slice 1): one published premium
  // template with its open price.
  "GET /admin/owner-prices": api.ListOwnerPricesResponse.parse({
    items: [
      {
        edition: "00000000-0000-4000-8000-00000000b001",
        itemId: "00000000-0000-4000-8000-00000000b002",
        version: 1,
        title: "Synthetic priced agreement",
        publishedAt: at(20),
        prices: [
          {
            priceId: "00000000-0000-4000-8000-00000000b003",
            amountKobo: 250000,
            licenceVersion: "synthetic-premium-1",
            taxTreatment: "Synthetic tax treatment",
            vatBasisPoints: 0,
            effectiveFrom: at(21),
            effectiveTo: null,
            carriesToLaterEditions: false,
            carriedFrom: null,
          },
        ],
      },
    ],
  }),
  // The owner's bundles (docs/architecture/commercial-settings.md, slice 4b): one bundle's version in
  // effect, holding two of the three released premium templates, one of which is not on sale now.
  "GET /admin/owner-bundles": api.ListOwnerBundlesResponse.parse({
    versions: [
      {
        bundleId: "00000000-0000-4000-8000-00000000e001",
        bundle: "synthetic-starter",
        title: "Synthetic starter bundle",
        items: ["00000000-0000-4000-8000-00000000b002", "00000000-0000-4000-8000-00000000e002"],
        amountKobo: 400000,
        licenceVersion: "synthetic-bundle-1",
        taxTreatment: "Synthetic tax treatment",
        vatBasisPoints: 0,
        effectiveFrom: at(21),
        effectiveTo: null,
      },
    ],
    templates: [
      { item: "00000000-0000-4000-8000-00000000b002", title: "Synthetic priced agreement", onSale: true },
      { item: "00000000-0000-4000-8000-00000000e002", title: "Synthetic second agreement", onSale: false },
      { item: "00000000-0000-4000-8000-00000000e003", title: "Synthetic third agreement", onSale: true },
    ],
  }),
  "GET /admin/owner-settings": api.ListOwnerSettingsResponse.parse({
    items: [
      {
        key: "drafting_workspace_daily",
        kind: "count",
        title: "The drafting assistant's daily allowance for each workspace",
        unit: "drafts a day",
        yes: null,
        no: null,
        defaultValue: 30,
        max: 300,
        values: [
          {
            settingId: "00000000-0000-4000-8000-00000000c001",
            value: 12,
            effectiveFrom: at(21),
            effectiveTo: null,
          },
        ],
      },
      {
        key: "drafting_daily_in_all",
        kind: "count",
        title: "The drafting assistant's daily allowance in all",
        unit: "drafts a day",
        yes: null,
        no: null,
        defaultValue: 120,
        max: 1200,
        values: [],
      },
      {
        key: "purchase_carries_to_later_editions",
        kind: "yes-no",
        title: "Whether a purchase carries to its template's later editions",
        unit: null,
        yes: "A purchase carries to its template's later editions, at no further charge",
        no: "A purchase covers only the edition bought, while it stays released",
        defaultValue: true,
        max: null,
        values: [],
      },
    ],
  }),
  // docs/architecture/live-payments.md, slice 2c: Valo's refund policy, one version recorded.
  "GET /admin/owner-refund-policy": api.ListOwnerRefundPolicyResponse.parse({
    versions: [
      {
        policyId: "00000000-0000-4000-8000-00000000c101",
        version: "synthetic-refunds-1",
        words: "Synthetic refund policy words, version one.",
        wordsSha256: "a".repeat(64),
        approvalReference:
          "synthetic-owner-refund-approval (approved by the development owner, user_synthetic_owner)",
        from: at(21),
        to: null,
      },
    ],
  }),
};

const answer: Api = async (route, method, path, query) => {
  const found = answers[`${method} ${path}`];
  if (found === undefined) throw Error("no test answer");
  const body = typeof found === "function" ? (found as (query: URLSearchParams) => unknown)(query) : found;
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
};

/** A phone-sized page whose API calls `api` answers, by default from the fixtures. */
const phone = (path: string, api: Api = answer) => app.phone(path, api);
/** The same on a desktop-sized page. */
const desktop = (path: string, api: Api = answer) => app.desktop(path, api);

/** Drive the real sales planner from the browser, with a fresh in-memory store per test. */
function salesFixture(fallback: Api = answer) {
  let book = api.GetSalesBookResponse.parse({
    revision: 0,
    contacts: [],
    items: [],
    sales: [],
    payments: [],
  });
  const requests: string[] = [];
  let draft: ReturnType<typeof documentInput.parse> | undefined;
  const respond: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/documents") {
      draft = documentInput.parse(route.request().postDataJSON());
      await route.fulfill({
        status: 201,
        json: api.CreateDocumentResponse.parse({ ...document(1), ...draft }),
      });
      return;
    }
    if (path !== "/workspace/sales") return fallback(route, method, path, query);
    if (method === "POST") {
      const command = api.ChangeSalesBookBody.parse(route.request().postDataJSON());
      requests.push(command.operation);
      for (const write of planSalesChange(book, command, "2099-01-01")) {
        const bucket =
          write.kind === "stationery"
            ? null
            : (
                {
                  contact: "contacts",
                  item: "items",
                  sale: "sales",
                  payment: "payments",
                  expense: "expenses",
                } as const
              )[write.kind];
        const updated = bucket
          ? { [bucket]: [...(book[bucket] ?? []).filter((x) => x.id !== write.id), write.details] }
          : { stationery: write.details };
        book = api.GetSalesBookResponse.parse({ ...book, ...updated, revision: book.revision + 1 });
      }
    }
    await route.fulfill({ json: book });
  };
  return {
    respond,
    requests,
    get book() {
      return book;
    },
    get draft() {
      return draft;
    },
  };
}

test("sales and contact searches on a phone include records beyond the current page and reset the page", async () => {
  const contacts = Array.from({ length: 16 }, (_, n) => ({
    id: crypto.randomUUID(),
    name: "Example " + String(n).padStart(2, "0"),
    contactType: "customer",
    contact: "",
    address: "",
    archived: false,
  }));
  const records = api.GetSalesBookResponse.parse({
    revision: 32,
    contacts,
    items: [],
    payments: [],
    sales: contacts.map((contact, i) => ({
      id: crypto.randomUUID(),
      kind: "invoice",
      status: "sent",
      reference: "ORDER-" + String(i).padStart(2, "0"),
      issueDate: "2025-11-01",
      dueDate: "",
      contactId: contact.id,
      customer: contact.name,
      lines: [{ quantity: "1", description: "Synthetic service", unitPriceKobo: "50000" }],
      totalKobo: "50000",
    })),
  });
  const { page, close, errors, unknown } = await phone(
    "/workspace/sales",
    async (route, method, path, query) => {
      if (method === "GET" && path === "/workspace/sales") await route.fulfill({ json: records });
      else await answer(route, method, path, query);
    },
  );
  try {
    await ready(page);
    const row = page.getByTestId("sales-record");
    const pages = page.getByRole("navigation", { name: "Result pages" });
    await expect(row).toHaveCount(12);
    await pages.getByText("Next").click();
    await expect(row).toHaveCount(4);
    await page.getByLabel("Search sales").fill("ORDER-15");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Example 15");
    await expect(pages).toHaveCount(0);
    await page.getByRole("button", { name: "Contacts", exact: true }).click();
    await expect(pages).toBeVisible();
    await expect(page.getByText("Example 15", { exact: true })).toHaveCount(0);
    await page.getByLabel("Search contacts").fill("Example 15");
    await expect(page.getByText("Example 15", { exact: true })).toBeVisible();
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

test("everyday sales on a phone link a saved customer and item to a quotation, invoice, part-payment, statement and editable receipt", async () => {
  const f = salesFixture();
  const { page, unknown, errors, close } = await phone("/workspace/sales", f.respond);
  try {
    await ready(page);
    await expect(
      page.getByText(/Valo doesn’t take or verify these payments\. Use made-up details\./),
    ).toBeVisible();
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click({ timeout: 5000 });
    const form = page.getByTestId("sales-form");
    const save = async () => {
      await page.getByTestId("sales-save").click();
      await expect(form).toHaveCount(0);
    };
    await click("Items");
    await click("New item");
    await form.getByLabel("Item name").fill("Cotton bag");
    await form.getByLabel("Unit price").fill("2,500.50");
    await save();
    await click("New quotation");
    await form.getByLabel("Name", { exact: true }).fill("Synthetic bakery");
    await page.getByTestId("sales-save").click();
    const chosen = form.locator("select[name=customer]");
    await expect(chosen).toBeVisible();
    await expect(chosen).toHaveValue(f.book.contacts[0]!.id);
    await form.getByLabel("Saved item 1").selectOption({ index: 1 });
    await expect(form.getByLabel("Description")).toHaveValue("Cotton bag");
    await form.getByLabel("Quantity").fill("2");
    await expect(form).toContainText("₦5,001");
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await save();
    const record = page.getByTestId("sales-record");
    async function action(kind: "Quotation" | "Invoice", operation: string) {
      const row = record.filter({ has: page.locator("summary").filter({ hasText: kind + " · " }) });
      await expect(row).toHaveJSProperty("open", true);
      await expect(row.locator(":scope > summary")).toBeFocused();
      await row.getByRole("button", { name: operation, exact: true }).click({ timeout: 5000 });
    }
    await action("Quotation", "Mark as sent");
    await save();
    await action("Quotation", "Mark accepted");
    await save();
    await action("Quotation", "Create invoice");
    await save();
    await action("Invoice", "Mark as sent");
    await save();
    await action("Invoice", "Record payment");
    await form.getByLabel("Amount received").fill("5002");
    await form.getByLabel("Payment reference").fill("Example deposit");
    await page.getByTestId("sales-save").click();
    await expect(form.getByRole("alert")).toContainText("up to the outstanding balance");
    await form.getByLabel("Amount received").fill("2000");
    await save();
    await expect(page.getByTestId("sales-totals")).toContainText("₦3,001");
    await expect(record.locator(":scope > summary").filter({ hasText: "Part paid" })).toContainText(
      "₦3,001.00 due",
    );
    await action("Invoice", "Customer statement");
    const statement = page.getByTestId("customer-statement");
    await expect(statement).toContainText("Synthetic bakery");
    await expect(statement).toContainText("Receipt RCT-");
    await expect(statement).toContainText("₦3,001");
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await click("Sales");
    await page.getByLabel("Search sales").fill(f.book.payments[0]!.receipt);
    await expect(record).toHaveCount(1);
    await record.locator(":scope > summary").click();
    await record.getByText("Prepare payment reminder").click();
    await expect(record.getByLabel("Review before sharing")).toHaveValue(/₦3,001/);
    await record.getByRole("button", { name: "Create editable receipt" }).click();
    await expect(page).toHaveURL(new RegExp("/workspace/documents/" + DOCUMENT + "$"));
    assert.equal(f.draft?.content.fields.documentNumber, f.book.payments[0]!.receipt);
    const receipt = guidedDataFromBlocks(f.draft!.content.blocks);
    assert.equal(receipt?.templateId, "TPL-03");
    assert.equal(receipt?.values.receivedKobo, "200000");
    assert.equal(receipt?.values.paymentMethod, "");
    assert.equal(receipt?.values.acknowledgement, "");
    assert.match(receipt!.values.notes!, /when this payment was recorded ₦3,001.00/);
    assert.equal(f.book.payments[0]!.documentId, DOCUMENT);
    assert.deepEqual(f.requests, [
      "save_item",
      "save_contact",
      "new_quote",
      "mark_sent",
      "accept",
      "invoice_quote",
      "mark_sent",
      "payment",
      "link_document",
    ]);
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("the monthly view shows confirmed open dates alone and supports paging between months", async () => {
  const { page, unknown, errors, close } = await phone(
    "/workspace/tasks",
    async (route, method, path, query) => {
      if (method !== "GET" || path !== "/workspace/tasks/page") return answer(route, method, path, query);
      const month = new Date(Date.now() + 3600000).toISOString().slice(0, 7);
      const items = [task(1, "not_started"), task(2, "in_progress"), task(3, "completed_by_user")].map(
        (t) => ({ ...t, dueDate: month + "-10" }),
      );
      await route.fulfill({
        json: api.ListTasksPageResponse.parse({
          page: 1,
          pageSize: 20,
          total: 3,
          filteredTotal: 3,
          openCount: 2,
          hasNext: false,
          items,
          openDeadlines: { overdue: 0, review: 0, dueSoon: 1, confirmed: 1 },
        }),
      });
    },
  );
  try {
    await ready(page);
    await page.getByTestId("toggle-month").click();
    const view = page.getByTestId("deadline-month");
    await expect(view).toContainText("Synthetic task 1");
    await expect(view).not.toContainText(/Synthetic task [23]/);
    await view.getByRole("button", { name: /, 1 due/ }).click();
    await expect(view.getByRole("button", { name: /, 1 due/ })).toHaveAttribute("aria-pressed", "true");
    await view.getByRole("button", { name: "Next month" }).click();
    await expect(view).not.toContainText("Synthetic task 1");
    await view.getByRole("button", { name: "Previous month" }).click();
    await expect(view).toContainText("Synthetic task 1");
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("document tools copy saved details, prepare a small logo, keep branding across answers and require an explicit sign-off", async () => {
  const revisions: ReturnType<typeof documentUpdate.parse>[] = [];
  const f = salesFixture(async (route, method, path, query) => {
    if (method === "PATCH" && path === "/workspace/documents/" + DOCUMENT) {
      const next = documentUpdate.parse(route.request().postDataJSON());
      revisions.push(next);
      await route.fulfill({
        json: api.SaveDocumentResponse.parse({
          ...document(next.expectedRevision + 1),
          title: next.title,
          content: next.content,
        }),
      });
      return;
    }
    return unanswered(route, method, path, query);
  });
  f.book.contacts.push({
    id: "00000000-0000-4000-8000-000000000007",
    name: "Sample buyer",
    contactType: "customer",
    address: "Sample address",
    contact: "",
    archived: false,
  });
  f.book.items.push({
    id: "00000000-0000-4000-8000-000000000008",
    name: "Sample carton",
    unitPriceKobo: "7010",
    itemType: "product",
    archived: false,
  });
  const { page, unknown, errors, close } = await phone("/workspace/documents/" + DOCUMENT, f.respond);
  try {
    await ready(page);
    await page.setViewportSize({ width: 320, height: 820 });
    const tools = page.getByTestId("document-tools");
    await tools.click();
    const section = tools.locator("..");
    await section.getByRole("combobox", { name: "Layout" }).selectOption("band", { timeout: 5000 });
    await section.getByLabel("Business heading").fill("Synthetic Traders");
    await section.getByLabel("Typed sign-off").fill("Sample owner");
    const logo = await tools.screenshot({ type: "png" });
    await page
      .getByTestId("upload-logo")
      .setInputFiles({ name: "test-logo.png", mimeType: "image/png", buffer: logo });
    await expect(section.getByRole("img", { name: "Business logo" })).toBeVisible();
    await section.getByRole("button", { name: "Save for reuse" }).click();
    await expect(section).toContainText("Saved for reuse");
    assert.equal(f.book.stationery?.logoRgb.length, 20736);
    await section.getByRole("button", { name: "Use saved letterhead" }).click();
    await expect(section.getByLabel("Typed sign-off")).toHaveValue("");
    await section.getByRole("button", { name: "Include my saved sign-off here" }).click();
    await section.getByRole("button", { name: "Add automatic reference" }).click();
    await section.getByLabel("Fill recipient from a saved contact").selectOption({ index: 1 });
    await section.getByLabel("Add a saved product or service").selectOption({ index: 1 });
    await expect(page.getByTestId("input-g-recipientName")).toHaveValue("Sample buyer");
    await expect(page.getByTestId("table-items").locator('input[value="Sample carton"]')).toHaveCount(1);
    await expect(section.getByTestId("letterhead-preview")).toContainText("Synthetic Traders");
    assert.equal(await page.evaluate("document.documentElement.scrollWidth"), 320);
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await tools.click();
    await page.getByTestId("toggle-guided-step").click();
    await expect(page.getByTestId("nav-guided-sections")).toHaveCount(0);
    await page.getByRole("button", { name: "Next section", exact: true }).click();
    await expect(page.getByTestId("guided-fields")).toContainText("Section 2 of");
    await page.getByTestId("toggle-guided-step").click();
    await expect(page.getByTestId("nav-guided-sections")).toBeVisible();
    await expect
      .poll(() => revisions.at(-1)?.content.fields.recipientName, { timeout: 9000 })
      .toBe("Sample buyer");
    const saved = revisions.at(-1)!.content;
    assert.match(saved.fields.documentNumber, /^INV-/);
    assert.equal(saved.formatting.stationery?.signatory, "Sample owner");
    assert.equal(saved.formatting.stationery?.layout, "band");
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("the workspace home link has one accessible brand name and a visible, loaded logo on a phone", async () => {
  const { page, close } = await phone("/workspace");
  try {
    await ready(page);
    const home = page.locator("header").getByRole("link", { name: /^valo$/i });
    await expect(home).toBeVisible();
    await expect(home).toHaveAttribute("href", "/workspace");
    const mark = home.locator("svg use");
    await expect(mark).toHaveAttribute("href", "/logo.svg#valo-mark");
    await expect(mark).toBeVisible();
  } finally {
    await close();
  }
});

test("the document editor distinguishes waiting, failed and unavailable files from a downloadable version", async () => {
  const path = `/v1/documents/${DOCUMENT}/exports`;
  const readyFile = api.ListDocumentExportsResponse.parse(answers[`GET ${path}`])[0]!;
  const jobs = api.ListDocumentExportsResponse.parse([
    readyFile,
    { ...readyFile, id: "aca00000-0000-4000-8000-000000000001", status: "queued", downloadUrl: null },
    {
      ...readyFile,
      id: "aca00000-0000-4000-8000-000000000002",
      status: "failed",
      downloadUrl: null,
      errorCode: "RENDER_OR_STORAGE_UNAVAILABLE",
    },
    { ...readyFile, id: "aca00000-0000-4000-8000-000000000003", status: "ready", downloadUrl: null },
  ]);
  const { page, close, unknown, errors } = await phone(
    `/workspace/documents/${DOCUMENT}`,
    async (route, method, requestPath, query) =>
      method === "GET" && requestPath === path
        ? route.fulfill({ json: jobs })
        : answer(route, method, requestPath, query),
  );
  try {
    const rows = page.getByTestId("private-exports").getByRole("listitem");
    await expect(rows).toHaveCount(4);
    for (const [index, status] of [
      "ready",
      "waiting to be made",
      "not made",
      "download unavailable",
    ].entries()) {
      await expect(rows.nth(index).getByText(status, { exact: true })).toBeVisible();
      await expect(rows.nth(index).getByRole("link")).toHaveCount(index === 0 ? 1 : 0);
    }
    await expect(rows.nth(2).getByRole("button", { name: "Try again" })).toBeVisible();
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// PRV-001: the privacy notice is linked where data is collected (docs/architecture/processing-inventory.md,
// slice 3b), outside each choice's label so that following it ticks nothing.
test("the support form and the drafting assistant link the privacy notice beside the choice each asks for", async () => {
  for (const [path, id] of [
    ["/support", "link-support-privacy"],
    ["/workspace/ai", "link-ai-privacy"],
  ] as const) {
    const { page, unknown, errors, close } = await phone(path);
    try {
      await ready(page);
      const link = page.getByTestId(id);
      await link.waitFor({ state: "visible", timeout: 30_000 });
      assert.equal(await link.getAttribute("href"), "/privacy", path);
      assert.equal((await link.innerText()).trim(), "what Valo does with your data", path);
      assert.equal(await link.evaluate((node) => node.closest("label") === null), true, path);
      assert.deepEqual([...unknown, ...errors], [], path);
    } finally {
      await close();
    }
  }
});

// AI-001: a draft request that needs more asks for it in plain words, and "Answer these and ask again"
// opens the request with what was sent, at the first answer still needed (src/lib/draft-follow-up.ts).
test("a draft that needs more asks for it in questions, and answering opens the request again with what was sent, at the first of them", async () => {
  const { page, unknown, errors, close } = await phone(`/workspace/ai/${NEEDS_DRAFT}`);
  try {
    await ready(page);
    const asked = page.getByTestId("list-missing");
    await asked.waitFor({ state: "visible", timeout: 30_000 });
    const text = await asked.innerText();
    assert.match(text, /Who is it for\? Add your customer's name\./);
    assert.match(text, /What date should it show\?/);
    assert.doesNotMatch(text, /recipientName|issueDate/);
    assert.deepEqual(await phoneProblems(page, "the questions of a draft that needs more"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    const link = page.getByTestId("link-answer-follow-up");
    assert.equal(await link.getAttribute("href"), `/workspace/ai?from=${NEEDS_DRAFT}`);
    await link.click();
    const again = page.getByTestId("list-follow-up");
    await again.waitFor({ state: "visible", timeout: 30_000 });
    assert.match(await again.innerText(), /Who is it for\?[\s\S]*What date should it show\?/);
    await expect(page.getByTestId("radio-task-quotation")).toBeChecked();
    assert.equal(await page.getByTestId("input-ai-issuerName").inputValue(), "Synthetic Trading Ltd");
    assert.equal(await page.getByTestId("input-ai-documentNumber").inputValue(), "QUO-0007");
    assert.equal(
      await page.getByTestId("input-note-0").inputValue(),
      "Synthetic delivery to the Ikeja shop.",
    );
    assert.equal(await page.getByTestId("input-ai-desc-0").inputValue(), "Synthetic item");
    await expect(page.getByTestId("input-ai-recipientName")).toBeFocused({ timeout: 10_000 });
    // The notice is agreed to again before anything is asked.
    assert.equal(await page.getByTestId("checkbox-ai-consent").isChecked(), false);
    // The keyboard round starts at the page's heading, as each screen's does: started from the field
    // focused, it ends two stops later, at the date, whose parts Tab moves between.
    await page.getByRole("heading", { level: 1 }).click();
    assert.deepEqual(await phoneProblems(page, "the request opened again"), []);
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// PRO-002: "the user can decline marketing and still use the product". The profile's marketing choice
// links the privacy notice it is recorded against (docs/architecture/processing-inventory.md, slice 3).
test("the business profile's marketing choice is off unless chosen, says saying no changes nothing else, and links the privacy notice", async () => {
  const { page, unknown, errors, close } = await phone("/workspace/profile");
  try {
    await ready(page);
    const choice = page.getByTestId("checkbox-marketing");
    assert.equal(await choice.isChecked(), false);
    const said = (await page.locator("label", { has: choice }).innerText()).replace(/\s+/g, " ");
    assert.match(said, /Optional, off by default\. Saying no changes nothing else you can do\./);
    const link = page.getByTestId("link-profile-privacy");
    assert.equal(await link.getAttribute("href"), "/privacy");
    assert.equal((await link.innerText()).trim(), "What Valo does with your data");
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

test("account security fits a two-column profile and an authenticator square at desktop and phone widths", async () => {
  const { page, close } = await desktop("/workspace/account");
  try {
    await ready(page);
    // Model the provider's card, sidebar and section width in its own cascade layer. The classes
    // from Valo's real ClerkProvider and Valo's compiled CSS still take precedence.
    await page.addStyleTag({
      content: `@layer clerk {
        .cl-userProfile-root .cl-cardBox { display: grid; width: 55rem; grid-template-columns: 13.75rem minmax(0, 1fr); }
        .cl-userProfile-root .cl-scrollBox { grid-column: -2 / -1; overflow: auto; padding: 1.25rem; }
        .cl-userProfile-root .cl-scrollBox p { width: 16.5rem; }
        .cl-userProfile-root .cl-scrollBox::before {
          content: ""; display: block; width: 12rem; aspect-ratio: 1;
          background: repeating-conic-gradient(black 0 25%, white 0 50%) 0 0 / 12px 12px;
        }
        @media (max-width: 48rem) { .cl-userProfile-root .cl-cardBox { grid-template-columns: minmax(0, 1fr); } }
      }`,
    });
    const card = page.getByTestId("account-profile").locator(".cl-cardBox");
    for (const width of [1132, 768, 708, 360, 320]) {
      await page.setViewportSize({ width, height: 900 });
      const bounds = await card.boundingBox();
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width, `profile at ${width}px`);
      const fits = await card.locator(".cl-scrollBox").evaluate((el) => el.scrollWidth <= el.clientWidth);
      assert.ok(fits, `security controls and setup square fit at ${width}px`);
    }
  } finally {
    await close();
  }
});

/** Each signed-in screen, the title it gives the page, and for the staff screen the area shown. */
const SIGNED_IN: { path: string; title: string; area?: string }[] = [
  { path: "/workspace", title: "Your workspace" },
  { path: "/workspace/documents", title: "My documents" },
  { path: "/workspace/sales", title: "Sales and contacts" },
  { path: "/workspace/documents/new", title: "New document" },
  { path: `/workspace/documents/${DOCUMENT}`, title: "Document editor" },
  { path: "/workspace/checker", title: "Check your requirements" },
  { path: "/workspace/assessments", title: "Saved results" },
  { path: `/workspace/assessments/${ASSESSMENT}`, title: "Saved result" },
  { path: "/workspace/ai", title: "Drafting assistant" },
  { path: `/workspace/ai/${DRAFT}`, title: "Draft preview" },
  { path: "/workspace/tasks", title: "Tasks" },
  { path: "/workspace/reminders", title: "Reminders" },
  { path: "/workspace/notifications", title: "Reminders" },
  { path: "/workspace/profile", title: "Business profile" },
  { path: "/workspace/purchases", title: "Purchases and licences" },
  { path: "/workspace/messages", title: "Messages from Valo" },
  { path: "/workspace/account", title: "Sign-in and security" },
  { path: "/workspace/privacy", title: "Your data and privacy requests" },
  { path: "/workspace/support", title: "Support requests" },
  { path: "/staff", title: "Staff operations", area: "content" },
  { path: "/staff", title: "Staff operations", area: "support" },
  { path: "/staff", title: "Staff operations", area: "finance" },
  { path: "/staff", title: "Staff operations", area: "system" },
  { path: "/staff/privacy", title: "Privacy request operations" },
  { path: "/staff/acceptance", title: "Acceptance cases" },
];

test("on a phone, each signed-in screen names itself in the page title, fits 360 and 320 pixels, moves keyboard focus only to visible outlined elements and has no automated WCAG 2.2 AA failure", async () => {
  const problems: string[] = [];
  for (const screen of SIGNED_IN) {
    const path = screen.area ? `${screen.path} (${screen.area} area)` : screen.path;
    const { page, unknown, errors, close } = await phone(screen.path);
    try {
      const shown = await ready(page)
        .then(async () => {
          if (!screen.area) return;
          await page.getByTestId(`tab-staff-${screen.area}`).click();
          await page.locator(`[data-testid="tab-staff-${screen.area}"][aria-pressed="true"]`).waitFor();
          await settled(page);
        })
        .then(
          () => true,
          async (error: unknown) => {
            const text = (await page.evaluate("document.body.innerText")) as string;
            problems.push(
              `${path}: not ready (${String(error).split("\n")[0]}); shows: ${text.slice(0, 300).replace(/\s+/g, " ")}`,
            );
            problems.push(
              ...errors.map((e) => `${path}: page error ${e}`),
              ...unknown.map((c) => `${path}: no test answer for ${c}`),
            );
            return false;
          },
        );
      if (!shown) continue;
      const title = await page.title();
      if (title !== `${screen.title} — Valo`) problems.push(`${path}: titled "${title}"`);
      problems.push(...(await phoneProblems(page, path)));
      problems.push(...unknown.map((call) => `${path}: no test answer for ${call}`));
      problems.push(...errors.map((error) => `${path}: page error ${error}`));
    } finally {
      await close();
    }
  }
  assert.deepEqual(problems, []);
});

/** Answers from the fixtures, except these paths, which answer as given. */
const except =
  (overrides: Record<string, unknown>): Api =>
  async (route, method, path, query) => {
    const key = `${method} ${path}`;
    if (key in overrides)
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(overrides[key]),
      });
    else await answer(route, method, path, query);
  };

test("a signed-in list with nothing in it shows its empty state, with no automated WCAG 2.2 AA failure", async () => {
  const problems: string[] = [];
  const nothingSaved = {
    "GET /workspace": api.GetWorkspaceResponse.parse({
      id: WORKSPACE,
      profileRevision: 0,
      profile: null,
      documentCount: 0,
    }),
    "GET /workspace/documents": [],
    "GET /v1/exports": [],
    "GET /workspace/correction-notices": { page: 1, hasMore: false, notices: [] },
    "GET /workspace/edition-notices": { items: [] },
    "GET /workspace/rule-notices": { items: [] },
  };
  const empty: [string, Record<string, unknown>][] = [
    ["/workspace", nothingSaved],
    ["/workspace/documents", nothingSaved],
    [
      "/workspace/tasks",
      {
        "GET /workspace/tasks/page": api.ListTasksPageResponse.parse({
          items: [],
          total: 0,
          openCount: 0,
          filteredTotal: 0,
          page: 1,
          pageSize: 20,
          hasNext: false,
        }),
      },
    ],
    ["/workspace/assessments", { "GET /workspace/assessments": [] }],
    ["/workspace/messages", { "GET /workspace/messages": [], "GET /workspace/reminders": [] }],
  ];
  for (const [path, overrides] of empty) {
    const { page, unknown, errors, close } = await phone(path, except(overrides));
    try {
      await ready(page);
      if (!(await page.getByTestId("status-empty").first().isVisible()))
        problems.push(`${path}: no empty state`);
      problems.push(...(await wcagFailures(page)).failures.map((failure) => `${path} empty: ${failure}`));
      problems.push(...unknown.map((call) => `${path}: no test answer for ${call}`));
      problems.push(...errors.map((error) => `${path}: page error ${error}`));
    } finally {
      await close();
    }
  }
  assert.deepEqual(problems, []);
});

test("a signed-in screen whose data fails to load shows an alert with a retry button, with no automated WCAG 2.2 AA failure, and retrying recovers", async () => {
  const problems: string[] = [];
  for (const path of [
    "/workspace",
    "/workspace/documents",
    `/workspace/documents/${DOCUMENT}`,
    "/workspace/assessments",
    `/workspace/assessments/${ASSESSMENT}`,
    "/workspace/tasks",
    "/workspace/reminders",
    "/workspace/purchases",
    "/workspace/messages",
    "/workspace/privacy",
    "/staff",
    "/staff/privacy",
    "/staff/acceptance",
  ]) {
    let failing = true;
    const { page, unknown, errors, close } = await phone(path, async (route, method, apiPath, query) => {
      if (failing)
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: '{"error":"Synthetic failure"}',
        });
      else await answer(route, method, apiPath, query);
    });
    try {
      const alert = page.getByTestId("status-error").first();
      await alert
        .waitFor({ state: "visible", timeout: 30_000 })
        .catch(() => problems.push(`${path}: no error alert`));
      if ((await alert.getAttribute("role").catch(() => null)) !== "alert")
        problems.push(`${path}: the error is not announced as an alert`);
      // A failure at Valo is said in words, with no status code, and offers the way to report it.
      const said = await alert.innerText().catch(() => "");
      if (/\b500\b/.test(said)) problems.push(`${path}: the alert shows a status code: ${said}`);
      const report = alert.getByRole("link", { name: "report a problem" });
      if ((await report.getAttribute("href").catch(() => null)) !== "/support")
        problems.push(`${path}: the alert does not offer the way to report a failure at Valo`);
      problems.push(...(await wcagFailures(page)).failures.map((failure) => `${path} error: ${failure}`));
      failing = false;
      for (let press = 0; press < 5 && (await page.getByTestId("button-retry").count()) > 0; press++) {
        await page.getByTestId("button-retry").first().click();
        await delay(500);
      }
      await page
        .getByTestId("status-error")
        .first()
        .waitFor({ state: "detached", timeout: 30_000 })
        .catch(() => problems.push(`${path}: retrying did not clear the error`));
      problems.push(...unknown.map((call) => `${path}: no test answer for ${call}`));
      problems.push(...errors.map((error) => `${path}: page error ${error}`));
    } finally {
      await close();
    }
  }
  assert.deepEqual(problems, []);
});

/** The workspace's five sections in the header's order: each one's name, the word under its icon on
 * the phone's bar, the address it opens, its pages as the tabs name them, and each of its screens
 * with the tab that marks it (null where a screen shows no tabs). */
const SECTIONS: {
  label: string;
  bar: string;
  href: string;
  tabs: string[];
  screens: [path: string, tab: string | null][];
}[] = [
  { label: "Home", bar: "Home", href: "/workspace", tabs: [], screens: [["/workspace", null]] },
  {
    label: "My documents",
    bar: "My documents",
    href: "/workspace/documents",
    tabs: ["My documents", "Sales and contacts", "Drafting assistant"],
    screens: [
      ["/workspace/documents", "My documents"],
      ["/workspace/sales", "Sales and contacts"],
      // The page where a document starts is a page of the documents.
      ["/workspace/documents/new", "My documents"],
      ["/workspace/ai", "Drafting assistant"],
      [`/workspace/ai/${DRAFT}`, "Drafting assistant"],
      // The editor is one document's own screen and shows no tabs.
      [`/workspace/documents/${DOCUMENT}`, null],
    ],
  },
  {
    label: "Requirements",
    bar: "Requirements",
    href: "/workspace/checker",
    tabs: ["Check requirements", "Saved results"],
    screens: [
      ["/workspace/checker", "Check requirements"],
      ["/workspace/assessments", "Saved results"],
      [`/workspace/assessments/${ASSESSMENT}`, "Saved results"],
    ],
  },
  {
    label: "Tasks",
    bar: "Tasks",
    href: "/workspace/tasks",
    tabs: ["Tasks", "Reminders"],
    screens: [
      ["/workspace/tasks", "Tasks"],
      ["/workspace/reminders", "Reminders"],
      ["/workspace/notifications", "Reminders"],
    ],
  },
  {
    label: "Business profile",
    bar: "Profile",
    href: "/workspace/profile",
    tabs: [],
    screens: [["/workspace/profile", null]],
  },
];
/** The pages about the account itself. The account menu lists them, and they belong to no section. */
const ACCOUNT: [path: string, label: string][] = [
  ["/workspace/account", "Sign-in and security"],
  ["/workspace/privacy", "Privacy and data"],
  ["/workspace/purchases", "Purchases"],
  ["/workspace/messages", "Messages"],
  ["/workspace/support", "Support requests"],
];

test("on a desktop, every workspace screen's header lists the five sections and marks its own, and the screen shows its section's pages as tabs with its own page marked", async () => {
  /** Opens a screen and checks the section the header marks and the tabs the screen shows. */
  const check = async (path: string, section: string | null, tabs: string[], tab: string | null) => {
    const { page, unknown, errors, close } = await desktop(path);
    try {
      await ready(page);
      const sections = page.getByRole("navigation", { name: "Workspace" }).getByRole("link");
      await expect(sections, path).toHaveText(SECTIONS.map((s) => s.label));
      for (const [index, s] of SECTIONS.entries())
        await expect(sections.nth(index), path).toHaveAttribute("href", s.href);
      await expect(
        page.locator('header nav[aria-label="Workspace"] [aria-current="page"]'),
        `${path}: the section the header marks`,
      ).toHaveText(section ? [section] : []);
      // Inside the workspace the header has the workspace's sections, not the site's pages.
      await expect(page.getByRole("navigation", { name: "Primary" }), path).toHaveCount(0);
      await expect(page.getByTestId("link-workspace-help"), path).toHaveAttribute("href", "/help");
      const shown = page.getByTestId("nav-section-pages");
      await expect(shown.getByRole("link"), `${path}: the tabs`).toHaveText(tab === null ? [] : tabs);
      if (tab !== null)
        await expect(shown.locator('[aria-current="page"]'), `${path}: the tab marked`).toHaveText([tab]);
      // At 1024 pixels, the narrowest screen with the wide header, its links still share one line.
      await page.setViewportSize({ width: 1024, height: 768 });
      const narrow = await page.evaluate<{
        width: number;
        lines: number;
        wrapped: number;
        outsideHeader: number;
      }>(`(() => {
        const nav = document.querySelector('header nav[aria-label="Workspace"]');
        const header = nav.closest('header').getBoundingClientRect();
        const links = [...nav.querySelectorAll('a')];
        const boxes = links.map((link) => link.getBoundingClientRect());
        return {
          width: document.documentElement.scrollWidth,
          lines: new Set(boxes.map((box) => Math.round(box.top))).size,
          wrapped: links.filter((link) => {
            const range = document.createRange();
            range.selectNodeContents(link);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size !== 1;
          }).length,
          outsideHeader: boxes.filter((box) => box.top < header.top || box.bottom > header.bottom || box.left < header.left || box.right > header.right).length,
        };
      })()`);
      assert.deepEqual(
        narrow,
        { width: 1024, lines: 1, wrapped: 0, outsideHeader: 0 },
        `${path} at 1024 pixels`,
      );
      assert.deepEqual(unknown, [], `${path}: every API call has a test answer`);
      assert.deepEqual(errors, [], path);
    } finally {
      await close();
    }
  };
  for (const section of SECTIONS)
    for (const [path, tab] of section.screens) await check(path, section.label, section.tabs, tab);
  for (const [path, label] of ACCOUNT)
    await check(
      path,
      null,
      ACCOUNT.map(([, name]) => name),
      label,
    );

  // Outside the workspace a signed-in person keeps the site's own header, with a way back in.
  const { page, close } = await desktop("/checker");
  try {
    await ready(page);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Workspace" })).toHaveCount(0);
    await expect(page.getByTestId("link-workspace")).toHaveAttribute("href", "/workspace");
    await expect(page.getByTestId("nav-section-pages")).toHaveCount(0);
  } finally {
    await close();
  }
});

test("the account menu lists the account's pages, closes with Escape, a click elsewhere or focus moving on, returns focus to its button, and leaves sign out beside it", async () => {
  const { page, errors, close } = await desktop("/workspace");
  try {
    await ready(page);
    const button = page.getByTestId("button-account-menu"),
      menu = page.getByTestId("menu-account"),
      links = menu.getByRole("link");
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(menu).toBeHidden();
    await expect(page.getByTestId("button-signout")).toBeVisible();

    // The keyboard opens it, moves into it and closes it.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(button).toHaveAttribute("aria-expanded", "true");
    assert.equal(await button.getAttribute("aria-controls"), await menu.getAttribute("id"));
    await expect(links).toHaveText(ACCOUNT.map(([, label]) => label));
    for (const [index, [path]] of ACCOUNT.entries())
      await expect(links.nth(index)).toHaveAttribute("href", path);
    await page.keyboard.press("Tab");
    await expect(links.first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(button).toBeFocused();
    await expect(button).toHaveAttribute("aria-expanded", "false");

    // Tabbing past its last link closes it.
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    for (let press = 0; press <= ACCOUNT.length; press++) await page.keyboard.press("Tab");
    await expect(page.getByTestId("button-signout")).toBeFocused();
    await expect(menu).toBeHidden();

    // A click anywhere else closes it.
    await button.click();
    await expect(menu).toBeVisible();
    await page.locator("main h1").first().click();
    await expect(menu).toBeHidden();

    // Following a link opens that page, with the menu closed.
    await button.click();
    await links.nth(1).click();
    await expect(page).toHaveURL(app.origin + ACCOUNT[1]![0]);
    await expect(page.getByTestId("menu-account")).toBeHidden();
    await expect(page.getByTestId("button-account-menu")).toHaveAttribute("aria-expanded", "false");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("on a phone, the workspace's bottom bar lists the five sections with every word fitting, marks the screen's own, replaces the public pages' two buttons, and the menu lists the account's pages", async () => {
  /** The bar's links on this page, each with whether its word fits its button. */
  const fits = (page: Page) =>
    page.evaluate<boolean[]>(
      `[...document.querySelectorAll('[data-testid="workspace-bar"] a')].map((a) => a.scrollWidth <= a.clientWidth)`,
    );
  for (const section of SECTIONS) {
    const path = section.screens[0]![0];
    const { page, errors, close } = await phone(path);
    try {
      await ready(page);
      const bar = page.getByTestId("workspace-bar").getByRole("link");
      await expect(bar, path).toHaveText(SECTIONS.map((s) => s.bar));
      for (const [index, s] of SECTIONS.entries())
        await expect(bar.nth(index), path).toHaveAttribute("href", s.href);
      await expect(page.locator('[data-testid="workspace-bar"] [aria-current="page"]'), path).toHaveText([
        section.bar,
      ]);
      await expect(page.getByTestId("mobile-dock"), path).toHaveCount(0);
      assert.deepEqual(await fits(page), [true, true, true, true, true], `${path} at 360 pixels`);
      await page.setViewportSize({ width: 320, height: 640 });
      await delay(300);
      assert.deepEqual(await fits(page), [true, true, true, true, true], `${path} at 320 pixels`);
      assert.deepEqual(errors, [], path);
    } finally {
      await close();
    }
  }

  // An account page is in no section. The menu has what the wide header has beside the sections:
  // help, the account's pages and sign out. The site's own pages are not in it, so "Documents"
  // names one place on the screen.
  const account = await phone(ACCOUNT[0]![0]);
  try {
    await ready(account.page);
    await expect(account.page.locator('[data-testid="workspace-bar"] [aria-current="page"]')).toHaveCount(0);
    await account.page.getByRole("button", { name: "Open menu" }).tap();
    const menu = account.page.getByRole("navigation", { name: "Mobile" }).getByRole("link");
    await expect(menu).toHaveText(["Help"]);
    await expect(menu).toHaveAttribute("href", "/help");
    const accountPages = account.page.getByRole("navigation", { name: "Account" });
    await expect(accountPages.getByRole("link")).toHaveText(ACCOUNT.map(([, label]) => label));
    for (const [index, [path]] of ACCOUNT.entries())
      await expect(accountPages.getByRole("link").nth(index)).toHaveAttribute("href", path);
    await expect(accountPages.locator('[aria-current="page"]')).toHaveText([ACCOUNT[0]![1]]);
    await expect(account.page.getByTestId("button-signout-menu")).toBeVisible();
    assert.deepEqual(account.errors, []);
  } finally {
    await account.close();
  }

  // Outside the workspace the public pages' two buttons are back, and there is no workspace bar.
  const outside = await phone("/checker");
  try {
    await ready(outside.page);
    await expect(outside.page.getByTestId("workspace-bar")).toHaveCount(0);
    // Signed in, the first button names the documents screen and opens it.
    await expect(outside.page.getByTestId("link-dock-documents")).toHaveText("My documents");
    await expect(outside.page.getByTestId("link-dock-documents")).toHaveAttribute(
      "href",
      "/workspace/documents",
    );
    const next = outside.page.getByTestId("button-dock-step");
    await expect(next).toHaveText("Next step");
    await next.click();
    await expect(outside.page.getByTestId("button-step-1")).toHaveAttribute("aria-current", "step");
  } finally {
    await outside.close();
  }
});

test("the phone's opened menu fits a short screen and a phone on its side: every control in it comes to rest on screen and clear of the bottom bar", async () => {
  const problems: string[] = [];
  // Signed in, the menu is at its longest on a public screen: the site's five pages, the workspace,
  // the account's pages and sign out. Inside the workspace it has help, those pages and sign out.
  for (const path of ["/checker", "/workspace/account", "/workspace"]) {
    const { page, errors, close } = await phone(path);
    try {
      await ready(page);
      problems.push(...(await menuProblems(page, path)));
      problems.push(...errors.map((error) => `${path}: page error ${error}`));
    } finally {
      await close();
    }
  }
  assert.deepEqual(problems, []);
});

test("the requirements check fills in from the business profile at once while the customer has given no answer of their own, says that it did, keeps to the screen's width with its steps ticked, and asks before it replaces answers they gave", async () => {
  for (const [kind, open] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    // The check's own questions alone, which the profile answers: no rule asks more of these steps.
    const { page, errors, close } = await open(
      "/workspace/checker",
      except({ "GET /checker/questions": { asOfDate: "2026-11-18", rules: [] } }),
    );
    try {
      await ready(page);
      await page.getByTestId("button-explore-questions").click();
      const fill = page.getByTestId("button-prefill");
      const dialog = page.locator("dialog[open]");
      const status = page.getByTestId("status-filled-in");
      const company = page.getByTestId("radio-legalForm-limited_company");
      const partnership = page.getByTestId("radio-legalForm-partnership");
      await expect(fill).toHaveText("Fill in from my business profile");
      await expect(status).toHaveText("");
      await expect(page.locator('#checker-step input[type="radio"]:checked')).toHaveCount(0);

      await fill.click();
      await expect(dialog).toHaveCount(0);
      await expect(company).toBeChecked();
      await expect(page.getByTestId("radio-registrationStatus-registered")).toBeChecked();
      await expect(status).toHaveText("Filled in from your business profile.");
      await expect(fill).toHaveText("Fill in again from my business profile");
      // The profile answers every question of four steps, which ticks them. On a phone most of
      // those ticks are past the screen's edge, in the strip of steps, and must not widen the page.
      for (const index of [0, 1, 2, 4])
        await expect(page.getByTestId(`button-step-${index}`)).toContainText("(answered)");
      const width = page.viewportSize()!.width;
      assert.equal(await page.evaluate("document.documentElement.scrollWidth"), width, kind);
      await page.getByTestId("button-step-3").click();
      await expect(page.getByTestId("input-employees")).toHaveValue("4");
      await expect(page.getByTestId("radio-turnoverBand-under_5m")).toBeChecked();
      // The profile does not hold the period the figure covers: it stays untouched, not skipped.
      await expect(page.getByTestId("radio-turnoverPeriod-unanswered")).not.toBeChecked();
      await expect(page.getByTestId("button-step-3")).not.toContainText("(answered)");

      // An answer of the customer's own is asked about before the profile's answers replace it.
      await page.getByTestId("button-step-0").click();
      await partnership.locator("xpath=..").click();
      await expect(partnership).toBeChecked();
      await expect(status).toHaveText("");
      await fill.click();
      await expect(dialog).toContainText("Replace your answers?");
      await expect(dialog.getByTestId("button-keep")).toBeFocused();
      await dialog.getByTestId("button-keep").click();
      await expect(dialog).toHaveCount(0);
      await expect(partnership).toBeChecked();
      await fill.click();
      await dialog.getByTestId("button-confirm").click();
      await expect(dialog).toHaveCount(0);
      await expect(company).toBeChecked();
      await expect(status).toHaveText("Filled in from your business profile.");
      assert.deepEqual(errors, [], kind);
    } finally {
      await close();
    }
  }
});

test("a signed-in visitor tries a fictional example publicly and the workspace still fills from their own profile", async () => {
  const writes: string[] = [];
  const { page, unknown, errors, close } = await phone(
    "/checker?example=kano-retail",
    async (route, method, path, query) => {
      if (method !== "GET") writes.push(`${method} ${path}`);
      if (method === "POST" && path === "/checker/preview")
        return route.fulfill({ json: api.PreviewAssessmentResponse.parse(assessment.result) });
      return answer(route, method, path, query);
    },
  );
  try {
    await expect(page.getByTestId("list-review")).toContainText("Kano");
    await expect(page.getByTestId("button-prefill")).toHaveCount(0);
    await page.getByTestId("button-run").click();
    await expect(page.getByRole("heading", { name: "Example results" })).toBeVisible();
    await expect(page.getByTestId("button-save-assessment")).toHaveCount(0);
    await page.goto(new URL("/workspace/checker?example=kano-retail&prefill=profile", page.url()).href);
    await expect(page.getByTestId("status-filled-in")).toHaveText("Filled in from your business profile.");
    await page.getByTestId("button-step-2").click();
    await expect(page.getByTestId("select-state")).toHaveValue(profile.state);
    assert.deepEqual(writes, ["POST /checker/preview"]);
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// RUL-001: "irrelevant questions are skipped, progress is clear, and the user can return to previous answers."
test("signed in, the requirements check asks the business-name requirement's questions by the operator's form: a firm's partners, how a name is composed once there is one, and a sole proprietor's operator answered from how the business is set up", async () => {
  const sent: { facts: Record<string, unknown> }[] = [];
  const checking: Api = async (route, method, path, query) => {
    if (method !== "POST" || path !== "/workspace/checker/preview") return answer(route, method, path, query);
    sent.push(route.request().postDataJSON() as { facts: Record<string, unknown> });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(api.PreviewWorkspaceAssessmentResponse.parse(assessment.result)),
    });
  };
  const { page, errors, unknown, close } = await phone("/workspace/checker", checking);
  const choose = (id: string) => page.getByTestId(id).locator("xpath=..").click();
  try {
    await ready(page);
    const names = page.getByTestId("rule-questions-businessName");
    await expect(names.locator("h3")).toHaveText("Synthetic business-name requirement");
    await expect(page.getByTestId("rule-questions-businessName-sign-in")).toHaveCount(0);
    // Only an operator with a place of business in Nigeria that carries on business under the name
    // is asked the rest.
    await expect(names.getByTestId("radio-rich-businessName-legalForm-firm")).toHaveCount(0);
    await choose("radio-rich-businessName-hasPlaceOfBusinessInNigeria-true");
    await choose("radio-rich-businessName-carryingOnBusiness-true");
    await choose("radio-rich-businessName-legalForm-firm");
    // A firm is asked for its partners, and how the name is composed once there is a name.
    await page.locator("#rich-partners-add").click();
    await choose("radio-rich-partner-0-type-individual");
    await page.getByTestId("input-rich-partner-0-surname").fill("Okafor");
    await expect(page.getByTestId("radio-rich-naming-otherBrandAddition-true")).toHaveCount(0);
    await page.getByTestId("input-rich-businessName-businessName").fill("Okafor Ventures");
    await choose("radio-rich-naming-sameSurnameAllPartners-true");
    const { failures } = await wcagFailures(page);
    assert.deepEqual(failures, [], "the business-name questions have no automated WCAG 2.2 AA failure");
    assert.deepEqual(await phoneProblems(page, "the business-name questions"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    // A sole proprietor is one individual operating under the name: that is answered from how the
    // business is set up, and the individual's names are asked in place of the partners.
    await choose("radio-legalForm-sole_proprietor");
    await expect(page.getByTestId("filled-rich-businessName-legalForm")).toContainText(
      "One individual. From your answer to ‘How is the business set up?’.",
    );
    await expect(page.locator("#rich-partners-add")).toHaveCount(0);
    await expect(page.getByTestId("input-rich-businessName-trueSurname")).toHaveCount(1);
    await page.getByTestId("button-step-5").click();
    await page.getByTestId("button-run").click();
    await page.getByTestId("assessment-result").waitFor();
    assert.equal(sent.length, 1);
    // The partners and the partners' surname question went with the firm: neither is sent.
    assert.deepEqual(sent[0]!.facts["rich"], {
      businessName: {
        hasPlaceOfBusinessInNigeria: true,
        carryingOnBusiness: true,
        legalForm: "individual",
        businessName: "Okafor Ventures",
      },
      tax: { incorporatedAsCompany: false },
    });
    assert.deepEqual(unknown, [], "every API call the page made has a test answer");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("a dialog opens in the middle of the screen and clear of its sides, on a phone and on a desktop", async () => {
  for (const [kind, open, tasks] of [
    ["phone", phone, '[data-testid="workspace-bar"] a[href="/workspace/tasks"]'],
    ["desktop", desktop, 'header nav a[href="/workspace/tasks"]'],
  ] as const) {
    const { page, errors, close } = await open("/workspace/profile");
    try {
      await ready(page);
      await page.getByTestId("input-business-name").fill("Synthetic Trading Ltd, changed");
      await page.locator(tasks).click();
      const dialog = page.locator("dialog[open]");
      await expect(dialog).toContainText("Save before leaving?");
      const box = (await dialog.boundingBox())!,
        view = page.viewportSize()!;
      assert.ok(
        Math.abs(box.x + box.width / 2 - view.width / 2) <= 1 &&
          Math.abs(box.y + box.height / 2 - view.height / 2) <= 1,
        `${kind}: the dialog is not in the middle: ${JSON.stringify(box)} of ${JSON.stringify(view)}`,
      );
      assert.ok(
        box.x >= 8 && box.y >= 8 && box.x + box.width <= view.width - 8,
        `${kind}: the dialog touches the screen's edge: ${JSON.stringify(box)}`,
      );
      await dialog.getByTestId("button-stay-editor").click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByTestId("input-business-name")).toHaveValue("Synthetic Trading Ltd, changed");
      assert.deepEqual(errors, [], kind);
    } finally {
      await close();
    }
  }
});

test("a document starts in one place: the home and the documents screen each have one button to the New document page, which starts each of the twelve everyday documents with one press, a blank one, and leads to the drafting assistant", async () => {
  // The buttons that used to start a document from these two screens are gone.
  const former = [
    "button-new-draft",
    "button-new-document",
    "select-guided-template",
    "button-start-guided",
    "link-ai-drafting",
    "link-documents-assistant",
  ];
  for (const path of ["/workspace", "/workspace/documents"]) {
    const { page, errors, close } = await desktop(path);
    try {
      await ready(page);
      const start = page.locator('main a[href="/workspace/documents/new"]');
      await expect(start).toHaveCount(1);
      await expect(start).toHaveText("New document");
      for (const id of former) await expect(page.getByTestId(id)).toHaveCount(0);
      await start.click();
      await expect(page.locator("main h1")).toHaveText("New document");
      await expect(page.locator('[data-testid^="button-start-"]')).toHaveCount(GUIDED_TEMPLATE_IDS.length);
      assert.deepEqual(errors, [], path);
    } finally {
      await close();
    }
  }

  // With nothing saved yet, the empty list leads to the same page.
  const nothingSaved = {
    "GET /workspace": api.GetWorkspaceResponse.parse({
      id: WORKSPACE,
      profileRevision: 0,
      profile: null,
      documentCount: 0,
    }),
    "GET /workspace/documents": [],
    "GET /v1/exports": [],
    "GET /workspace/correction-notices": { page: 1, hasMore: false, notices: [] },
    "GET /workspace/edition-notices": { items: [] },
    "GET /workspace/rule-notices": { items: [] },
  };
  for (const path of ["/workspace", "/workspace/documents"]) {
    const { page, errors, close } = await desktop(path, except(nothingSaved));
    try {
      await ready(page);
      // The documents screen has other lists with nothing in them; this is the documents' own.
      await expect(page.getByTestId("status-empty").filter({ hasText: "No documents yet" })).toHaveCount(1);
      // Still one button: the empty list's own.
      const start = page.locator('main a[href="/workspace/documents/new"]');
      await expect(start).toHaveCount(1);
      await expect(start).toHaveAttribute("data-testid", "link-first-document");
      await expect(page.getByTestId("link-all-documents")).toHaveCount(0);
      assert.deepEqual(errors, [], path);
    } finally {
      await close();
    }
  }

  // Each way to start saves a new document, named for what was chosen, and opens its editor. No
  // template's wording is released for its form here, so none is asked for.
  const created: { title: string }[] = [];
  const formStarts: unknown[] = [];
  const creating: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/form-documents") {
      formStarts.push(route.request().postDataJSON());
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error:
            "This template's wording is not released for its form yet. Start its questions-only form instead.",
        }),
      });
    } else if (method === "POST" && path === "/workspace/documents") {
      created.push(route.request().postDataJSON() as { title: string });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(api.CreateDocumentResponse.parse(document(1))),
      });
    } else await answer(route, method, path, query);
  };
  const { page, errors, close } = await desktop("/workspace/documents/new", creating);
  try {
    await ready(page);
    const editor = new RegExp(`/workspace/documents/${DOCUMENT}$`);
    for (const id of GUIDED_TEMPLATE_IDS) {
      const button = page.getByTestId(`button-start-${id}`);
      await expect(button).toContainText(GUIDED_SPECS_V1[id].title);
      await button.click();
      await page.waitForURL(editor);
      assert.ok(
        created.at(-1)!.title.startsWith(GUIDED_SPECS_V1[id].title),
        `${id}: ${created.at(-1)!.title}`,
      );
      await page.goBack();
      await expect(page.locator("main h1")).toHaveText("New document");
    }
    assert.equal(created.length, GUIDED_TEMPLATE_IDS.length);
    assert.deepEqual(formStarts, []);
    await expect(page.getByRole("alert")).toHaveCount(0);
    await page.getByTestId("button-new-draft").click();
    await page.waitForURL(editor);
    assert.equal(created.length, GUIDED_TEMPLATE_IDS.length + 1);
    await page.goBack();
    await expect(page.getByTestId("link-ai-drafting")).toHaveAttribute("href", "/workspace/ai");
    await page.getByTestId("link-ai-drafting").click();
    await expect(page.locator("main h1")).toBeVisible();
    assert.equal(new URL(page.url()).pathname, "/workspace/ai");
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("the phone's opened menu closes when keyboard focus moves on from the header, so no control on the screen is focused under it", async () => {
  // On the home screen the first control after the header is at the top of the screen, where the
  // opened menu lies over it.
  const { page, errors, close } = await phone("/workspace");
  try {
    await ready(page);
    const button = page.getByTestId("button-menu");
    const menu = page.getByRole("navigation", { name: "Mobile" });
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(menu).toBeVisible();
    let presses = 0;
    while (presses < 40 && (await menu.isVisible())) {
      await page.keyboard.press("Tab");
      presses++;
    }
    await expect(menu).toBeHidden();
    assert.ok(presses > 3, `Tab left the menu after ${presses} presses, before going through it`);
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(
      page.locator("main header").getByRole("link", { name: "My templates", exact: true }),
    ).toBeFocused();
    // Shift+Tab goes back to the header without opening the menu again.
    await page.keyboard.press("Shift+Tab");
    await expect(menu).toBeHidden();
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("the New document page puts first the documents of a task chosen before signing up, starts one with a press, and shows no such section for a choice the site does not offer", async () => {
  const chosen: [start: string, task: string, documents: string[]][] = [
    ["invoice", "Send an invoice", ["TPL-01"]],
    ["hire", "Hire someone", ["TPL-17", "TPL-16"]],
    ["agreement", "Sign an agreement", ["TPL-13", "TPL-14", "TPL-15"]],
  ];
  for (const [start, task, documents] of chosen) {
    for (const open of [desktop, phone]) {
      const { page, errors, close } = await open(`/workspace/documents/new?start=${start}`);
      try {
        await ready(page);
        const section = page.getByTestId("chosen-task");
        await expect(section.locator("h2")).toHaveText(task);
        await expect(section.locator("button")).toHaveCount(documents.length);
        for (const id of documents)
          await expect(section.getByTestId(`button-start-chosen-${id}`)).toContainText(
            GUIDED_SPECS_V1[id as "TPL-01"].title,
          );
        // It comes before the full list, which still has all twelve. (4 is "the other node follows".)
        assert.ok(
          await page.evaluate(
            `!!(document.querySelector('[data-testid="chosen-task"]').compareDocumentPosition(
              document.querySelector('[data-testid="button-start-TPL-01"]')) & 4)`,
          ),
          `${start}: the chosen task comes first`,
        );
        await expect(page.locator('[data-testid^="button-start-TPL-"]')).toHaveCount(
          GUIDED_TEMPLATE_IDS.length,
        );
        assert.equal(await page.evaluate("document.documentElement.scrollWidth"), page.viewportSize()!.width);
        assert.deepEqual(errors, [], start);
      } finally {
        await close();
      }
    }
  }

  // A press on the chosen task's document starts it.
  const created: { title: string }[] = [];
  const creating: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/documents") {
      created.push(route.request().postDataJSON() as { title: string });
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(api.CreateDocumentResponse.parse(document(1))),
      });
    } else await answer(route, method, path, query);
  };
  {
    const { page, errors, close } = await desktop("/workspace/documents/new?start=hire", creating);
    try {
      await ready(page);
      await page.getByTestId("button-start-chosen-TPL-16").click();
      await page.waitForURL(new RegExp(`/workspace/documents/${DOCUMENT}$`));
      assert.equal(created.length, 1);
      assert.ok(created[0]!.title.startsWith(GUIDED_SPECS_V1["TPL-16"].title), created[0]!.title);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  }

  // Nothing chosen, "any document", or a made-up choice: the page as it is from the home screen.
  for (const address of [
    "/workspace/documents/new",
    "/workspace/documents/new?start=document",
    "/workspace/documents/new?start=nothing",
    "/workspace/documents/new?start=%2Fstaff",
  ]) {
    const { page, errors, close } = await desktop(address);
    try {
      await ready(page);
      await expect(page.getByTestId("chosen-task")).toHaveCount(0);
      await expect(page.locator('[data-testid^="button-start-"]')).toHaveCount(GUIDED_TEMPLATE_IDS.length);
      assert.deepEqual(errors, [], address);
    } finally {
      await close();
    }
  }
});

/** The words the editor used for a document's standing, its versions and its files before they were
 * put in the customer's words. None of them is on the screen now. */
const OLD_EDITOR_WORDS = /\brev\b|\brevisions?\b|business draft|released template|\bexports?\b|\bkobo\b/i;

// EDT-003: "Support section-level text editing, undo, preview and a clear draft status."
// EDT-002's acceptance: "preview, DOCX and PDF use the same saved revision".
// EDT-005's acceptance: "final export blocks mandatory omissions or requires a deliberately
// watermarked incomplete draft".
test("the document editor shows a draft status and the saved version, lists the versions with the current one marked, previews the saved version, and makes a file only once a marked draft is asked for", async () => {
  const asked: unknown[] = [];
  const job = api.ListDocumentExportsResponse.parse(answers[`GET /v1/documents/${DOCUMENT}/exports`])[0]!;
  const making: Api = async (route, method, path, query) => {
    if (method === "POST" && path === `/v1/documents/${DOCUMENT}/exports`) {
      asked.push(route.request().postDataJSON());
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(api.CreateDocumentExportResponse.parse({ ...job, status: "queued" })),
      });
    } else await answer(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, making);
  try {
    await ready(page);
    // Where the document stands, and the way back to the list it came from.
    await expect(page.getByTestId("status-doc")).toHaveText("Draft");
    await expect(page.getByTestId("text-doc-standing")).toHaveText(
      "Your own document: not a Valo template, and not reviewed.",
    );
    await expect(page.getByTestId("status-save")).toHaveText("Saved · version 3");
    await expect(page.getByTestId("link-back")).toHaveText("My documents");
    await expect(page.getByTestId("link-back")).toHaveAttribute("href", "/workspace/documents");

    // Its versions, newest first, the current one marked and the earlier one restorable.
    const versions = page.getByTestId("card-revisions");
    await expect(versions.locator("li")).toHaveCount(2);
    await expect(page.getByTestId("row-revision-3")).toContainText("Version 3");
    await expect(page.getByTestId("row-revision-3")).toContainText("Current");
    await expect(page.getByTestId("row-revision-2")).toContainText("Version 2");
    await expect(page.getByTestId("button-restore-2")).toBeVisible();

    // Nothing is missing from this document's checked details, and the card says what that covers.
    await expect(page.getByTestId("card-missing")).toContainText("Still needed");
    await expect(page.getByTestId("card-missing")).toContainText(
      "Nothing is missing from the details Valo checks. Read the whole document before you use it.",
    );

    // A file is made only after the customer asks for a draft copy, from the saved version.
    const files = page.getByTestId("private-exports");
    await expect(files.locator("h2")).toHaveText("Download this document");
    await expect(files).toContainText("Saved version 3");
    const word = files.getByRole("button", { name: "Make a Word file", exact: true });
    const pdf = files.getByRole("button", { name: "Make a PDF file", exact: true });
    await expect(word).toBeDisabled();
    await expect(pdf).toBeDisabled();
    await files
      .getByRole("checkbox", {
        name: "I want a draft copy: marked as a draft on every page, with any missing details left as they are.",
      })
      .check();
    await expect(word).toBeEnabled();
    await pdf.click();
    await expect.poll(() => asked.length).toBe(1);
    assert.deepEqual(asked, [{ revisionId: document(3).revisionId, format: "pdf", acknowledgeDraft: true }]);
    // The file already made: its kind, version and standing, its size, and how long it can be fetched.
    await expect(files.locator("li")).toContainText("PDF · version 3 · ready");
    await expect(files.locator("li")).toContainText("13 KB");
    await expect(files.locator("li")).toContainText("You can download it until 25 Nov 2026, 10:00.");
    await expect(files.getByRole("link", { name: "Download the PDF file", exact: true })).toHaveAttribute(
      "href",
      job.downloadUrl!,
    );

    // The screen in the customer's words, while editing and in the preview of the saved version.
    const shown = async () => (await page.locator("main").innerText()).replace(/\s+/g, " ");
    assert.doesNotMatch(await shown(), OLD_EDITOR_WORDS);
    await expect(page.getByRole("tab")).toHaveText(["Edit", "Preview"]);
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
    await expect(page.getByTestId("preview-doc")).toContainText("Supply of synthetic goods, as agreed.");
    // The preview prints the page the files print (docs/architecture/editor.md): the draft notice, the
    // line under the title, and the document's own details with their names, its two dates written
    // as the site writes a day, and its notes.
    await expect(page.getByTestId("preview-notice")).toHaveText(DRAFT_NOTICE);
    await expect(page.getByTestId("preview-doc")).toContainText("Valo · Saved version 3");
    await expect(page.getByTestId("preview-doc").locator("dl dt")).toHaveText([
      "Issued by",
      "Addressed to",
      "Reference number",
      "Issue date",
      "Due date",
      "Notes",
    ]);
    await expect(page.getByTestId("preview-doc").locator("dl dd")).toHaveText([
      "Synthetic Trading Ltd",
      "Synthetic Customer Enterprises",
      "INV-0007",
      "18 Nov 2026",
      "2 Dec 2026",
      "Synthetic test fixture.",
    ]);
    assert.doesNotMatch(await shown(), OLD_EDITOR_WORDS);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

/** The same document as an invoice started from its questions, with no answer given yet. */
const invoice = (revision: number) => ({
  ...document(revision),
  title: GUIDED_SPECS_V1["TPL-01"].title,
  content: compileGuidedContent(emptyGuidedData("TPL-01")),
});
const unanswered = except({
  [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(invoice(3)),
  [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([
    invoice(3),
    invoice(2),
  ]),
});

// EDT-005: "Highlight unresolved fields, inconsistent dates and missing party details."
test("an invoice started from its questions lists what it still needs by each question's own name, a table's row and column included, never by an internal key, and on a phone fits 360 and 320 pixels with no automated WCAG 2.2 AA failure", async () => {
  const spec = GUIDED_SPECS_V1["TPL-01"];
  {
    const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, unanswered);
    try {
      await ready(page);
      const questions = page.getByTestId("guided-fields");
      await expect(questions.locator("header .eyebrow")).toHaveText("Questions");
      await expect(questions.locator("header h2")).toHaveText(spec.title);
      // Every unanswered question is listed as it is asked; a table's cell names its row and column.
      const needed = await page.getByTestId("card-missing").locator("li").allInnerTexts();
      const table = spec.tables[0]!;
      assert.deepEqual(
        needed.map((line) => line.trim()),
        [
          ...spec.fields.filter((f) => f.required && !f.when).map((f) => f.label),
          // An amount is asked for in naira; the questions' definitions name it in kobo.
          ...table.columns
            .filter((c) => c.required && !c.when)
            .map((c) => `${table.label}, row 1: ${c.label.replace("whole kobo", "naira")}`),
        ],
      );
      for (const line of needed) assert.doesNotMatch(line, /:\d+:|This answer is required/);
      // A table's row is headed by its number; each answer in it is still named with its row for a
      // screen reader, and a row is added with a button that says so.
      const rows = page.getByTestId(`table-${table.id}`);
      await expect(rows.locator("legend").nth(1)).toHaveText("Row 1");
      await expect(rows.getByLabel("Description (row 1)")).toHaveCount(1);
      await expect(page.getByTestId(`button-add-${table.id}`)).toHaveText("Add a row");
      // The project's own names for the form are not shown.
      const shown = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      assert.doesNotMatch(
        shown,
        /TPL-\d+|Guided form|\brev\b|\brevisions?\b|business draft|\bexports?\b|\bkobo\b|\bNGN\b/i,
      );
      // The preview shows the note such a document starts with, among its details, as the files print
      // it, so it is in plain words and claims nothing.
      await page.getByRole("tab", { name: "Preview", exact: true }).click();
      const preview = page.getByTestId("preview-doc");
      await expect(preview).toContainText(
        "Draft made from the answers the business entered. It does not claim a professional review, a verified payment or a signature.",
      );
      assert.deepEqual(oldWordsIn(await preview.innerText()), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }
  const { page, errors, unknown, close } = await phone(`/workspace/documents/${DOCUMENT}`, unanswered);
  try {
    await ready(page);
    await expect(page.getByTestId("guided-fields")).toBeVisible();
    assert.deepEqual(await phoneProblems(page, "a guided invoice's editor"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-005: "Highlight unresolved fields, inconsistent dates and missing party details."
test("each line of what a document still needs goes to its answer: pressing a question's line, or a table's row and column, puts the focus in that answer, and from the preview goes back to editing first", async () => {
  const spec = GUIDED_SPECS_V1["TPL-01"];
  const field = spec.fields.find((f) => f.required && !f.when)!;
  const table = spec.tables[0]!;
  const column = table.columns.find((c) => c.required && !c.when)!;
  const cell = `${table.label}, row 1: ${column.label.replace("whole kobo", "naira")}`;
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, unanswered);
  try {
    await ready(page);
    const needed = page.getByTestId("card-missing");
    await needed.getByRole("button", { name: field.label, exact: true }).click();
    await expect(page.locator(`#g-${field.id}`)).toBeFocused();
    await needed.getByRole("button", { name: cell, exact: true }).click();
    await expect(page.locator(`#gt-${table.id}-0-${column.id}`)).toBeFocused();
    // The list stays beside the preview, and a line pressed there opens the questions again.
    const edit = page.getByRole("tab", { name: "Edit", exact: true });
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
    await expect(edit).toHaveAttribute("aria-selected", "false");
    await needed.getByRole("button", { name: field.label, exact: true }).click();
    await expect(edit).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(`#g-${field.id}`)).toBeFocused();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-005: "Highlight unresolved fields, inconsistent dates and missing party details."
test("a new form is not marked as wrong: each unanswered question is marked as still needed, shown as a mistake only once the customer has been to it and left it empty, and a wrong answer is shown as soon as it is given", async () => {
  const spec = GUIDED_SPECS_V1["TPL-01"];
  const sent: { title: string; content: unknown }[] = [];
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as { title: string; content: unknown });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SaveDocumentResponse.parse({ ...invoice(3 + sent.length), ...sent.at(-1), id: DOCUMENT }),
        ),
      });
    } else await unanswered(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
  try {
    await ready(page);
    const questions = page.getByTestId("guided-fields");
    const required = [
      ...spec.fields.filter((f) => f.required && !f.when).map((f) => `g-${f.id}`),
      ...spec.tables[0]!.columns.filter((c) => c.required && !c.when).map((c) => `gt-items-0-${c.id}`),
    ];
    // As it opens: nothing is outlined as wrong and no message is shown, and every required
    // question is marked as still needed, in words.
    await expect(questions.locator('[aria-invalid="true"]')).toHaveCount(0);
    await expect(questions.getByText("This answer is required.")).toHaveCount(0);
    await expect(questions.locator('[data-testid^="mark-needed-"]')).toHaveCount(required.length);
    for (const id of required) await expect(page.getByTestId(`mark-needed-${id}`)).toHaveText("Still needed");
    await expect(page.getByTestId("status-guided-issues")).toHaveText(
      `${required.length} answers need attention`,
    );

    // Going to a question and leaving it empty marks that question, and no other.
    const name = page.locator("#g-issuerName");
    await name.focus();
    await page.keyboard.press("Tab");
    await expect(name).toHaveAttribute("aria-invalid", "true");
    await expect(questions.locator('[aria-invalid="true"]')).toHaveCount(1);
    await expect(questions.getByText("This answer is required.")).toHaveCount(1);
    assert.match((await name.getAttribute("aria-describedby")) ?? "", /g-issuerName-error/);

    // An answer clears its mark and its message. Tab had moved on to the next question, which the
    // customer has now also left empty, so that one is the question marked.
    await name.fill("Synthetic Trading Ltd");
    await expect(name).toHaveAttribute("aria-invalid", "false");
    await expect(page.getByTestId("mark-needed-g-issuerName")).toHaveCount(0);
    await expect(page.locator("#g-issuerName-error")).toHaveCount(0);
    await expect(questions.locator('[aria-invalid="true"]')).toHaveCount(1);
    await expect(questions.locator('[aria-invalid="true"]')).toHaveAttribute("id", `g-${spec.fields[1]!.id}`);

    // A wrong answer is shown at once, while the customer is still in the question.
    const quantity = page.locator("#gt-items-0-quantity");
    await quantity.fill("abc");
    await expect(quantity).toBeFocused();
    await expect(quantity).toHaveAttribute("aria-invalid", "true");
    await expect(
      questions.getByText("Enter a positive quantity with up to three decimal places."),
    ).toHaveCount(1);

    // What was typed is saved as it is, and the page asked for nothing the test did not answer.
    await expect(page.getByTestId("status-save")).toContainText("Saved", { timeout: 15_000 });
    assert.ok(sent.length >= 1, "the answers were saved");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

/**
 * The same document as an invoice started from its form (forms v2): the wording of a released
 * edition of its template, filled from its answers. The edition is synthetic; its form text is the
 * one proposed for the invoice.
 */
const EDITION = "00000000-0000-4000-8000-00000000b001";
async function formInvoice(revision: number, given: Record<string, string> = {}) {
  const spec = GUIDED_SPECS_V2["TPL-01"]!;
  const formText = (await proposedFormText("TPL-01"))!;
  const answers = emptyFormData(spec);
  answers.values = { ...answers.values, issuerName: profile.businessName, ...given };
  const { unfilled: _unfilled, ...content } = formDocumentContent(spec, parseFormText(formText), answers);
  const started = {
    ...document(revision),
    title: spec.title,
    content,
    form: { version: 2, edition: EDITION, digest: sha256(formText) },
  };
  const stubs = except({
    [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(started),
    [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([started]),
    [`GET /workspace/documents/${DOCUMENT}/form`]: api.GetDocumentFormResponse.parse({
      edition: EDITION,
      editionVersion: 1,
      title: "Invoice",
      formText,
    }),
  });
  return { spec, formText, answers, started, stubs };
}

// EDT-001: "Implement the 12 designated guided templates using typed field schemas, conditional
// questions, examples and server validation." EDT-002: "Persist a structured document with
// paragraphs, lists, tables, field values, selected clauses, formatting tokens and template version."
test("an invoice started from its form asks its questions and fills its template's own wording as they are answered: the wording is not edited directly, what is still needed is listed by question, the preview shows the wording with its header rows, and a save sends the answers with exactly the wording they make", async () => {
  const { spec, formText, started, stubs } = await formInvoice(3);
  const sent: { title: string; content: { formAnswers?: GuidedDataV2; blocks: unknown[] } }[] = [];
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as (typeof sent)[number]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SaveDocumentResponse.parse({
            ...started,
            ...sent.at(-1),
            revision: 3 + sent.length,
            id: DOCUMENT,
          }),
        ),
      });
    } else await stubs(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
  try {
    await ready(page);
    const questions = page.getByTestId("guided-fields");
    await expect(questions.locator("header h2")).toHaveText(spec.title);
    // The saved business name the document started with is its answer.
    await expect(page.locator("#g-issuerName")).toHaveValue(profile.businessName);
    // The wording is the released template's: no part of it is edited directly, and the page says
    // where it comes from.
    await expect(page.getByTestId("text-form-wording")).toBeVisible();
    for (const id of ["button-add-paragraph", "button-add-list", "button-add-table", "input-block-0"])
      await expect(page.getByTestId(id)).toHaveCount(0);
    // What it still needs is listed by each question's own name, as for the questions-only form.
    const needed = await page.getByTestId("card-missing").locator("li").allInnerTexts();
    const table = spec.tables[0]!;
    assert.deepEqual(
      needed.map((line) => line.trim()),
      [
        ...spec.fields.filter((f) => f.required && !f.when && f.id !== "issuerName").map((f) => f.label),
        ...table.columns
          .filter((c) => c.required && !c.when)
          .map((c) => `${table.label}, row 1: ${c.label.replace("whole kobo", "naira")}`),
      ],
    );
    assert.deepEqual((await wcagFailures(page)).failures, []);

    // An answer fills its place in the wording, which the preview shows with its header rows. Of the
    // document's details it lists only the notes, as the files print them: the names and dates are in
    // the wording.
    await page.locator("#g-recipientName").fill("Synthetic Buyer Ltd");
    // The wording is fixed, and the line under the questions says so (docs/architecture/editor.md,
    // slice 4).
    await expect(page.getByTestId("form-wording-fixed")).toHaveText(
      "The template\u2019s wording stays as it was released. You change this document by changing your answers.",
    );
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
    const preview = page.getByTestId("preview-doc");
    await expect(preview).toContainText("Bill to: Synthetic Buyer Ltd");
    // The preview marks the answer inside the wording, and the notice as Valo's.
    await expect(
      preview.getByTestId("preview-answer").filter({ hasText: "Synthetic Buyer Ltd" }),
    ).toHaveCount(1);
    await expect(preview.getByTestId("preview-notice-mark")).toHaveText(
      "Added by Valo to every page of the file. It cannot be removed.",
    );
    await expect(preview.locator("table").first().locator("thead th")).toHaveText([
      "Invoice reference",
      "Issue date",
      "Currency",
    ]);
    await expect(preview.locator("dl dt")).toHaveText(["Notes"]);
    assert.deepEqual(oldWordsIn(await preview.innerText()), []);
    assert.deepEqual((await wcagFailures(page)).failures, []);

    // The save sends the answers and exactly the wording they make from the edition, nothing more.
    await expect(page.getByTestId("status-save")).toContainText("Saved", { timeout: 15_000 });
    const last = sent.at(-1)!;
    assert.equal(last.content.formAnswers?.values.recipientName, "Synthetic Buyer Ltd");
    const made = formDocumentContent(
      spec,
      parseFormText(formText),
      last.content.formAnswers!,
      started.content,
    );
    assert.deepEqual(last.content.blocks, made.blocks);
    assert.ok(!("unfilled" in last.content));
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("'Make another like this' starts an invoice made from its form through its form, with every answer but its reference and its dates, and opens it", async () => {
  const ANOTHER = "00000000-0000-4000-8000-00000000d003";
  const { formText, answers, started, stubs } = await formInvoice(3, {
    recipientName: "Synthetic Customer Enterprises",
    documentNumber: "INV-0007",
    issueDate: "2026-11-18",
    dueDate: "2026-12-02",
  });
  const another = { ...started, id: ANOTHER, revision: 1 };
  const starts: unknown[] = [];
  const created: unknown[] = [];
  const making: Api = async (route, method, path, query) => {
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "POST" && path === "/workspace/form-documents") {
      starts.push(route.request().postDataJSON());
      return json(201, api.StartFormDocumentResponse.parse(another));
    }
    if (method === "POST" && path === "/workspace/documents") {
      created.push(route.request().postDataJSON());
      return json(500, {});
    }
    if (method === "GET" && path === `/workspace/documents/${ANOTHER}`)
      return json(200, api.GetDocumentResponse.parse(another));
    if (method === "GET" && path === `/workspace/documents/${ANOTHER}/revisions`)
      return json(200, api.ListDocumentRevisionsResponse.parse([another]));
    if (method === "GET" && path === `/workspace/documents/${ANOTHER}/form`)
      return json(
        200,
        api.GetDocumentFormResponse.parse({
          edition: EDITION,
          editionVersion: 1,
          title: "Invoice",
          formText,
        }),
      );
    if (method === "GET" && path === `/v1/documents/${ANOTHER}/exports`) return json(200, []);
    return stubs(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, making);
  try {
    await ready(page);
    await expect(page.getByTestId("guided-fields")).toBeVisible();
    const button = page.getByTestId("button-make-another");
    await expect(button).toBeEnabled();
    await button.click();
    await page.waitForURL(new RegExp(`/workspace/documents/${ANOTHER}$`));
    // The new document starts from the form with the saved answers, its reference and its dates
    // blank, and the saved title. It is not made as a document of its own.
    assert.deepEqual(starts, [
      {
        templateId: "TPL-01",
        title: started.title,
        formAnswers: {
          ...answers,
          values: { ...answers.values, documentNumber: "", issueDate: "", dueDate: "" },
        },
      },
    ]);
    assert.deepEqual(created, []);
    await expect(page.getByTestId("guided-fields")).toBeVisible();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("the New document page starts the invoice as its form once its template's wording is released, and opens it, and starts it with its questions should the wording be withdrawn meanwhile", async () => {
  const { started } = await formInvoice(1);
  const created: unknown[] = [];
  let withdrawn = false;
  const starting: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/workspace/form-templates") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.ListFormTemplatesResponse.parse({
            templates: [{ templateId: "TPL-01", editionVersion: 1 }],
            needsPurchase: [],
          }),
        ),
      });
    } else if (method === "POST" && path === "/workspace/form-documents") {
      assert.deepEqual(route.request().postDataJSON(), { templateId: "TPL-01" });
      await route.fulfill(
        withdrawn
          ? {
              status: 409,
              contentType: "application/json",
              body: JSON.stringify({
                error:
                  "This template's wording is not released for its form yet. Start its questions-only form instead.",
              }),
            }
          : {
              status: 201,
              contentType: "application/json",
              body: JSON.stringify(api.StartFormDocumentResponse.parse(started)),
            },
      );
    } else if (method === "POST" && path === "/workspace/documents") {
      created.push(route.request().postDataJSON());
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(api.CreateDocumentResponse.parse(document(1))),
      });
    } else await answer(route, method, path, query);
  };
  const { page, errors, close } = await desktop("/workspace/documents/new", starting);
  try {
    await ready(page);
    await page.getByTestId("button-start-TPL-01").click();
    await page.waitForURL(new RegExp(`/workspace/documents/${DOCUMENT}$`));
    // The form document is the only document started: the questions-only one is not.
    assert.deepEqual(created, []);
    // Withdrawn after the list was read: the server refuses the form, and the invoice starts with its
    // questions, with no error shown.
    withdrawn = true;
    await page.goBack();
    await expect(page.locator("main h1")).toHaveText("New document");
    await page.getByTestId("button-start-TPL-01").click();
    await page.waitForURL(new RegExp(`/workspace/documents/${DOCUMENT}$`));
    assert.equal(created.length, 1);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// EDT-001 and DOC-005: a form fills its template's own wording, and a premium template's comes
// with the template bought (forms v2, slice 7).
test("the New document page says which documents use their template's own wording, and sends a premium template the workspace has not bought to the library to buy it, instead of starting it", async () => {
  const started: string[] = [];
  const listing: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/workspace/form-templates") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.ListFormTemplatesResponse.parse({
            templates: [
              { templateId: "TPL-01", editionVersion: 1 },
              { templateId: "TPL-17", editionVersion: 2 },
            ],
            needsPurchase: ["TPL-13", "TPL-16"],
          }),
        ),
      });
    } else if (method === "POST") {
      started.push(path);
      throw Error("nothing is started in this test");
    } else await answer(route, method, path, query);
  };
  /** The library's premium templates, searched for this template's name. */
  const library = (id: "TPL-13" | "TPL-16") =>
    `/library?type=template&access=premium&q=${encodeURIComponent(GUIDED_SPECS_V1[id].title)}`;
  for (const open of [desktop, phone]) {
    const { page, errors, unknown, close } = await open("/workspace/documents/new?start=hire", listing);
    try {
      await ready(page);
      // In the chosen task and in the full list: the offer letter uses its template's own wording;
      // the employment contract, not bought, is a link to buy it, and is not a button that starts it.
      for (const prefix of ["chosen-", ""]) {
        const offer = page.getByTestId(`button-start-${prefix}TPL-17`);
        await expect(offer.getByTestId(`state-${prefix}TPL-17`)).toHaveText(
          "Uses the template's own wording",
        );
        const buy = page.getByTestId(`link-buy-${prefix}TPL-16`);
        await expect(buy).toHaveAttribute("href", library("TPL-16"));
        await expect(buy.getByTestId(`state-${prefix}TPL-16`)).toHaveText("Buy the template first");
        await expect(buy).toContainText(GUIDED_SPECS_V1["TPL-16"].title);
        await expect(page.getByTestId(`button-start-${prefix}TPL-16`)).toHaveCount(0);
      }
      await expect(page.getByTestId("chosen-task").getByRole("link")).toHaveCount(1);
      await expect(page.getByTestId("chosen-task").getByRole("button")).toHaveCount(1);
      // In the full list, the invoice uses its template's wording too, and the service agreement is
      // to buy. Every other document starts with its questions, with no state of its own.
      await expect(page.getByTestId("state-TPL-01")).toHaveText("Uses the template's own wording");
      await expect(page.getByTestId("link-buy-TPL-13")).toHaveAttribute("href", library("TPL-13"));
      await expect(page.getByTestId("state-TPL-13")).toHaveText("Buy the template first");
      await expect(page.locator('[data-testid^="button-start-TPL-"]')).toHaveCount(
        GUIDED_TEMPLATE_IDS.length - 2,
      );
      await expect(page.locator('[data-testid^="state-"]')).toHaveCount(6);
      for (const id of GUIDED_TEMPLATE_IDS.filter(
        (id) => !["TPL-01", "TPL-13", "TPL-16", "TPL-17"].includes(id),
      ))
        await expect(page.getByTestId(`button-start-${id}`)).not.toContainText(/wording|Buy/);
      if (open === phone)
        assert.deepEqual(await phoneProblems(page, "the New document page, two to buy"), []);
      else assert.deepEqual((await wcagFailures(page)).failures, []);
      assert.deepEqual(started, []);
      assert.deepEqual(unknown, []);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  }
});

// EDT-005: "final export blocks mandatory omissions or requires a deliberately watermarked incomplete
// draft" (docs/architecture/finished-file.md).
test("a complete document's file panel offers the finished file, without the draft notice, and an incomplete or typed one says how its file is made instead", async () => {
  const complete = {
    ...document(3),
    title: GUIDED_SPECS_V1["TPL-01"].title,
    content: compileGuidedContent(everyAnswer(emptyGuidedData("TPL-01"), GUIDED_SPECS_V1["TPL-01"])),
  };
  const made = api.ListDocumentExportsResponse.parse(answers[`GET /v1/documents/${DOCUMENT}/exports`])[0]!;
  const asked: unknown[] = [];
  const finishing: Api = async (route, method, path, query) => {
    const reply = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "GET" && path === `/workspace/documents/${DOCUMENT}`)
      await reply(api.GetDocumentResponse.parse(complete));
    else if (method === "GET" && path === `/workspace/documents/${DOCUMENT}/revisions`)
      await reply(api.ListDocumentRevisionsResponse.parse([complete]));
    else if (method === "GET" && path === `/v1/documents/${DOCUMENT}/exports`)
      await reply(api.ListDocumentExportsResponse.parse(asked.length ? [{ ...made, finished: true }] : []));
    else if (method === "POST" && path === `/v1/documents/${DOCUMENT}/exports`) {
      asked.push(route.request().postDataJSON());
      await reply(api.CreateDocumentExportResponse.parse({ ...made, finished: true, status: "queued" }), 202);
    } else await answer(route, method, path, query);
  };
  {
    const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, finishing);
    try {
      await ready(page);
      const files = page.getByTestId("private-exports");
      await expect(files.getByTestId("finished-file")).toContainText(
        "Nothing is missing from the details Valo checks, so saved version 3 can be made as a finished file, without the draft notice.",
      );
      // The finished file needs no draft notice confirmed; the draft copy still does.
      await expect(files.getByTestId("button-draft-pdf")).toBeDisabled();
      await files.getByRole("button", { name: "Make the finished PDF file", exact: true }).click();
      await expect.poll(() => asked.length).toBe(1);
      assert.deepEqual(asked, [{ revisionId: complete.revisionId, format: "pdf", acknowledgeDraft: false }]);
      await expect(files.locator("li")).toContainText("Finished PDF · version 3");
      assert.deepEqual((await wcagFailures(page)).failures, []);
      assert.deepEqual(unknown, []);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  }
  // An invoice with its questions unanswered, and a document typed by hand: no finished file is offered.
  for (const [doc, says] of [
    [
      invoice(3),
      "Once nothing is missing from Still needed, you can make the finished file, without the draft notice.",
    ],
    [document(3), "A document typed by hand is made as a draft copy: no questions say what it must hold."],
  ] as const) {
    const { page, errors, close } = await desktop(
      `/workspace/documents/${DOCUMENT}`,
      except({
        [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(doc),
        [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([doc]),
      }),
    );
    try {
      await ready(page);
      const files = page.getByTestId("private-exports");
      await expect(files.getByTestId("text-finished-unavailable")).toHaveText(says);
      await expect(files.locator('[data-testid^="button-finished-"]')).toHaveCount(0);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  }
});

// AI-003: "Preserve supplied names and amounts; mark missing facts explicitly. Calculate totals
// deterministically in application code using decimal-safe arithmetic."
test("an amount is typed in naira and saved as the same amount in whole kobo; what is not an amount stays as typed and is refused; and a saved amount is shown and printed in naira", async () => {
  const sent: { title: string; content: { blocks: Parameters<typeof guidedDataFromBlocks>[0] } }[] = [];
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as (typeof sent)[number]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SaveDocumentResponse.parse({ ...invoice(3 + sent.length), ...sent.at(-1), id: DOCUMENT }),
        ),
      });
    } else await unanswered(route, method, path, query);
  };
  /** The unit price the page last saved, as the saved answers hold it. */
  const savedPrice = () => guidedDataFromBlocks(sent.at(-1)!.content.blocks)!.tables.items![0]!.unitPriceKobo;
  {
    const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
    try {
      await ready(page);
      const price = page.locator("#gt-items-0-unitPriceKobo");
      const reading = page.getByTestId("text-gt-items-0-unitPriceKobo-ngn");
      await expect(page.getByLabel("Unit price in naira, for the chosen quantity unit")).toHaveCount(1);
      await expect(reading).toHaveText("");

      // Naira, with or without separators and kobo: the same amount is saved in whole kobo.
      await price.fill("1,500.50");
      await expect(reading).toHaveText("Reads as ₦1,500.50");
      await expect(price).toHaveAttribute("aria-invalid", "false");
      await expect.poll(() => sent.length && savedPrice(), { timeout: 15_000 }).toBe("150050");
      // The box keeps what the customer typed.
      await expect(price).toHaveValue("1,500.50");

      // Not an amount: it stays as typed, is refused in words about naira, and is saved as typed.
      await price.fill("12.5x");
      await expect(price).toHaveAttribute("aria-invalid", "true");
      await expect(
        page.getByTestId("guided-fields").getByText("Enter an amount in naira, such as 1500 or 1500.50."),
      ).toHaveCount(1);
      await expect(reading).toHaveText("");
      await expect.poll(() => savedPrice(), { timeout: 15_000 }).toBe("12.5x");
      await expect(page.getByTestId("card-missing")).toContainText(
        "Goods, work and agreed charges, row 1: Unit price in naira, for the chosen quantity unit: Enter an amount in naira, such as 1500 or 1500.50.",
      );
      assert.doesNotMatch((await page.locator("main").innerText()).replace(/\s+/g, " "), /\bkobo\b/i);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }

  // A document saved with an amount: the box shows it in naira, and the document prints it with
  // the naira sign under the question's name, without the unit it is stored in.
  const data = emptyGuidedData("TPL-01");
  data.tables.items = [{ ...data.tables.items![0]!, unitPriceKobo: "150000" }];
  const priced = (revision: number) => ({ ...invoice(revision), content: compileGuidedContent(data) });
  const { page, errors, unknown, close } = await desktop(
    `/workspace/documents/${DOCUMENT}`,
    except({
      [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(priced(3)),
      [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([
        priced(3),
      ]),
    }),
  );
  try {
    await ready(page);
    await expect(page.locator("#gt-items-0-unitPriceKobo")).toHaveValue("1500");
    await expect(page.getByTestId("text-gt-items-0-unitPriceKobo-ngn")).toHaveText("Reads as ₦1,500.00");
    await page.getByRole("tab", { name: "Preview", exact: true }).click();
    const printed = page.getByTestId("preview-doc");
    await expect(printed).toContainText("Unit price, for the chosen quantity unit");
    await expect(printed).toContainText("₦1,500.00");
    assert.doesNotMatch(await printed.innerText(), /kobo|NGN/i);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// Some questions are asked only after a choice, such as a tax amount once the customer says they
// have one. When the choice is changed, their answers are kept but hidden, and the form says what
// that means for the document.
test("an answer hidden by a changed choice is said to be kept, not checked and not put in the document; the preview leaves it out; and changing the choice back shows it again", async () => {
  const data = emptyGuidedData("TPL-01");
  Object.assign(data.values, {
    taxMode: "supplied",
    taxLabel: "Synthetic levy label",
    taxAmountKobo: "75000",
    taxBasis: "Synthetic basis for the levy",
  });
  const taxed = (revision: number) => ({ ...invoice(revision), content: compileGuidedContent(data) });
  const sent: { title: string; content: { blocks: Parameters<typeof guidedDataFromBlocks>[0] } }[] = [];
  const opened = except({
    [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(taxed(3)),
    [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([taxed(3)]),
  });
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as (typeof sent)[number]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SaveDocumentResponse.parse({ ...taxed(3 + sent.length), ...sent.at(-1), id: DOCUMENT }),
        ),
      });
    } else await opened(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
  try {
    await ready(page);
    const hint = page.getByTestId("text-guided-hidden");
    const label = page.locator("#g-taxLabel");
    const printed = page.getByTestId("preview-doc");
    const tab = (name: string) => page.getByRole("tab", { name, exact: true });
    // With the choice made, its questions show their answers, the document prints them, and
    // nothing is said about hidden answers.
    await expect(label).toHaveValue("Synthetic levy label");
    await expect(hint).toHaveCount(0);
    await tab("Preview").click();
    await expect(printed).toContainText("Synthetic levy label");
    await expect(printed).toContainText("Synthetic basis for the levy");

    // The choice is changed: the three answers are hidden, and the form says what that means.
    await tab("Edit").click();
    await page.locator("#g-taxMode").selectOption("none");
    await expect(label).toHaveCount(0);
    await expect(hint).toHaveText(
      "3 earlier answers are kept but hidden, because a choice they depend on was changed. Hidden answers are not checked and are not put in the document. They are shown again if you change the choice back.",
    );
    // Kept: the saved document still holds them. Not put in the document: the preview does not.
    await expect
      .poll(() => sent.length && guidedDataFromBlocks(sent.at(-1)!.content.blocks)!.values.taxMode, {
        timeout: 15_000,
      })
      .toBe("none");
    assert.equal(guidedDataFromBlocks(sent.at(-1)!.content.blocks)!.values.taxLabel, "Synthetic levy label");
    await tab("Preview").click();
    await expect(printed).toContainText(GUIDED_SPECS_V1["TPL-01"].title);
    assert.doesNotMatch(await printed.innerText(), /Synthetic levy label|Synthetic basis for the levy/);

    // Changing the choice back shows them again, as they were.
    await tab("Edit").click();
    await page.locator("#g-taxMode").selectOption("supplied");
    await expect(label).toHaveValue("Synthetic levy label");
    await expect(hint).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

/** The project's words for a saved result, a version and the check, none of which the workspace's
 * screens show now. */
const OLD_WORKSPACE_WORDS = /assessment|\brev\b|\brevisions?\b|ruleset|questionnaire|snapshot|\bchecker\b/i;

// WRK-001: "Show profile, saved templates, drafts, purchases, assessment history, tasks and
// enquiries."
test("the saved results, the business profile, the tasks and the check's save panel say 'result' and 'version' in the customer's words", async () => {
  /** What a screen's own content reads, on one line. */
  const read = async (page: Page, within = "main") =>
    (await page.locator(within).innerText()).replace(/\s+/g, " ");
  const open = async (path: string, check: (page: Page) => Promise<void>, how: Api = answer) => {
    const { page, errors, unknown, close } = await desktop(path, how);
    try {
      await ready(page);
      await check(page);
      assert.deepEqual(errors, [], path);
      assert.deepEqual(unknown, [], path);
    } finally {
      await close();
    }
  };

  // The list of saved results: what each was worked out from, in words.
  await open("/workspace/assessments", async (page) => {
    await expect(page.locator("main h1")).toHaveText("Saved results");
    const row = page.getByTestId(`link-assessment-${ASSESSMENT}`);
    await expect(row).toContainText("18 Nov 2026, 10:00");
    await expect(row).toContainText("Rules as at 18 Nov 2026");
    await expect(row).toContainText("Rules version synthetic-ruleset");
    await expect(row).toContainText("From your profile, version 3");
    // The fixture's own name for its rules is left out: it happens to hold one of the old words.
    assert.doesNotMatch(
      (await read(page)).replace(assessment.result.rulesetVersion, ""),
      OLD_WORKSPACE_WORDS,
    );
  });

  // One saved result: its heading, where it came from, the way back and the comparison's words.
  await open(`/workspace/assessments/${ASSESSMENT}`, async (page) => {
    await expect(page.locator("main h1")).toHaveText("Result saved 18 Nov 2026, 10:00");
    await expect(page.getByTestId("text-result-origin")).toHaveText(
      "Worked out from your business profile, version 3.",
    );
    await expect(page.getByRole("link", { name: "All saved results" })).toHaveAttribute(
      "href",
      "/workspace/assessments",
    );
    await expect(page.getByLabel("Earlier result")).toContainText("No other saved results");
  });

  // The business profile: its version, the same words for not knowing as the check uses, and a
  // button that says what it does.
  await open("/workspace/profile", async (page) => {
    await expect(page.getByTestId("text-profile-revision")).toHaveText("Version 3");
    await expect(page.getByTestId("button-save-profile")).toHaveText("Save profile");
    // An abbreviation is spelt out where it is asked for, as the check spells it.
    await expect(page.getByTestId("select-registrationStatus")).toHaveAccessibleName(
      "Registration with the Corporate Affairs Commission (CAC)",
    );
    await expect(page.getByTestId("select-employees-mode").locator("option")).toHaveText([
      "I know the number",
      "I do not know",
      "Not answered",
      "Not applicable",
    ]);
    const shown = await read(page);
    assert.doesNotMatch(shown, OLD_WORKSPACE_WORDS);
    assert.doesNotMatch(shown, /\bUnknown\b|Not answered yet/);
    assert.match(shown, /Each save keeps a new version\. “I do not know” is always an acceptable answer\./);
  });

  // The tasks and the reminders.
  await open("/workspace/tasks", async (page) => {
    await expect(page.getByTestId(`card-task-${tasks[0]!.id}`)).toContainText(
      "Version 1 · saved 12 Nov 2026, 10:00",
    );
    assert.doesNotMatch(await read(page), OLD_WORKSPACE_WORDS);
  });
  await open("/workspace/reminders", async (page) => {
    assert.doesNotMatch(await read(page), /\brev\b|\brevisions?\b/i);
  });

  // The check's save panel, after a check worked out from the profile's answers.
  await open(
    "/workspace/checker",
    async (page) => {
      await page.getByTestId("button-prefill").click();
      await page.getByTestId("button-step-5").click();
      await page.getByTestId("button-run").click();
      const panel = page.getByTestId("panel-save");
      await expect(panel).toBeVisible();
      await expect(panel.locator(".eyebrow")).toHaveText("Save this result");
      await expect(panel).toContainText("With the answers I gave here");
      await expect(panel).toContainText("With my business profile, version 3");
      const save = page.getByTestId("button-save-assessment");
      await expect(save).toHaveText("Save this result");
      await expect(save).toBeDisabled();
      await panel
        .getByRole("checkbox", { name: "I agree to Valo storing this result privately in my workspace." })
        .check();
      await expect(save).toBeEnabled();
      await page.getByTestId("button-step-2").click();
      await page.getByTestId("select-state").selectOption("Oyo");
      await expect(save).toBeDisabled();
      await expect(page.getByTestId("button-copy-live-brief")).toBeDisabled();
      await expect(page.getByTestId("button-print-live-result")).toBeDisabled();
      assert.doesNotMatch(await read(page, '[data-testid="panel-save"]'), OLD_WORKSPACE_WORDS);
    },
    except({
      "POST /workspace/checker/preview": api.PreviewWorkspaceAssessmentResponse.parse(assessment.result),
    }),
  );
});

// RUL-004: "Return matched facts, requirement ID/version, jurisdiction, source references,
// confidence label and missing facts."
// CMP-003: "Represent federal, state/FCT and LGA requirements separately".
test("a saved result names what it was worked out from, where each requirement applies and which rule and version it is, and links the official sources", async () => {
  const { page, errors, unknown, close } = await desktop(`/workspace/assessments/${ASSESSMENT}`);
  try {
    await ready(page);
    const result = page.getByTestId("assessment-result");
    await expect(page.getByTestId("result-basis").locator("span")).toHaveText([
      "Rules as at 18 Nov 2026",
      "Rules version synthetic-ruleset",
      "1 result with a source",
      "Reference cccccccccccc",
    ]);
    const item = assessment.result.items[0]!;
    const card = page.getByTestId(`card-item-${item.ruleId}`);
    await expect(card).toContainText(`Federal · Version ${item.ruleVersion}`);
    await expect(card).toContainText("Why am I seeing this?");
    await expect(card).toContainText(item.reason);
    await expect(card).toContainText(`Next step: ${item.nextStep}`);
    // It sits under the label the rules gave it.
    await expect(page.getByRole("region", { name: item.label })).toContainText(item.title);
    await expect(result).toContainText("What Valo does not cover yet");
    await expect(result).toContainText("Official sources");
    await expect(result.getByRole("link", { name: "Synthetic official route" })).toHaveAttribute(
      "href",
      "https://example.test/route",
    );
    // The fixture's own names for its rules and its rule are left out: each happens to hold one of
    // the old words.
    const shown = (await result.innerText())
      .replace(/\s+/g, " ")
      .replaceAll(assessment.result.rulesetVersion, "")
      .replaceAll(item.title, "");
    assert.doesNotMatch(
      shown,
      /\bruleset\b|\bas of\b|\bhash\b|coverage unavailable|source-backed|\breleased\b|known coverage gaps|official routes/i,
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-005's acceptance: "never invent legal names, addresses or signatures".
test("'Make another like this' starts a new document with the saved one's details and its reference and dates left blank, opens it, and waits while there are unsaved changes", async () => {
  const ANOTHER = "00000000-0000-4000-8000-00000000d002";
  type Sent = {
    title: string;
    content: typeof content & { blocks: Parameters<typeof guidedDataFromBlocks>[0] };
  };
  const made: Sent[] = [];
  const saved: Sent[] = [];
  /** The document the page asked to be made, as the API would then hold it. */
  const another = () => ({ ...document(1), id: ANOTHER, ...made.at(-1)! });
  const making =
    (from: Api): Api =>
    async (route, method, path, query) => {
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (method === "POST" && path === "/workspace/documents") {
        made.push(route.request().postDataJSON() as Sent);
        return json(201, api.CreateDocumentResponse.parse(another()));
      }
      if (method === "GET" && path === `/workspace/documents/${ANOTHER}`)
        return json(200, api.GetDocumentResponse.parse(another()));
      if (method === "GET" && path === `/workspace/documents/${ANOTHER}/revisions`)
        return json(200, api.ListDocumentRevisionsResponse.parse([another()]));
      if (method === "GET" && path === `/v1/documents/${ANOTHER}/exports`) return json(200, []);
      if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
        saved.push(route.request().postDataJSON() as Sent);
        return json(200, api.SaveDocumentResponse.parse({ ...document(4), ...saved.at(-1)!, id: DOCUMENT }));
      }
      return from(route, method, path, query);
    };

  // A document with details of its own: the copy keeps them all but its reference and its dates.
  {
    const { page, errors, unknown, close } = await desktop(
      `/workspace/documents/${DOCUMENT}`,
      making(answer),
    );
    try {
      await ready(page);
      const card = page.getByTestId("card-make-another");
      const button = page.getByTestId("button-make-another");
      await expect(card).toContainText("Its reference and its dates are left blank for you to fill in.");
      await expect(button).toHaveText("Make another like this");
      await expect(button).toBeEnabled();

      // While a change is not saved, the copy waits, and says why.
      await page.getByTestId("input-title").fill("Synthetic invoice, changed");
      await expect(button).toBeDisabled();
      await expect(card).toContainText("Save your changes first.");
      await expect(page.getByTestId("status-save")).toContainText("Saved", { timeout: 15_000 });
      await expect(button).toBeEnabled();
      assert.equal(saved.length, 1);

      await button.click();
      await page.waitForURL(new RegExp(`/workspace/documents/${ANOTHER}$`));
      assert.equal(made.length, 1);
      const sent = made[0]!;
      // It is made from what was last saved, title included.
      assert.equal(sent.title, "Synthetic invoice, changed");
      assert.deepEqual(sent.content.fields, {
        ...content.fields,
        documentNumber: "",
        issueDate: "",
        dueDate: "",
      });
      assert.deepEqual(sent.content.blocks, content.blocks);
      assert.deepEqual(sent.content.financialInput, content.financialInput);
      // The new document opens, and names what it still needs.
      await expect(page.getByTestId("input-title")).toHaveValue("Synthetic invoice, changed");
      await expect(page.getByTestId("status-save")).toHaveText("Saved · version 1");
      await expect(page.getByTestId("card-missing").locator("li")).toHaveText([
        "Reference number",
        "Issue date",
        "Due date",
      ]);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }

  // An invoice made from questions: the answers are kept, its reference and its dates are not.
  const data = emptyGuidedData("TPL-01");
  Object.assign(data.values, {
    issuerName: "Synthetic Trading Ltd",
    recipientName: "Synthetic Customer Enterprises",
    documentNumber: "INV-0007",
    issueDate: "2026-11-18",
    dueDate: "2026-12-02",
  });
  const answeredInvoice = (revision: number) => ({
    ...invoice(revision),
    content: compileGuidedContent(data),
  });
  const { page, errors, unknown, close } = await desktop(
    `/workspace/documents/${DOCUMENT}`,
    making(
      except({
        [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(answeredInvoice(3)),
        [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([
          answeredInvoice(3),
        ]),
      }),
    ),
  );
  try {
    await ready(page);
    await page.getByTestId("button-make-another").click();
    await page.waitForURL(new RegExp(`/workspace/documents/${ANOTHER}$`));
    assert.equal(made.length, 2);
    const answers = guidedDataFromBlocks(made[1]!.content.blocks)!.values;
    assert.equal(answers.issuerName, "Synthetic Trading Ltd");
    assert.equal(answers.recipientName, "Synthetic Customer Enterprises");
    assert.equal(answers.documentNumber, "");
    assert.equal(answers.issueDate, "");
    assert.equal(answers.dueDate, "");
    await expect(page.locator("#g-issuerName")).toHaveValue("Synthetic Trading Ltd");
    await expect(page.locator("#g-documentNumber")).toHaveValue("");
    await expect(page.getByTestId("mark-needed-g-documentNumber")).toHaveText("Still needed");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// The details of the customer's earlier documents are offered for reuse and filled in only when
// chosen: a sender's details into the sender's questions, a repeat customer's into the customer's.
test("an invoice started from its questions offers the sender and customer details of earlier documents: the chosen sender fills the sender's questions and says so, the chosen customer fills the customer's, and the save sends them as the invoice's answers", async () => {
  const spec = GUIDED_SPECS_V1["TPL-01"];
  const named = (...ids: string[]) => ids.map((id) => spec.fields.find((f) => f.id === id)!.label).join(", ");
  /** An earlier invoice made from its questions, saved with these answers. */
  const earlier = (n: number, title: string, values: Record<string, string>) => {
    const data = emptyGuidedData("TPL-01");
    Object.assign(data.values, values);
    return {
      ...invoice(2),
      id: `00000000-0000-4000-8000-00000000d00${n}`,
      revisionId: `00000000-0000-4000-8000-00000000f1${n}0`,
      title,
      content: compileGuidedContent(data),
    };
  };
  const first = earlier(3, "Synthetic invoice for Synthetic Customer Enterprises", {
    issuerName: "Synthetic Trading Ltd",
    issuerAddress: "14 Synthetic Way, Ikeja, Lagos",
    paymentInstructions: "Bank transfer to Synthetic Bank, 0000000000",
    recipientName: "Synthetic Customer Enterprises",
    recipientAddress: "9 Sample Crescent, Yaba, Lagos",
    documentNumber: "INV-0005",
  });
  const second = earlier(4, "Synthetic invoice for Beta Logistics", {
    issuerName: "Synthetic Studio Ltd",
    issuerAddress: "2 Example Close, Lekki, Lagos",
    paymentInstructions: "Bank transfer to Synthetic Bank, 1111111111",
    recipientName: "Beta Logistics Ltd",
    recipientAddress: "5 Fixture Road, Apapa, Lagos",
    documentNumber: "INV-0006",
  });
  // No sender's details, and the first one's customer again, written in capitals.
  const third = earlier(5, "Synthetic invoice with no sender", {
    recipientName: "SYNTHETIC CUSTOMER ENTERPRISES",
    recipientAddress: "9 Sample Crescent, Yaba, Lagos",
  });
  type Sent = { title: string; content: { blocks: Parameters<typeof guidedDataFromBlocks>[0] } };
  const sent: Sent[] = [];
  const stubs = except({
    [`GET /workspace/documents`]: api.ListDocumentsResponse.parse([invoice(3), first, second, third]),
    [`GET /workspace/documents/${DOCUMENT}`]: api.GetDocumentResponse.parse(invoice(3)),
    [`GET /workspace/documents/${DOCUMENT}/revisions`]: api.ListDocumentRevisionsResponse.parse([
      invoice(3),
      invoice(2),
    ]),
  });
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as Sent);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SaveDocumentResponse.parse({ ...invoice(3 + sent.length), ...sent.at(-1), id: DOCUMENT }),
        ),
      });
    } else await stubs(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
  try {
    await ready(page);
    const bar = page.getByTestId("bar-reuse-issuer"),
      senders = page.getByTestId("select-reuse-issuer"),
      customers = page.getByTestId("select-reuse-customer"),
      notice = page.getByTestId("status-reuse-issuer");
    await expect(bar).toContainText("Reuse saved details");
    await expect(bar).toContainText(
      "Fill your sender details or a repeat customer from earlier documents without retyping. References, dates, and amounts stay untouched.",
    );
    // Each earlier document with a sender's details is offered by its title, the first chosen; one
    // with none is not offered. A repeat customer is offered once, with the first line of the address.
    await expect(senders.locator("option")).toHaveText([first.title, second.title]);
    await expect(senders).toHaveValue(first.id);
    await expect(page.getByTestId("bar-reuse-customer")).toBeVisible();
    await expect(customers.locator("option")).toHaveText([
      "Synthetic Customer Enterprises — 9 Sample Crescent, Yaba, Lagos",
      "Beta Logistics Ltd — 5 Fixture Road, Apapa, Lagos",
    ]);
    // Nothing is filled until the customer asks.
    await expect(page.locator("#g-issuerName")).toHaveValue("");
    await expect(page.locator("#g-recipientName")).toHaveValue("");
    await expect(notice).toHaveCount(0);

    // The chosen sender fills the sender's questions and no other, and the bar says what it filled.
    await senders.selectOption({ label: second.title });
    await expect(senders).toHaveValue(second.id);
    await page.getByTestId("button-apply-reuse-issuer").click();
    await expect(page.locator("#g-issuerName")).toHaveValue("Synthetic Studio Ltd");
    await expect(page.locator("#g-issuerAddress")).toHaveValue("2 Example Close, Lekki, Lagos");
    await expect(page.locator("#g-paymentInstructions")).toHaveValue(
      "Bank transfer to Synthetic Bank, 1111111111",
    );
    await expect(page.locator("#g-recipientName")).toHaveValue("");
    await expect(page.locator("#g-documentNumber")).toHaveValue("");
    await expect(notice).toHaveText(
      `Filled ${named("issuerName", "issuerAddress", "paymentInstructions")} from "${second.title}". Review these details before downloading.`,
    );

    // The chosen customer fills the customer's questions, and the sender's stay as they were.
    await customers.selectOption({ label: "Beta Logistics Ltd — 5 Fixture Road, Apapa, Lagos" });
    await page.getByTestId("button-apply-reuse-customer").click();
    await expect(page.locator("#g-recipientName")).toHaveValue("Beta Logistics Ltd");
    await expect(page.locator("#g-recipientAddress")).toHaveValue("5 Fixture Road, Apapa, Lagos");
    await expect(page.locator("#g-issuerName")).toHaveValue("Synthetic Studio Ltd");
    await expect(notice).toHaveText(
      `Filled ${named("recipientName", "recipientAddress")} for "Beta Logistics Ltd". Review before downloading.`,
    );

    // The save sends them as the invoice's own answers; its reference and its dates stay empty.
    const answered = (): Record<string, string> =>
      sent.length ? guidedDataFromBlocks(sent.at(-1)!.content.blocks)!.values : {};
    await expect.poll(() => answered().recipientName, { timeout: 15_000 }).toBe("Beta Logistics Ltd");
    await expect(page.getByTestId("status-save")).toHaveText(`Saved · version ${3 + sent.length}`);
    const values = answered();
    assert.deepEqual(
      Object.fromEntries(
        [
          "issuerName",
          "issuerAddress",
          "paymentInstructions",
          "recipientName",
          "recipientAddress",
          "documentNumber",
          "issueDate",
          "dueDate",
        ].map((id) => [id, values[id]]),
      ),
      {
        issuerName: "Synthetic Studio Ltd",
        issuerAddress: "2 Example Close, Lekki, Lagos",
        paymentInstructions: "Bank transfer to Synthetic Bank, 1111111111",
        recipientName: "Beta Logistics Ltd",
        recipientAddress: "5 Fixture Road, Apapa, Lagos",
        documentNumber: "",
        issueDate: "",
        dueDate: "",
      },
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// WEB-001: "both journeys are reachable within one deliberate action from the hero and mobile menu."
test("a visitor who is already signed in is sent on from sign-up and sign-in: to the New document page for what they chose, otherwise to their workspace", async () => {
  for (const [address, lands] of [
    ["/sign-up?start=document", "/workspace/documents/new"],
    ["/sign-up?start=invoice", "/workspace/documents/new?start=invoice"],
    ["/sign-in?start=hire", "/workspace/documents/new?start=hire"],
    ["/sign-up", "/workspace"],
    ["/sign-in", "/workspace"],
    // A choice the site does not offer leads nowhere of its own.
    ["/sign-up?start=%2Fstaff", "/workspace"],
    ["/sign-in?start=https%3A%2F%2Fexample.test%2F", "/workspace"],
  ] as const) {
    const { page, errors, close } = await desktop(address);
    try {
      await page.waitForURL((url) => url.pathname + url.search === lands, { timeout: 15_000 });
      await ready(page);
      if (lands.includes("start=invoice"))
        await expect(page.getByTestId("chosen-task").locator("h2")).toHaveText("Send an invoice");
      assert.deepEqual(errors, [], address);
    } finally {
      await close();
    }
  }
});

// The redesign's word list (docs/architecture/frontend-redesign.md, "Words").
test("no signed-in customer screen shows one of the project's own words that the word list replaced", async () => {
  const problems: string[] = [];
  for (const screen of SIGNED_IN.filter((s) => !s.path.startsWith("/staff"))) {
    const { page, close } = await desktop(screen.path);
    try {
      await ready(page);
      for (const found of oldWordsIn(await page.locator("main").innerText()))
        problems.push(`${screen.path}: ${found}`);
    } finally {
      await close();
    }
  }
  assert.deepEqual(problems, []);
});

// NFR-009: "No silent draft loss". Before anything the customer entered is discarded, the app asks,
// in a dialog of its own whose first button keeps everything.
test("before the editor or the tasks screen discards what the customer entered, it asks in its own dialog; keeping changes nothing, and going ahead does what its button says", async () => {
  const sent: { expectedRevision: number; title: string }[] = [];
  const saving: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      sent.push(route.request().postDataJSON() as (typeof sent)[number]);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.SaveDocumentResponse.parse(document(4))),
      });
    } else await answer(route, method, path, query);
  };
  {
    const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, saving);
    try {
      await ready(page);
      const dialog = page.getByTestId("dialog-confirm");
      const price = page.getByTestId("input-doc-price-0");
      await expect(price).toHaveValue("1500");
      // An amount typed and not applied is something the editor would discard.
      await price.fill("250");
      await expect(page.getByTestId("status-financial-unsaved")).toBeVisible();
      // With nothing to undo, the keyboard's undo asks nothing. Had it asked, its dialog would
      // shut out the click that follows.
      await price.blur();
      await page.keyboard.press("Control+z");

      // Reset: the dialog names what is lost; Escape keeps it.
      await page.getByTestId("button-reset-financial").click();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("h2")).toHaveText("Discard the amounts you have not applied?");
      await expect(dialog.getByTestId("button-keep")).toHaveText("Keep them");
      await expect(dialog.getByTestId("button-keep")).toBeFocused();
      await expect(dialog.getByTestId("button-confirm")).toHaveText("Discard them");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(price).toHaveValue("250");

      // Restore: keeping leaves the typed amount and asks the API for nothing.
      await page.getByTestId("button-restore-2").click();
      await expect(dialog.locator("h2")).toHaveText("Restore version 2?");
      await expect(dialog).toContainText("Restoring version 2 replaces them.");
      await dialog.getByTestId("button-keep").click();
      await expect(dialog).toBeHidden();
      await expect(price).toHaveValue("250");
      assert.equal(sent.length, 0);
      // Going ahead restores it: version 2 is saved over the version that was open.
      await page.getByTestId("button-restore-2").click();
      await expect(dialog.getByTestId("button-confirm")).toHaveText("Replace them with version 2");
      await dialog.getByTestId("button-confirm").click();
      await expect(dialog).toBeHidden();
      await expect(page.getByTestId("status-save")).toHaveText("Saved · version 4");
      await expect(price).toHaveValue("1500");
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.expectedRevision, 3);
      assert.equal(sent[0]!.title, document(2).title);

      // Reset again, and this time go ahead: the amount goes back, with no request.
      await price.fill("300");
      await page.getByTestId("button-reset-financial").click();
      await dialog.getByTestId("button-confirm").click();
      await expect(price).toHaveValue("1500");
      await expect(page.getByTestId("status-financial-unsaved")).toHaveCount(0);
      assert.equal(sent.length, 1);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }

  // The tasks screen: a task being edited is not thrown away by choosing another view.
  const { page, errors, unknown, close } = await desktop("/workspace/tasks");
  try {
    await ready(page);
    const dialog = page.getByTestId("dialog-confirm");
    const first = tasks[0]!.id;
    await page.getByTestId(`button-edit-${first}`).click();
    await expect(page.getByTestId(`card-task-${first}`)).toContainText("Editing version 1");
    await page.getByTestId("tab-all").click();
    await expect(dialog.locator("h2")).toHaveText("Leave your task edits?");
    await expect(dialog.getByTestId("button-keep")).toHaveText("Stay and save them");
    await expect(dialog.getByTestId("button-keep")).toBeFocused();
    await dialog.getByTestId("button-keep").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId(`card-task-${first}`)).toContainText("Editing version 1");
    await expect(page.getByTestId("tab-open")).toHaveAttribute("aria-pressed", "true");
    // Going ahead leaves the edit and shows the view asked for.
    await page.getByTestId("tab-all").click();
    await dialog.getByTestId("button-confirm").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("tab-all")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId(`card-task-${first}`)).not.toContainText("Editing version 1");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// The server refuses a change to a task that was changed somewhere else after it was opened. The
// tasks screen says so itself, in the three places it can happen, and keeps what was typed.
test("when a task was changed somewhere else, the tasks screen says so in plain words for a change of status, an archive and a save, and keeps what was typed", async () => {
  const first = tasks[0]!.id;
  const refusing: Api = async (route, method, path, query) => {
    if ((method === "PATCH" || method === "DELETE") && path === `/workspace/tasks/${first}`)
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          error:
            "This task was changed somewhere else after you opened it. Your unsaved notes were not overwritten.",
          currentRevision: 2,
        }),
      });
    else await answer(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop("/workspace/tasks", refusing);
  try {
    await ready(page);
    const card = page.getByTestId(`card-task-${first}`);
    // A change of status.
    await page.getByTestId(`select-state-${first}`).selectOption("in_progress");
    await expect(card.getByRole("alert")).toHaveText(
      "This task was changed somewhere else. The list now shows its newest version. Try again.",
    );
    // An archive.
    await page.getByTestId(`button-archive-${first}`).click();
    await page.getByTestId(`button-confirm-archive-${first}`).click();
    await expect(card.getByRole("alert").last()).toHaveText(
      "This task was changed somewhere else. The list now shows its newest version. Archive it again if you still want to.",
    );
    // A save of edits: what was typed stays in the form.
    await page.getByTestId(`button-edit-${first}`).click();
    const notes = page.getByTestId(`input-edit-${first}-notes`);
    await notes.fill("Synthetic notes typed before the save was refused");
    await page.getByTestId(`button-edit-${first}-submit`).click();
    await expect(card).toContainText("This task was changed somewhere else");
    await expect(card).toContainText("What you typed is still in the form below.");
    await expect(notes).toHaveValue("Synthetic notes typed before the save was refused");
    const said = await card.innerText();
    assert.deepEqual(oldWordsIn(said), []);
    assert.doesNotMatch(said, /elsewhere|refreshed/);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// The browser's own box stopped the page while it asked. The app's dialog does not, so the editor
// holds its autosave and the keyboard's save and undo while a question is open: otherwise a save
// could be on its way when the customer chose, and the choice would do nothing.
test("while the editor asks, nothing is saved underneath the question, and the answer starts the autosave again", async () => {
  const sent: { expectedRevision: number; title: string }[] = [];
  let release = () => {};
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holding: Api = async (route, method, path, query) => {
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      const body = route.request().postDataJSON() as (typeof sent)[number];
      const version = 3 + sent.push(body);
      // The first save stays on its way until the test lets it finish.
      if (version === 4) await first;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.SaveDocumentResponse.parse({ ...document(version), title: body.title })),
      });
    } else await answer(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, holding);
  try {
    await ready(page);
    const dialog = page.getByTestId("dialog-confirm");
    // The newest saved version, as the download panel names it. The save indicator cannot show it
    // here: it reads "Unsaved changes" for as long as an amount is typed and not applied.
    const saved = page.getByTestId("private-exports");
    const price = page.getByTestId("input-doc-price-0");
    // A save is on its way, and more is typed before it finishes.
    await page.getByTestId("input-title").fill("Synthetic invoice, first change");
    await expect.poll(() => sent.length).toBe(1);
    await page.getByTestId("input-title").fill("Synthetic invoice, second change");
    await price.fill("250");
    await page.getByTestId("button-reset-financial").click();
    await expect(dialog.locator("h2")).toHaveText("Discard the amounts you have not applied?");
    // The first save finishes underneath the question, which leaves the second change waiting.
    release();
    await expect(saved).toContainText("Saved version 4");
    // While the question is open the autosave does not save it, and the keyboard neither saves nor
    // undoes. The wait is longer than the autosave's.
    await page.keyboard.press("Control+s");
    await page.keyboard.press("Control+z");
    await page.waitForTimeout(2200);
    assert.equal(sent.length, 1);
    await expect(saved).toContainText("Saved version 4");
    await expect(dialog.locator("h2")).toHaveText("Discard the amounts you have not applied?");
    await expect(page.getByTestId("input-title")).toHaveValue("Synthetic invoice, second change");
    await expect(page.getByTestId("status-financial-unsaved")).toBeVisible();
    // Keeping answers the question. The change that waited is then saved, and the amount that was
    // typed is still there, not applied.
    await dialog.getByTestId("button-keep").click();
    await expect(saved).toContainText("Saved version 5");
    assert.equal(sent.length, 2);
    assert.equal(sent[1]!.title, "Synthetic invoice, second change");
    assert.equal(sent[1]!.expectedRevision, 4);
    await expect(price).toHaveValue("250");
    await expect(page.getByTestId("status-financial-unsaved")).toBeVisible();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// NFR-009: "No silent draft loss". The browser's Back button leaves a screen as a link does, so a
// screen with something unsaved on it asks first. The router hears of the move only if the screen
// lets it go.
test("the browser's Back button does not take unsaved work away: the screen asks first, staying keeps what was typed, and leaving goes where Back was going", async () => {
  {
    const sent: { content: { financialInput: { lines: { unitPriceKobo: string }[] } } }[] = [];
    const saving: Api = async (route, method, path, query) => {
      if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
        sent.push(route.request().postDataJSON() as (typeof sent)[number]);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(api.SaveDocumentResponse.parse(document(4))),
        });
      } else await answer(route, method, path, query);
    };
    const { page, errors, unknown, close } = await desktop("/workspace/documents", saving);
    try {
      await ready(page);
      const link = page.getByTestId(`link-doc-${DOCUMENT}`);
      const editor = new RegExp(`/workspace/documents/${DOCUMENT}$`);
      const price = page.getByTestId("input-doc-price-0");
      const question = page.getByTestId("dialog-confirm");
      const stay = page.getByTestId("button-stay-editor");
      await link.click();
      await expect(price).toHaveValue("1500");
      // With nothing unsaved, Back goes back.
      await page.goBack();
      await expect(link).toBeVisible();
      assert.equal(new URL(page.url()).pathname, "/workspace/documents");
      await link.click();
      // An amount typed and not applied is unsaved. Back asks, and the editor is still there.
      await price.fill("250");
      await page.goBack();
      await expect(stay).toBeVisible();
      assert.match(page.url(), editor);
      await stay.click();
      await expect(stay).toBeHidden();
      await expect(price).toHaveValue("250");
      // Leaving asks about everything unsaved, so a question of the editor's own that is still
      // open is answered by keeping.
      await page.getByTestId("button-reset-financial").click();
      await expect(question).toBeVisible();
      await page.goBack();
      await expect(stay).toBeVisible();
      await expect(question).toBeHidden();
      await stay.click();
      await expect(stay).toBeHidden();
      await expect(price).toHaveValue("250");
      await expect(page.getByTestId("status-financial-unsaved")).toBeVisible();
      // Choosing to leave goes where Back was going, and nothing is sent.
      await page.goBack();
      await page.getByTestId("button-discard-leave").click();
      await expect(link).toBeVisible();
      assert.equal(new URL(page.url()).pathname, "/workspace/documents");
      assert.equal(sent.length, 0);
      // "Save and leave" does both, even when a question of the editor's own was open as Back was
      // pressed: the amount is applied and saved, and then the editor is left.
      await link.click();
      await price.fill("250");
      await page.getByTestId("button-reset-financial").click();
      await expect(question).toBeVisible();
      await page.goBack();
      await page.getByTestId("button-save-leave").click();
      await expect(link).toBeVisible();
      assert.equal(new URL(page.url()).pathname, "/workspace/documents");
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.content.financialInput.lines[0]!.unitPriceKobo, "25000");
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }

  // The business profile and the tasks use the same guard.
  {
    const { page, errors, unknown, close } = await desktop("/workspace");
    try {
      await ready(page);
      await page.getByTestId("link-edit-profile").click();
      const name = page.getByTestId("input-business-name");
      await name.fill("Synthetic Trading Ltd, changed");
      await page.goBack();
      const stay = page.getByTestId("button-stay-editor");
      await expect(stay).toBeVisible();
      assert.equal(new URL(page.url()).pathname, "/workspace/profile");
      await stay.click();
      await expect(stay).toBeHidden();
      await expect(name).toHaveValue("Synthetic Trading Ltd, changed");
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }
  const { page, errors, unknown, close } = await desktop("/workspace");
  try {
    await ready(page);
    await page.locator('header nav a[href="/workspace/tasks"]').click();
    const first = tasks[0]!.id;
    const card = page.getByTestId(`card-task-${first}`);
    const question = page.getByTestId("dialog-confirm");
    const stay = page.getByTestId("button-stay-editor");
    await page.getByTestId(`button-edit-${first}`).click();
    await expect(card).toContainText("Editing version 1");
    // The screen's own question about the view, still open, is answered by staying.
    await page.getByTestId("tab-all").click();
    await expect(question.locator("h2")).toHaveText("Leave your task edits?");
    await page.goBack();
    await expect(stay).toBeVisible();
    await expect(question).toBeHidden();
    assert.equal(new URL(page.url()).pathname, "/workspace/tasks");
    await stay.click();
    await expect(stay).toBeHidden();
    await expect(card).toContainText("Editing version 1");
    await expect(page.getByTestId("tab-open")).toHaveAttribute("aria-pressed", "true");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// WRK-003: "Offer opt-in email reminders using Africa/Lagos scheduling, configurable offsets and a
// delivery log." The screen says these in the customer's words, and never calls a message the
// email service accepted "sent" or "delivered".
test("the reminders screen says in plain words whether emails are being sent and what has happened to each reminder", async () => {
  const reminder = (n: number, fields: Record<string, unknown>) => ({
    id: `00000000-0000-4000-8000-00000000c10${n}`,
    taskId: tasks[0]!.id,
    scheduledAt: at(25),
    status: "held",
    attempts: 0,
    nextAttemptAt: null,
    lastAttemptAt: null,
    reason: null,
    deliveredAt: null,
    delivery: null,
    deliveryAt: null,
    ...fields,
  });
  const records = api.ListRemindersResponse.parse([
    reminder(1, { reason: "EMAIL_PROVIDER_NOT_CONFIGURED", nextAttemptAt: at(26) }),
    reminder(2, { status: "sent", scheduledAt: at(20), attempts: 1, lastAttemptAt: at(20) }),
    reminder(3, {
      status: "failed",
      reason: "EMAIL_ATTEMPT_LIMIT_REACHED",
      scheduledAt: at(21),
      attempts: 5,
      lastAttemptAt: at(21),
    }),
    reminder(4, {
      status: "cancelled",
      reason: "TASK_ARCHIVED",
      taskId: "00000000-0000-4000-8000-00000000ffff",
      scheduledAt: at(22),
    }),
    reminder(5, {
      status: "failed",
      reason: "EMAIL_ACCEPTANCE_UNCONFIRMED",
      scheduledAt: at(23),
      attempts: 2,
      lastAttemptAt: at(23),
      nextAttemptAt: at(24),
    }),
    // What the email service reported about two reminders it had accepted.
    reminder(6, {
      status: "sent",
      scheduledAt: at(19),
      attempts: 1,
      lastAttemptAt: at(19),
      deliveredAt: at(19),
      delivery: "delivered",
      deliveryAt: at(19),
    }),
    reminder(7, {
      status: "sent",
      scheduledAt: at(18),
      attempts: 1,
      lastAttemptAt: at(18),
      delivery: "bounced",
      deliveryAt: at(18),
    }),
    // One that was never handed to the email service: Valo had stopped emailing its address.
    reminder(8, { status: "cancelled", reason: "EMAIL_ADDRESS_SUPPRESSED", scheduledAt: at(17) }),
  ]);
  const preferences = (deliveryAvailable: boolean) =>
    api.GetReminderPreferencesResponse.parse({
      enabled: true,
      offsets: [7, 1],
      revision: 1,
      timezone: "Africa/Lagos",
      deliveryAvailable,
      deliveryBlocker: "Synthetic test fixture: a note for operators.",
    });
  const row = (page: Page, n: number) => page.getByTestId(`row-reminder-${records[n - 1]!.id}`);
  {
    const { page, errors, unknown, close } = await desktop(
      "/workspace/reminders",
      except({
        "GET /workspace/reminders": records,
        "GET /workspace/reminder-preferences": preferences(false),
      }),
    );
    try {
      await ready(page);
      // Off unless turned on, and only for a date the customer confirmed.
      await expect(page.locator("main")).toContainText(
        "Reminders are off unless you turn them on. They apply only to tasks with a due date you have confirmed.",
      );
      await expect(page.getByRole("switch")).toHaveAccessibleName(
        /^Send email reminders before a task is due/,
      );
      await expect(page.locator("main")).toContainText("Each reminder is planned for 09:00, Lagos time.");
      // Whether emails are being sent at all, said once and plainly.
      await expect(page.getByTestId("status-delivery")).toHaveText(
        "Reminder emails are not being sent yet" +
          "You can save your choices now. Nothing is sent, and each reminder stays on hold, until sending is switched on.",
      );

      // On hold because nothing is sent yet.
      await expect(row(page, 1)).toContainText("Synthetic task 1");
      await expect(row(page, 1)).toContainText("Planned for 25 Nov 2026, 10:00");
      await expect(row(page, 1)).toContainText(
        "Reminder emails are not being sent yet. Your task and your preferences are saved.",
      );
      await expect(row(page, 1)).toContainText(
        "Valo looks at this again after 26 Nov 2026, 10:00, if reminders are still on.",
      );
      await expect(row(page, 1).locator(".pill")).toHaveText("On hold");
      // The email service took the message. That is not called sent, or delivered.
      await expect(row(page, 2).locator(".pill")).toHaveText("Accepted by email service");
      await expect(row(page, 2)).toContainText(
        "The email service accepted this message. That does not show it reached your inbox.",
      );
      await expect(row(page, 2)).toContainText("Tried once. Last tried 20 Nov 2026, 10:00.");
      assert.doesNotMatch(await row(page, 2).innerText(), /delivered|\bsent\b/i);
      // Five tries and no more: the customer cannot clear this alone, so the way to report it is here.
      await expect(row(page, 3).locator(".pill")).toHaveText("Not confirmed");
      await expect(row(page, 3)).toContainText(
        "Valo tried five times and stopped. Your task and its due date have not changed.",
      );
      await expect(row(page, 3)).toContainText("Tried 5 times. Last tried 21 Nov 2026, 10:00.");
      await expect(row(page, 3).getByRole("link", { name: "Report a problem" })).toHaveAttribute(
        "href",
        "/support",
      );
      // A cancelled reminder of a task that is no longer listed.
      await expect(row(page, 4).locator(".pill")).toHaveText("Cancelled");
      await expect(row(page, 4)).toContainText("A task no longer in your list");
      await expect(row(page, 4)).toContainText("The task was archived.");
      await expect(row(page, 4).getByRole("link")).toHaveCount(0);
      // Not confirmed, and to be tried again.
      await expect(row(page, 5)).toContainText(
        "The email service did not confirm that it accepted this message. If Valo tries again, it asks for this same message to be sent, not a second one.",
      );
      await expect(row(page, 5)).toContainText(
        "Tried 2 times. Last tried 23 Nov 2026, 10:00.Valo tries again after 24 Nov 2026, 10:00, if reminders are still on.",
      );
      // The email service reported a delivery. Only then is a reminder called delivered, and the row says
      // who says so and what Valo cannot see.
      await expect(row(page, 6).locator(".pill")).toHaveText("Delivered");
      await expect(row(page, 6)).toContainText(
        "The email service reports that this message was delivered. Valo cannot see whether it was opened, or which folder it went to.",
      );
      await expect(row(page, 6)).toContainText("The email service reported this on 19 Nov 2026, 10:00.");
      // One that came back says the address may be wrong. Valo's staff cannot clear that, so no report is offered.
      await expect(row(page, 7).locator(".pill")).toHaveText("Not delivered");
      await expect(row(page, 7)).toContainText(
        "The email service reports that this message came back: the address did not take it. The email address may be wrong or no longer in use.",
      );
      await expect(row(page, 7)).toContainText("The email service reported this on 18 Nov 2026, 10:00.");
      await expect(row(page, 7).getByRole("link", { name: "Report a problem" })).toHaveCount(0);
      // Valo had stopped emailing the address, so the email service was never asked. The row says why, and
      // that the task is safe. Only Valo's staff can look at that, so the way to report it is here. It
      // was not a try, and the row does not count one.
      await expect(row(page, 8).locator(".pill")).toHaveText("Cancelled");
      await expect(row(page, 8)).toContainText(
        "Valo has stopped emailing the address this reminder was for: an earlier email to it came back, or was marked as spam. This reminder will not be sent. Your task is saved.",
      );
      await expect(row(page, 8).getByRole("link", { name: "Report a problem" })).toHaveAttribute(
        "href",
        "/support",
      );
      assert.doesNotMatch(await row(page, 8).innerText(), /Tried|tries again/);
      // No reminder but those two is called delivered or not delivered.
      for (const n of [1, 2, 3, 4, 5, 8])
        assert.doesNotMatch(await row(page, n).innerText(), /delivered/i, `reminder ${n}`);

      // None of the system's own words, and no note written for operators.
      const shown = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      assert.doesNotMatch(
        shown,
        /provider|dispatch|\bserver\b|opt-in|Africa\/Lagos|operators|development|[A-Z]{3,}_[A-Z]/i,
      );
      assert.deepEqual((await wcagFailures(page)).failures, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }

  // Where a test email can be sent, the screen says that it is a test, and to whom.
  const { page, errors, unknown, close } = await phone(
    "/workspace/reminders",
    except({
      "GET /workspace/reminders": records,
      "GET /workspace/reminder-preferences": preferences(true),
    }),
  );
  try {
    await ready(page);
    await expect(page.getByTestId("status-delivery")).toHaveText(
      "Test emails only" + "Test reminders go only to the workspace owner's verified email address.",
    );
    assert.deepEqual(await phoneProblems(page, "the reminders, with five in the log"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// SRV-002: "the user sees “Enquiry received”, not “Appointment booked”". The receipt and the
// customer's own requests say what has happened, and what has not, in words a customer is not asked
// to learn.
test("a saved request reads 'Enquiry received' with what has not happened, and the customer's own requests read in plain words", async () => {
  const CASE = "00000000-0000-4000-8000-0000000051a1";
  const request = {
    id: CASE,
    sourceKind: "workspace",
    reference: "VALO-SUP-SYNTHETIC-1",
    category: "support",
    status: "awaiting_customer",
    version: 4,
    updatedAt: at(19),
  };
  const sent: unknown[] = [];
  const how: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/support") {
      sent.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.CreateSupportTicketResponse.parse({
            reference: "VALO-SUP-SYNTHETIC-2",
            message: "Synthetic test fixture: a note in the server's own words.",
            dispatchStatus: "awaiting_staff",
          }),
        ),
      });
    } else
      await except({
        "GET /workspace/support-cases": api.ListCustomerSupportCasesResponse.parse({
          cases: [request],
          page: 1,
          pageSize: 25,
          hasMore: false,
          notice: "Synthetic test fixture: a note in the server's own words.",
        }),
        [`GET /workspace/support-cases/${CASE}`]: api.GetCustomerSupportCaseResponse.parse({
          case: {
            ...request,
            scope: "Synthetic request: the download did not start.",
            contactEmail: "synthetic-accessibility@example.test",
            sharingConsent: false,
            createdAt: at(18),
          },
          messages: [
            {
              id: "00000000-0000-4000-8000-0000000051b1",
              body: "Synthetic reply from staff.",
              createdAt: at(19),
              authorKind: "staff",
              visibility: "customer",
            },
            {
              id: "00000000-0000-4000-8000-0000000051b2",
              body: "Synthetic note from the customer.",
              createdAt: at(18),
              authorKind: "customer",
              visibility: "customer",
            },
          ],
          messagesPage: 1,
          messagePageSize: 25,
          moreMessages: false,
          notice: "Synthetic test fixture: a note in the server's own words.",
        }),
      })(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop("/support", how);
  try {
    await ready(page);
    // The customer's own requests.
    const requests = page.getByTestId("customer-support-cases");
    await expect(page.locator("#customer-support-heading")).toHaveText("Your support requests");
    await expect(requests).toContainText(
      "Replies are kept on this page. Valo does not email them yet, so come back here to read them.",
    );
    await expect(requests).toContainText("Valo product support · Staff have replied");
    await requests.getByRole("button", { name: "View conversation" }).click();
    await expect(requests).toContainText("Synthetic request: the download did not start.");
    await expect(requests).toContainText(
      "A reply here is not an appointment or a professional review. Nothing is emailed, and your request is not passed to anyone outside Valo.",
    );
    await expect(requests).toContainText("Valo staff · 19 Nov 2026, 10:00");
    await expect(requests).toContainText("You · 18 Nov 2026, 10:00");
    await expect(requests.getByRole("button", { name: "Save reply", exact: true })).toBeDisabled();
    const read = (await requests.innerText()).replace(/\s+/g, " ");
    // The request's state and topic are words, not the system's names, and no note of the server's
    // own is shown.
    assert.doesNotMatch(
      read,
      /awaiting_customer|awaiting customer|\bversion\b|portal|\bcase\b|durabl|dispatch|server's own words/i,
    );

    // The form, and its receipt.
    await page.getByTestId("input-scope").fill("Synthetic request: the file would not open.");
    await page.getByTestId("button-submit-ticket").click();
    const receipt = page.getByTestId("ticket-receipt");
    await expect(receipt).toHaveAttribute("role", "status");
    await expect(receipt).toContainText("Enquiry received");
    await expect(receipt).toContainText(
      "It is saved for a member of Valo's staff to read. No appointment has been made, and no time for a reply has been set. Nothing has been sent to anyone outside Valo.",
    );
    await expect(page.getByTestId("text-ticket-reference")).toHaveText("VALO-SUP-SYNTHETIC-2");
    await expect(receipt).toContainText("Waiting for staff");
    assert.doesNotMatch(
      (await receipt.innerText()).replace(/\s+/g, " "),
      /appointment booked|durabl|provider|dispatch|server's own words/i,
    );
    assert.equal(sent.length, 1);
    assert.deepEqual((await wcagFailures(page)).failures, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("workspace deadlines distinguish a failed read from an empty list and retry the due-first overview", async () => {
  const sorts: (string | null)[] = [];
  const { page, errors, unknown, close } = await phone("/workspace", async (route, method, path, query) => {
    if (method !== "GET" || path !== "/workspace/tasks/page") return answer(route, method, path, query);
    sorts.push(query.get("sort"));
    if (sorts.length === 1) {
      await route.fulfill({ status: 422, json: { error: "Synthetic read failure." } });
      return;
    }
    await route.fulfill({
      json: api.ListTasksPageResponse.parse({
        page: 1,
        pageSize: 20,
        total: 21,
        filteredTotal: 21,
        openCount: 21,
        hasNext: true,
        items: Array.from({ length: 20 }, (_, i) => ({
          ...task(1, "not_started"),
          id: TASK.slice(0, -2) + String(i + 1).padStart(2, "0"),
          dueDate: "2020-01-01",
        })),
        openDeadlines: { overdue: 21, review: 0, dueSoon: 0, confirmed: 21 },
      }),
    });
  });
  try {
    await expect(page.getByText("Tasks could not be loaded")).toBeVisible();
    await expect(page.getByTestId("text-home-open-tasks")).toHaveCount(0);
    await expect(page.getByText(/No open tasks yet/)).toHaveCount(0);
    await page.getByTestId("button-retry").click();
    await expect(page.getByTestId("attention-overdue-tasks")).toContainText("21 overdue tasks");
    assert.deepEqual(sorts, ["due_soonest", "due_soonest"]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("workspace task search includes later pages and a failed calendar read never downloads the visible subset", async () => {
  const all = Array.from({ length: 21 }, (_, i) => ({
    ...task(1, "not_started"),
    id: TASK.slice(0, -2) + String(i + 1).padStart(2, "0"),
    title: i === 20 ? "Earlier invoice follow-up" : `Synthetic task ${i + 1}`,
  }));
  let fail = false;
  const { page, errors, unknown, close } = await phone(
    "/workspace/tasks",
    async (route, method, path, query) => {
      if (method !== "GET" || path !== "/workspace/tasks/page") return answer(route, method, path, query);
      const current = Number(query.get("page") ?? 1);
      if (fail && current === 2) {
        await route.fulfill({ status: 500, json: { error: "Synthetic failure" } });
        return;
      }
      await route.fulfill({
        json: api.ListTasksPageResponse.parse({
          page: current,
          pageSize: 20,
          total: 21,
          filteredTotal: 21,
          openCount: 21,
          hasNext: current === 1,
          items: all.slice((current - 1) * 20, current * 20),
        }),
      });
    },
  );
  try {
    const downloads: string[] = [];
    page.on("download", (download) => downloads.push(download.suggestedFilename()));
    await ready(page);
    const search = page.getByTestId("input-task-search");
    await search.fill("invoice");
    await expect(page.getByText("Earlier invoice follow-up", { exact: true })).toBeVisible();
    assert.equal(new URL(page.url()).search, "");
    fail = true;
    await page.getByTestId("button-export-tasks-ics").click();
    await expect(page.getByText(/Nothing was downloaded/)).toBeVisible();
    assert.deepEqual(downloads, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("a support reference opens the matching conversation and marks a visible staff reply read for this visit", async () => {
  const reference = "VALO-" + WORKSPACE;
  const row = {
    id: DOCUMENT,
    reference,
    sourceKind: "workspace",
    category: "support",
    status: "awaiting_customer",
    version: 2,
    updatedAt: at(12),
  };
  const lookup: string[] = [];
  const { page, errors, unknown, close } = await phone(
    "/workspace/support",
    async (route, method, path, query) => {
      if (method === "GET" && path === "/workspace/support-cases") {
        const value = query.get("reference");
        if (value) lookup.push(value);
        await route.fulfill({
          json: api.ListCustomerSupportCasesResponse.parse({
            cases: value && value !== reference ? [] : [{ ...row, latestStaffReplyId: TASK }],
            page: 1,
            pageSize: 25,
            hasMore: false,
            notice: "Synthetic list.",
          }),
        });
      } else if (method === "GET" && path === "/workspace/support-cases/" + DOCUMENT) {
        await route.fulfill({
          json: api.GetCustomerSupportCaseResponse.parse({
            case: {
              ...row,
              scope: "Synthetic question.",
              contactEmail: "test@example.test",
              sharingConsent: false,
              createdAt: at(11),
            },
            messages: [
              {
                id: TASK,
                body: "Synthetic reply.",
                authorKind: "staff",
                visibility: "customer",
                createdAt: at(12),
              },
            ],
            messagesPage: 1,
            messagePageSize: 25,
            moreMessages: false,
            notice: "Synthetic detail.",
          }),
        });
      } else await answer(route, method, path, query);
    },
  );
  try {
    await ready(page);
    const requests = page.getByTestId("customer-support-cases");
    await expect(requests.getByText("Unread this visit")).toBeVisible();
    await requests.getByLabel("Request reference").fill(reference);
    await requests.getByRole("button", { name: "Find request" }).click();
    await expect(requests.getByText("Synthetic reply.")).toBeVisible();
    await expect(requests.getByText("Unread this visit")).toHaveCount(0);
    assert.deepEqual(lookup, [reference]);
    await requests.getByLabel("Request reference").fill("VALO-" + TASK);
    await requests.getByRole("button", { name: "Find request" }).click();
    await expect(requests.getByRole("link", { name: "Make a new request" })).toHaveAttribute(
      "href",
      "/support",
    );
    await expect(requests.getByText("Synthetic reply.")).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// WEB-002: "keyboard, empty, loading, error and mobile states are covered for every primary route."
// The support page as a signed-in customer has it: the list of their own requests, and the form.
test("signed in, the support page says its list of requests is loading, says when there are none and offers another try when the list cannot be read; its form says what is missing, keeps what was typed when a save fails and says so, and saves on the next try", async () => {
  const none = api.ListCustomerSupportCasesResponse.parse({
    cases: [],
    page: 1,
    pageSize: 25,
    hasMore: false,
    notice: "Synthetic test fixture: a note in the server's own words.",
  });
  const failure = { status: 500, contentType: "application/json", body: '{"error":"Synthetic failure"}' };
  const typed = "Synthetic request: the file would not open.";

  // The list while it is read, and with nothing in it.
  {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const { page, errors, unknown, close } = await phone("/support", async (route, method, path, query) => {
      if (method === "GET" && path === "/workspace/support-cases") {
        await held;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(none) });
      } else await answer(route, method, path, query);
    });
    try {
      const requests = page.getByTestId("customer-support-cases");
      const loading = requests.getByRole("status");
      await expect(loading).toHaveText("Loading your support requests…");
      await expect(requests.getByRole("button", { name: "Refresh requests" })).toBeDisabled();
      // The form does not wait for the list.
      await expect(page.getByTestId("form-ticket")).toBeVisible();
      assert.equal(await requests.getByTestId("status-error").count(), 0, "no error while the list is read");
      assert.deepEqual((await wcagFailures(page)).failures, [], "/support while its list is read");
      release();
      await expect(requests).toContainText("No requests on this page. To make one, use the form above.");
      await expect(loading).toHaveCount(0);
      await expect(requests.getByRole("button", { name: "Refresh requests" })).toBeEnabled();
      assert.deepEqual(await phoneProblems(page, "/support with no requests"), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      release();
      await close();
    }
  }

  // The list when it cannot be read, and the form.
  {
    let listFails = true,
      saveFails = true,
      release = () => {};
    const sent: unknown[] = [];
    const { page, errors, unknown, close } = await phone("/support", async (route, method, path, query) => {
      if (method === "GET" && path === "/workspace/support-cases")
        await route.fulfill(
          listFails ? failure : { status: 200, contentType: "application/json", body: JSON.stringify(none) },
        );
      else if (method === "POST" && path === "/workspace/support") {
        sent.push(route.request().postDataJSON());
        if (saveFails) return route.fulfill(failure);
        // The next try is held, so that the form can be read while it saves.
        await new Promise<void>((done) => (release = done));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(
            api.CreateSupportTicketResponse.parse({
              reference: "VALO-SUP-SYNTHETIC-3",
              message: "Synthetic test fixture: a note in the server's own words.",
              dispatchStatus: "awaiting_staff",
            }),
          ),
        });
      } else await answer(route, method, path, query);
    });
    try {
      const requests = page.getByTestId("customer-support-cases");
      const alert = requests.getByTestId("status-error");
      await expect(alert).toHaveAttribute("role", "alert");
      await expect(alert).toContainText("We could not load this");
      assert.equal(await requests.getByRole("status").count(), 0, "the list is not still said to be loading");
      assert.deepEqual((await wcagFailures(page)).failures, [], "/support when its list cannot be read");
      listFails = false;
      await alert.getByTestId("button-retry").click();
      await expect(requests).toContainText("No requests on this page.");
      await expect(alert).toHaveCount(0);

      // Nothing typed: the form says what is missing, and sends nothing.
      const form = page.getByTestId("form-ticket"),
        box = page.getByTestId("input-scope"),
        save = page.getByTestId("button-submit-ticket");
      await expect(form).toContainText("At least 10 characters.");
      await expect(box).toHaveAttribute("aria-invalid", "false");
      await save.click();
      await expect(form).toContainText("Describe what you need in at least 10 characters.");
      await expect(box).toHaveAttribute("aria-invalid", "true");
      assert.equal(sent.length, 0, "an incomplete request is not sent");
      assert.deepEqual((await wcagFailures(page)).failures, [], "/support with its form's problems shown");

      // A save that fails says so, and keeps what was typed.
      await box.fill(typed);
      await expect(box).toHaveAttribute("aria-invalid", "false");
      await save.click();
      const failed = page.getByTestId("text-ticket-error");
      await expect(failed).toHaveAttribute("role", "alert");
      await expect(failed).toHaveText("Synthetic failure");
      await expect(box).toHaveValue(typed);
      await expect(save).toBeEnabled();
      await expect(page.getByTestId("ticket-receipt")).toHaveCount(0);
      assert.equal(sent.length, 1);
      assert.deepEqual((await wcagFailures(page)).failures, [], "/support after a save that failed");

      // The next try: the button cannot be pressed twice while it saves, and the receipt follows.
      saveFails = false;
      await save.click();
      await expect(save).toBeDisabled();
      await expect(box).toHaveValue(typed);
      await expect.poll(() => sent.length).toBe(2);
      release();
      await expect(page.getByTestId("ticket-receipt")).toContainText("Enquiry received");
      await expect(page.getByTestId("text-ticket-reference")).toHaveText("VALO-SUP-SYNTHETIC-3");
      await expect(page.getByRole("link", { name: "Open this request" })).toHaveAttribute(
        "href",
        "/workspace/support#request=VALO-SUP-SYNTHETIC-3",
      );
      await expect(failed).toHaveCount(0);
      assert.deepEqual(
        sent.map((body) => (body as { scope: string }).scope),
        [typed, typed],
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      release();
      await close();
    }
  }
});

// PRV-003: "Provide request verification, correction/export/deletion and legal-hold handling." The
// customer reads where a request stands in words, and every limit the screen stated is still
// stated: a request that is received or partly done is not a deletion, or a complete copy.
test("a privacy request reads in words: its kind, its state, each step and who did what; and the screen still says what a request is not", async () => {
  const asked = { ...privacyCase, status: "needs_information", version: 3, assigned: true };
  const fresh = {
    ...privacyCase,
    id: "00000000-0000-4000-8000-00000000b002",
    reference: "PRV-SYNTH-2",
    kind: "correction",
    status: "awaiting_verification",
    version: 1,
    verifiedAt: null,
    createdAt: at(16),
    updatedAt: at(16),
  };
  const step = (system: string, status: string) => ({ system, status, detail: "Synthetic step detail." });
  const how = except({
    "GET /workspace/privacy-cases": api.ListPrivacyCasesResponse.parse([asked, fresh]),
    [`GET /workspace/privacy-cases/${asked.id}`]: api.GetPrivacyCaseResponse.parse({
      request: asked,
      mayRespond: true,
      messages: [
        {
          id: "00000000-0000-4000-8000-00000000b0a1",
          body: "Synthetic information from the customer.",
          createdAt: at(16),
        },
      ],
      events: [
        {
          sequence: 1,
          action: "request_received",
          actorType: "customer",
          reason: "Synthetic reason one.",
          createdAt: at(14),
        },
        {
          sequence: 2,
          action: "information_requested",
          actorType: "staff",
          reason: "Synthetic question from staff.",
          createdAt: at(16),
        },
        {
          sequence: 3,
          action: "export_prepared",
          actorType: "worker",
          reason: "Synthetic reason three.",
          createdAt: at(17),
        },
      ],
      steps: [
        step("identity_verification", "confirmed"),
        step("application", "running"),
        step("private_files", "pending"),
        step("managed_identity", "not_applicable"),
        step("external_processors", "held"),
        step("retention_and_recovery", "failed"),
      ],
    }),
    [`GET /workspace/privacy-cases/${fresh.id}`]: api.GetPrivacyCaseResponse.parse({
      request: fresh,
      mayRespond: false,
      messages: [],
      events: [
        {
          sequence: 1,
          action: "request_received",
          actorType: "customer",
          reason: "Synthetic reason one.",
          createdAt: at(16),
        },
      ],
      steps: [step("identity_verification", "pending")],
    }),
  });
  const { page, errors, unknown, close } = await desktop("/workspace/privacy", how);
  try {
    await ready(page);
    const main = page.locator("main");
    // What a request is not, said before any request is read.
    await expect(page.locator("#privacy-cases-heading")).toHaveText("Your privacy requests");
    await expect(main).toContainText(
      "A request that is received, or partly done, is not a confirmed deletion, and is not a complete copy from every service Valo uses.",
    );
    await expect(main).toContainText(
      "You can still read and answer your own requests after a deletion has restricted your workspace. That does not give back access to your business data.",
    );
    // The download's own scope keeps its words.
    await expect(page.getByTestId("workspace-export-scope")).toContainText("export/file metadata");
    await expect(page.getByTestId("workspace-export-scope")).toContainText("not complete privacy fulfilment");

    // A request staff have a question about.
    const first = page.getByTestId("privacy-case").filter({ hasText: asked.reference });
    await expect(first).toContainText("Full data request · Staff need more information");
    await expect(first).toContainText("Made 14 Nov 2026, 10:00 · With privacy staff");
    await first.getByRole("button", { name: "View request" }).click();
    await expect(first.getByLabel("Steps of this request").locator("strong")).toHaveText([
      "Confirming it is you: Confirmed",
      "Your Valo workspace: In progress",
      "Your files: Not started",
      "Your sign-in account: Not needed",
      "Other services Valo uses: On hold",
      "Records Valo must keep, and backups: Failed",
    ]);
    await expect(first.getByLabel("Request history").locator("li")).toContainText([
      "Request received · You · 14 Nov 2026, 10:00",
      "Information requested · Valo staff · 16 Nov 2026, 10:00",
      "Export prepared · Valo's system · 17 Nov 2026, 10:00",
    ]);
    await expect(first.getByLabel("More information for this request")).toBeVisible();
    await expect(first).toContainText(
      "A reply does not confirm who you are, or that the request is done. Do not include passwords or identity documents.",
    );

    // A request the customer has still to confirm.
    const second = page.getByTestId("privacy-case").filter({ hasText: fresh.reference });
    await expect(second).toContainText("Correct something · Waiting for you to confirm it");
    await expect(second).toContainText("Not yet with staff");
    await second.getByRole("button", { name: "View request" }).click();
    await expect(second).toContainText(
      "I confirm that this is my business's request, and I want Valo to check that I am the signed-in owner. This does not confirm that the request is done.",
    );
    await expect(second.getByRole("button", { name: "Confirm my request" })).toBeDisabled();
    await expect(second.getByRole("button", { name: "Cancel before work begins" })).toBeEnabled();

    // The older support references.
    await expect(main).toContainText(
      "They are not the results of a privacy request. A newer request has its history and its result above. An older one listed here has still to be taken up by staff.",
    );
    // None of the system's own names for a state, a step, an actor or a version.
    const shown = (await main.innerText()).replace(/\s+/g, " ");
    assert.doesNotMatch(
      shown,
      /[a-z]_[a-z]|awaiting verification|needs information|not applicable|\bworker\b|\bversion \d|provider-wide|privacy-fulfilment|\bintake\b/i,
    );
    assert.deepEqual((await wcagFailures(page)).failures, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// PRV-003: privacy staff record each outside step of a partly done request with the words the person who
// asked reads, after seeing every step's outcome (docs/architecture/privacy-requests.md, slice 2).
test("privacy staff see each step of a partly done request, and record an outside step with its outcome and the words the person who asked reads", async () => {
  const partly = { ...privacyCase, status: "partially_fulfilled", version: 5, assigned: true };
  const step = (system: string, status: string) => ({
    system,
    status,
    detail: `Synthetic ${system} detail.`,
  });
  const detail = {
    request: partly,
    mayRespond: false,
    messages: [],
    events: [
      {
        sequence: 5,
        action: "application_export_prepared",
        actorType: "staff",
        reason: "Synthetic reason.",
        createdAt: at(17),
      },
    ],
    steps: [
      step("identity_verification", "confirmed"),
      step("application", "confirmed"),
      step("private_files", "held"),
      step("managed_identity", "held"),
      step("external_processors", "held"),
      step("retention_and_recovery", "held"),
    ],
    availableActions: ["hold", "record_step"],
  };
  const sent: unknown[] = [];
  const how: Api = async (route, method, path, query) => {
    if (method === "POST" && path === `/admin/privacy-cases/${partly.id}/action`) {
      sent.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.ActOnStaffPrivacyCaseResponse.parse(detail)),
      });
    } else
      await except({
        "GET /admin/privacy-cases": api.ListStaffPrivacyCasesResponse.parse({
          items: [partly],
          page: 1,
          total: 1,
          pageSize: 20,
        }),
        [`GET /admin/privacy-cases/${partly.id}`]: api.GetStaffPrivacyCaseResponse.parse(detail),
      })(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff/privacy", how);
  try {
    await ready(page);
    await page.getByRole("button", { name: "Open operations" }).click();
    const steps = page.getByTestId("list-privacy-steps");
    await expect(steps.locator("li")).toHaveCount(6);
    await expect(steps).toContainText("Your sign-in account: On hold");
    await page.getByTestId("select-privacy-action").selectOption("record_step");
    const choice = page.getByTestId("select-privacy-step");
    assert.deepEqual(await choice.locator("option").allInnerTexts(), [
      "Your files",
      "Your sign-in account",
      "Other services Valo uses",
      "Records Valo must keep, and backups",
    ]);
    await choice.selectOption("managed_identity");
    await page.getByTestId("radio-privacy-outcome-not_applicable").check();
    await expect(page.getByTestId("text-privacy-step-words")).toContainText(
      "The person who asked reads what you write below as this step's outcome.",
    );
    assert.deepEqual((await wcagFailures(page)).failures, []);
    const words = page.getByTestId("input-privacy-reason");
    await expect(page.getByText("What was done, where and when", { exact: true })).toBeVisible();
    await words.fill("Synthetic: nothing was held at the sign-in service.");
    await page.getByRole("button", { name: "Apply recorded operation" }).click();
    await expect.poll(() => sent.length).toBe(1);
    assert.deepEqual(sent[0], {
      expectedVersion: 5,
      action: "record_step",
      reason: "Synthetic: nothing was held at the sign-in service.",
      system: "managed_identity",
      outcome: "not_applicable",
      acknowledgement: false,
    });
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// PRV-003: the staff queue gives each open request the date Valo aims to finish it by, as Valo's own aim
// and not a time limit set by law (docs/architecture/privacy-requests.md, slice 3).
test("the staff privacy queue gives each open request the date Valo aims to finish it by, says it is Valo's own aim and not a time limit set by law, and says when it has passed", async () => {
  const within = { ...privacyCase, aimBy: new Date(Date.UTC(2099, 0, 5, 9)).toISOString() };
  const past = {
    ...privacyCase,
    id: "00000000-0000-4000-8000-00000000b003",
    reference: "PRV-SYNTH-3",
    aimBy: at(1),
  };
  const done = {
    ...privacyCase,
    id: "00000000-0000-4000-8000-00000000b004",
    reference: "PRV-SYNTH-4",
    status: "fulfilled",
    aimBy: null,
  };
  const { page, unknown, errors, close } = await phone(
    "/staff/privacy",
    except({
      "GET /admin/privacy-cases": api.ListStaffPrivacyCasesResponse.parse({
        items: [past, within, done],
        page: 1,
        total: 3,
        pageSize: 20,
      }),
    }),
  );
  try {
    await ready(page);
    const aims = page.getByTestId("text-privacy-aim");
    await expect(aims).toHaveCount(2);
    await expect(aims.nth(0)).toHaveText(
      "Open past 1 Nov 2026, the date Valo aimed to finish it by. That is Valo's own aim, not a time limit set by law.",
    );
    await expect(aims.nth(1)).toHaveText(
      "Valo aims to finish it by 5 Jan 2099. That is Valo's own aim, not a time limit set by law.",
    );
    assert.deepEqual((await wcagFailures(page)).failures, []);
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// PRV-003: a hold of its own on a workspace, apart from any request (docs/architecture/privacy-requests.md,
// slice 4). Privacy staff place one with a reason, and another member of privacy staff releases it.
test("privacy staff see each hold on a workspace and why, release one another member placed, and hold the open request's workspace with a reason the person is not shown", async () => {
  const mine = {
    ...privacyHold,
    id: "00000000-0000-4000-8000-00000000c102",
    workspaceId: "00000000-0000-4000-8000-00000000c201",
    reason: "Synthetic: placed by you.",
    placedByYou: true,
  };
  const done = {
    ...privacyHold,
    id: "00000000-0000-4000-8000-00000000c103",
    released: true,
    releasedAt: at(17),
    releaseReason: "Synthetic: no longer needed.",
  };
  const detail = {
    request: privacyCase,
    mayRespond: false,
    messages: [],
    events: [],
    steps: [],
    availableActions: ["hold"],
    workspaceHeld: true,
  };
  const why = "Synthetic: an authority asked Valo to keep this data as it is.",
    release = "Synthetic: the authority no longer needs the data kept.";
  const sent: { path: string; body: unknown }[] = [];
  const how: Api = async (route, method, path, query) => {
    if (method === "POST" && path.startsWith("/admin/privacy-holds")) {
      sent.push({ path, body: route.request().postDataJSON() });
      const reply =
        path === "/admin/privacy-holds"
          ? { ...mine, id: "00000000-0000-4000-8000-00000000c104", workspaceId: WORKSPACE, reason: why }
          : {
              ...privacyHold,
              released: true,
              releasedAt: at(18),
              releaseReason: release,
              releasedByYou: true,
            };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.PlacePrivacyHoldResponse.parse(reply)),
      });
    } else
      await except({
        "GET /admin/privacy-holds": api.ListPrivacyHoldsResponse.parse({
          ready: true,
          items: [privacyHold, mine, done],
        }),
        [`GET /admin/privacy-cases/${privacyCase.id}`]: api.GetStaffPrivacyCaseResponse.parse(detail),
      })(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff/privacy", how);
  try {
    await ready(page);
    await expect(page.getByTestId("text-privacy-holds-explained")).toContainText(
      "While it stands, Valo's own deletion of the workspace's data stops",
    );
    await expect(page.getByTestId("text-privacy-holds-explained")).toContainText(
      "The person whose workspace is held is not shown the reason.",
    );
    const holds = page.getByTestId("list-privacy-holds").locator("li");
    await expect(holds).toHaveCount(3);
    await expect(holds.nth(0)).toContainText("Standing");
    await expect(holds.nth(0)).toContainText("by another member of privacy staff");
    await expect(holds.nth(0)).toContainText(privacyHold.reason);
    await expect(holds.nth(1)).toContainText("Another member of privacy staff releases a hold you placed.");
    await expect(holds.nth(1).getByRole("button")).toHaveCount(0);
    await expect(holds.nth(2)).toContainText("Released");
    await expect(holds.nth(2)).toContainText("Synthetic: no longer needed.");
    // The open request's workspace is held, so its erasure is not offered.
    await page.getByRole("button", { name: "Open operations" }).click();
    await expect(page.getByTestId("text-privacy-workspace-held")).toContainText(
      "This request's workspace is held. Valo's own deletion of its data has stopped",
    );
    // Hold the open request's workspace, with a reason only privacy staff read.
    await page.getByRole("button", { name: "Use the open request's workspace" }).click();
    await expect(page.getByTestId("input-privacy-hold-workspace")).toHaveValue(WORKSPACE);
    await page.getByTestId("input-privacy-hold-reason").fill(why);
    await expect(
      page.getByText(
        "Only privacy staff read this reason. The person whose workspace is held is not shown it.",
      ),
    ).toBeVisible();
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await page.getByRole("button", { name: "Place the hold" }).click();
    await expect.poll(() => sent.length).toBe(1);
    assert.deepEqual(sent[0], {
      path: "/admin/privacy-holds",
      body: { workspaceId: WORKSPACE, reason: why },
    });
    // Release the one another member placed, with a reason.
    await page.getByTestId(`button-privacy-hold-release-${privacyHold.id}`).click();
    await page.getByTestId("input-privacy-hold-release-reason").fill(release);
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await page.getByRole("button", { name: "Release the hold" }).click();
    await expect.poll(() => sent.length).toBe(2);
    assert.deepEqual(sent[1], {
      path: `/admin/privacy-holds/${privacyHold.id}/release`,
      body: { reason: release },
    });
    assert.deepEqual([...unknown, ...errors], []);
  } finally {
    await close();
  }
});

// A sentence that shows only once a list is empty, or a form is opened, is read here: the tests
// that read each screen as it opens do not see it.
test("an empty list of tasks or reminders says what to do next in the customer's words, and the new-task form's hint names a saved result", async () => {
  {
    const { page, errors, unknown, close } = await desktop(
      "/workspace/tasks",
      except({
        "GET /workspace/tasks/page": api.ListTasksPageResponse.parse({
          items: [],
          total: 0,
          openCount: 0,
          filteredTotal: 0,
          page: 1,
          pageSize: 20,
          hasNext: false,
        }),
      }),
    );
    try {
      await ready(page);
      const empty = page.getByTestId("status-empty");
      await expect(empty).toContainText("No tasks yet");
      await expect(empty).toContainText(
        "Add anything you need to remember. Tasks work even where no published rule covers your situation.",
      );
      await expect(empty.getByRole("link", { name: "From a saved result" })).toHaveAttribute(
        "href",
        "/workspace/assessments",
      );
      await empty.getByRole("button", { name: "Write a task" }).click();
      await expect(page.locator("main")).toContainText(
        'To link a task to a rule, open a saved result and use "Add task" on an item marked "Likely relevant".',
      );
      assert.deepEqual(oldWordsIn(await page.locator("main").innerText()), []);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }
  const { page, errors, unknown, close } = await desktop(
    "/workspace/reminders",
    except({ "GET /workspace/reminders": [] }),
  );
  try {
    await ready(page);
    const empty = page.getByTestId("status-empty");
    await expect(empty).toContainText("No reminders yet");
    await expect(empty).toContainText(
      "A reminder appears here once reminders are on and a task has a due date you have confirmed.",
    );
    await expect(empty.getByRole("link", { name: "Go to your tasks" })).toHaveAttribute(
      "href",
      "/workspace/tasks",
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("the account screen names the sign-in service as the contact page does, and still says that Valo never sees the password", async () => {
  const { page, errors, unknown, close } = await desktop("/workspace/account");
  try {
    await ready(page);
    const main = page.locator("main");
    await expect(main).toContainText(
      "Your email, password, other ways of signing in and the devices you are signed in on are managed by our sign-in provider. Valo never sees your password.",
    );
    // What deleting the sign-in account does not do is still said.
    await expect(main).toContainText("Deleting your sign-in account is not a Valo data deletion");
    assert.doesNotMatch((await main.innerText()).replace(/\s+/g, " "), /authentication provider/i);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("a direct checkout shows only the chosen price and leaves an obsolete link unavailable", async () => {
  const id = "4dad9357-4a4f-409f-aebf-96b997932d0a";
  const otherId = "6e9721a8-eee0-41c1-a4dc-6285e5afcd73";
  const retiredId = "3125e6de-b202-41f2-b3f5-c480a0d2c53a";
  const ownedEdition = "be90d48c-0192-4f5e-9bed-989f5781dfc5";
  const downloadPath = "/api/workspace/manual-premium-templates/" + ownedEdition + "/download";
  const offer = {
    id,
    title: "Synthetic service agreement",
    currency: "NGN",
    amountKobo: 400000,
    licenceVersion: "1.0",
    licenceText: "Synthetic single-business licence.",
    taxTreatment: "Final test price.",
  };
  const { page, errors, unknown, close } = await phone(
    "/workspace/purchases?offer=" + id,
    except({
      "GET /workspace/purchases": api.GetCustomerPurchasesResponse.parse({
        available: true,
        message: "Synthetic checkout.",
        ownedDownloads: [
          { offerId: retiredId, edition: ownedEdition, title: "Previously purchased template", downloadPath },
        ],
        livePaymentsEnabled: false,
        ordersInTestMode: true,
        checkoutAvailable: true,
        liveRefundPolicy: null,
        purchaseCarriesToLaterEditions: true,
        bundles: [],
        orders: [],
        products: [offer, { ...offer, id: otherId, title: "Other synthetic template" }],
      }),
    }),
  );
  try {
    await ready(page);
    await expect(page.getByRole("heading", { name: "Template checkout" })).toBeVisible();
    await expect(page.getByRole("region", { name: "My templates" })).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Synthetic service agreement · ₦4,000.00" }),
    ).toBeVisible();
    await expect(page.getByText("Other synthetic template", { exact: false })).toHaveCount(0);
    await page.getByText("Licence · 1.0", { exact: true }).click();
    await expect(page.getByText(offer.licenceText, { exact: true })).toBeVisible();
    // The access rule a purchase made now records, before the buyer accepts the licence (ADM-006).
    await expect(page.getByTestId("product-later-editions")).toHaveText(
      "Later editions of this template are included at no further charge.",
    );
    const save = page.getByRole("button", { name: "Save test order" });
    await expect(save).toBeDisabled();
    await page
      .getByRole("checkbox", { name: "I accept this version of the licence for this business." })
      .check();
    await expect(save).toBeEnabled();
    await page.goto(new URL("/workspace/purchases?offer=" + retiredId, page.url()).href);
    await expect(page.getByRole("heading", { name: "Previously purchased template" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Download original template", exact: true })).toHaveAttribute(
      "href",
      downloadPath,
    );
    await expect(save).toHaveCount(0);
    await page.goto(new URL("/workspace/purchases?offer=unavailable", page.url()).href);
    await expect(page.getByTestId("text-nothing-to-buy")).toContainText("This offer is unavailable");
    await expect(save).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// ADM-006 (docs/architecture/commercial-settings.md, slice 4c): a bundle on sale shows its templates, licence, tax
// treatment and the access rule before the buyer accepts it, and a bundle's order downloads each of its templates.
test("a bundle on sale lists its templates and terms, and a bundle's order downloads each template", async () => {
  const edition = (n: number) => "00000000-0000-4000-8000-00000000f" + String(n).padStart(3, "0");
  const templates = [
    { edition: edition(1), title: "Synthetic agreement" },
    { edition: edition(2), title: "Synthetic policy" },
  ];
  const bundle = {
    id: "00000000-0000-4000-8000-00000000e101",
    bundle: "synthetic-starter",
    title: "Synthetic starter bundle",
    amountKobo: 600000,
    currency: "NGN",
    licenceVersion: "synthetic-bundle-1",
    licenceText: "Synthetic bundle licence for one business's own use.",
    taxTreatment: "Synthetic tax treatment.",
    templates,
  };
  const owned = (n: number, title: string) => ({
    offerId: edition(n),
    edition: edition(n),
    title,
    downloadPath: "/api/workspace/manual-premium-templates/" + edition(n) + "/download",
  });
  const paid = {
    id: "00000000-0000-4000-8000-00000000e201",
    reference: "ORD-SYNTH-BUNDLE",
    title: "Synthetic earlier bundle",
    amountKobo: 500000,
    currency: "NGN",
    status: "verified_success" as const,
    createdAt: at(20),
    lastCheckedAt: at(20),
    licenceVersion: "synthetic-bundle-0",
    licenceText: "Synthetic earlier bundle licence.",
    taxTreatment: "Synthetic tax treatment.",
    vat: null,
    contentVersionId: null,
    editions: [
      { contentVersionId: edition(3), title: "Synthetic register" },
      { contentVersionId: edition(4), title: "Synthetic letter" },
    ],
    carriesToLaterEditions: true,
    refundStatus: null,
    receiptReference: "RCT-SYNTH-BUNDLE",
    refunds: [],
    refundableKobo: 500000,
    refundedKobo: 0,
    refundPolicy: "Synthetic refund policy.",
    disputeStatus: null,
  };
  const ordered: unknown[] = [];
  const listing = except({
    "GET /workspace/purchases": api.GetCustomerPurchasesResponse.parse({
      available: true,
      message: "Synthetic bundles.",
      livePaymentsEnabled: false,
      ordersInTestMode: true,
      checkoutAvailable: true,
      liveRefundPolicy: null,
      purchaseCarriesToLaterEditions: true,
      bundles: [bundle],
      orders: [paid],
      products: [],
      ownedDownloads: [owned(3, "Synthetic register"), owned(4, "Synthetic letter")],
    }),
  });
  const buying: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/orders") {
      ordered.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.CreateCommerceOrderResponse.parse({
            ...paid,
            id: "00000000-0000-4000-8000-00000000e202",
            reference: "ORD-SYNTH-NEW",
            title: bundle.title,
            amountKobo: bundle.amountKobo,
            status: "created",
            lastCheckedAt: null,
            licenceVersion: bundle.licenceVersion,
            licenceText: bundle.licenceText,
            editions: templates.map((template) => ({
              contentVersionId: template.edition,
              title: template.title,
            })),
            receiptReference: null,
          }),
        ),
      });
    } else await listing(route, method, path, query);
  };
  const { page, errors, unknown, close } = await phone("/workspace/purchases", buying);
  try {
    await ready(page);
    await expect(page.getByTestId("text-nothing-to-buy")).toHaveText(
      "No template is on sale on its own. The bundles below can be bought.",
    );
    const offer = page.getByTestId("bundle-offer");
    await expect(offer.getByRole("heading", { name: "Synthetic starter bundle · ₦6,000.00" })).toBeVisible();
    await expect(
      offer.getByRole("list", { name: "Templates in Synthetic starter bundle" }).getByRole("listitem"),
    ).toHaveText(["Synthetic agreement", "Synthetic policy"]);
    // The access rule a purchase made now records, before the buyer accepts the licence.
    await expect(offer.getByTestId("bundle-later-editions")).toHaveText(
      "Later editions of these templates are included at no further charge.",
    );
    await offer.getByText("Licence · synthetic-bundle-1", { exact: true }).click();
    await expect(offer.getByText(bundle.licenceText, { exact: true })).toBeVisible();
    const save = offer.getByRole("button", { name: "Save test order" });
    await expect(save).toBeDisabled();
    await offer
      .getByRole("checkbox", { name: "I accept this version of the licence for this business." })
      .check();
    await expect(save).toBeEnabled();
    // A bundle's order lists each template it grants, each with its download.
    const order = page.getByRole("list", { name: "Templates in Synthetic earlier bundle" });
    await expect(order.getByRole("link", { name: "Download Synthetic register" })).toHaveAttribute(
      "href",
      "/api/workspace/manual-premium-templates/" + edition(3) + "/download",
    );
    await expect(order.getByRole("link", { name: "Download Synthetic letter" })).toHaveAttribute(
      "href",
      "/api/workspace/manual-premium-templates/" + edition(4) + "/download",
    );
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the purchases screen with a bundle on sale"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await save.click();
    await expect.poll(() => ordered.length).toBe(1);
    const [body] = ordered as Record<string, unknown>[];
    assert.match(String(body!.requestKey), /^[0-9a-f-]{36}$/);
    assert.deepEqual(
      { ...body, requestKey: undefined },
      {
        bundleId: bundle.id,
        acceptedLicenceVersion: "synthetic-bundle-1",
        acceptedCarriesToLaterEditions: true,
        requestKey: undefined,
      },
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/live-payments.md: a launched production's orders are live ones, and the purchases screen and
// their cards say nothing of a test; a live order's refund waits for Valo's own refund policy (PAY-009).
test("in a launched production the purchases screen and an order's card say nothing of a test, and a live order's refund waits for Valo's refund policy", async () => {
  const edition = "00000000-0000-4000-8000-00000000f301";
  const product = {
    id: "00000000-0000-4000-8000-00000000f302",
    title: "Synthetic agreement",
    currency: "NGN",
    amountKobo: 250000,
    licenceVersion: "synthetic-licence-1",
    licenceText: "Synthetic licence.",
    taxTreatment: "Synthetic tax treatment.",
  };
  const waits = "Synthetic words for a live order's refund, which waits for Valo's refund policy.";
  const paid = {
    id: "00000000-0000-4000-8000-00000000f303",
    reference: "ORD-SYNTH-LIVE",
    title: "Synthetic letter",
    amountKobo: 250000,
    currency: "NGN",
    status: "verified_success" as const,
    createdAt: at(20),
    lastCheckedAt: at(20),
    licenceVersion: "synthetic-licence-1",
    licenceText: "Synthetic licence.",
    taxTreatment: "Synthetic tax treatment.",
    vat: null,
    contentVersionId: edition,
    editions: [{ contentVersionId: edition, title: "Synthetic letter" }],
    carriesToLaterEditions: true,
    refundStatus: null,
    receiptReference: "VALO-ORD-SYNTH-LIVE",
    refunds: [],
    refundableKobo: 250000,
    refundedKobo: 0,
    refundPolicy: waits,
    disputeStatus: null,
  };
  const { page, errors, unknown, close } = await phone(
    "/workspace/purchases",
    except({
      "GET /workspace/purchases": api.GetCustomerPurchasesResponse.parse({
        available: true,
        message: "Payments are taken by Paystack. A saved order does not prove payment.",
        livePaymentsEnabled: true,
        ordersInTestMode: false,
        liveRefundPolicy: null,
        purchaseCarriesToLaterEditions: true,
        bundles: [],
        orders: [paid],
        products: [product],
        ownedDownloads: [],
      }),
    }),
  );
  try {
    await ready(page);
    await expect(page.getByRole("button", { name: "Save order", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /test order/i })).toHaveCount(0);
    await expect(page.getByText("Real payments are switched off")).toHaveCount(0);
    await expect(page.getByTestId("order-receipt-download")).toHaveAccessibleName(
      "Download receipt (PDF) for order ORD-SYNTH-LIVE",
    );
    await expect(page.getByTestId("order-receipt-note")).toContainText(
      "This is Valo's receipt for this purchase. It is not a business invoice, a government receipt or an official tax invoice.",
    );
    await expect(page.getByTestId("order-refund-wait")).toHaveText(waits);
    await expect(page.getByRole("button", { name: "Request refund review" })).toHaveCount(0);
    // Nothing on the screen speaks of a test.
    assert.doesNotMatch(await page.locator("main").innerText(), /\btest\b/i);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the purchases screen in a launched production"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/live-payments.md, slice 3: in a launched production, while live payments are not on, the purchases
// screen says so in the server's words, and a live order's card offers no payment page and no status check, which
// would only be refused, and says why; once payments are on, both are offered again.
test("in a launched production, while payments are not open, the purchases screen says so and a live order's card offers no payment page or status check", async () => {
  const edition = "00000000-0000-4000-8000-00000000f311";
  const pending = {
    id: "00000000-0000-4000-8000-00000000f312",
    reference: "ORD-SYNTH-CLOSED",
    title: "Synthetic letter",
    amountKobo: 250000,
    currency: "NGN",
    status: "pending" as const,
    createdAt: at(20),
    lastCheckedAt: at(20),
    licenceVersion: "synthetic-licence-1",
    licenceText: "Synthetic licence.",
    taxTreatment: "Synthetic tax treatment.",
    vat: null,
    contentVersionId: edition,
    editions: [{ contentVersionId: edition, title: "Synthetic letter" }],
    carriesToLaterEditions: true,
    refundStatus: null,
    receiptReference: null,
    refunds: [],
    refundableKobo: 0,
    refundedKobo: 0,
    refundPolicy: "Synthetic words for a live order's refund, which waits for Valo's refund policy.",
    disputeStatus: null,
  };
  const closed =
    "No payment page is offered until payments open again. Your orders are kept, and a saved order does not prove payment.";
  for (const open of [false, true]) {
    const { page, errors, unknown, close } = await phone(
      "/workspace/purchases",
      except({
        "GET /workspace/purchases": api.GetCustomerPurchasesResponse.parse({
          available: true,
          message: open ? "Payments are taken by Paystack. A saved order does not prove payment." : closed,
          livePaymentsEnabled: open,
          ordersInTestMode: false,
          liveRefundPolicy: null,
          purchaseCarriesToLaterEditions: true,
          bundles: [],
          orders: [pending],
          products: [],
          ownedDownloads: [],
        }),
      }),
    );
    try {
      await ready(page);
      const notice = page.getByTestId("notice").filter({ hasText: "Payments are not open at the moment" });
      const pay = page.getByRole("button", { name: "Continue to Paystack's checkout" });
      const check = page.getByRole("button", { name: "Check payment status" });
      if (open) {
        await expect(pay).toBeVisible();
        await expect(check).toBeVisible();
        await expect(notice).toHaveCount(0);
        await expect(page.getByTestId("order-payments-closed")).toHaveCount(0);
      } else {
        await expect(notice).toBeVisible();
        await expect(notice).toContainText(closed);
        await expect(page.getByTestId("order-payments-closed")).toHaveText(
          "Payments are not open at the moment, so this order cannot be paid, or its payment checked, now. It stays in your purchases.",
        );
        await expect(pay).toHaveCount(0);
        await expect(check).toHaveCount(0);
      }
      assert.doesNotMatch(await page.locator("main").innerText(), /\btest\b/i);
      await settled(page);
      assert.deepEqual(
        await phoneProblems(
          page,
          `the purchases screen in a launched production, payments ${open ? "open" : "not open"}`,
        ),
        [],
      );
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }
});

// docs/architecture/live-payments.md, slice 2c (PAY-008): once the owner records Valo's refund policy, a live order's
// refund is asked for under the version in effect. The card shows its words, the customer accepts that version, and
// the request names it; a request refused because the policy changed since reads the new version, which the
// customer accepts again before asking.
test("in a launched production a live order's refund is asked for under the version of Valo's refund policy in effect, which the customer accepts, and a version that changed since is read and accepted again", async () => {
  const edition = "00000000-0000-4000-8000-00000000f311";
  const policy = (n: number) => ({
    version: `synthetic-refunds-${n}`,
    words: `Synthetic refund policy, version ${n}.\nA refund is asked for within 14 days of the purchase.`,
  });
  const paid = {
    id: "00000000-0000-4000-8000-00000000f313",
    reference: "ORD-SYNTH-LIVE-REFUND",
    title: "Synthetic letter",
    amountKobo: 250000,
    currency: "NGN",
    status: "verified_success" as const,
    createdAt: at(20),
    lastCheckedAt: at(20),
    licenceVersion: "synthetic-licence-1",
    licenceText: "Synthetic licence.",
    taxTreatment: "Synthetic tax treatment.",
    vat: null,
    contentVersionId: edition,
    editions: [{ contentVersionId: edition, title: "Synthetic letter" }],
    carriesToLaterEditions: true,
    refundStatus: null,
    receiptReference: "VALO-ORD-SYNTH-LIVE-REFUND",
    refunds: [],
    refundableKobo: 250000,
    refundedKobo: 0,
    refundPolicy: "Synthetic words for a live order's refund while no version of the policy is in effect.",
    disputeStatus: null,
  };
  // The server, stood in for: the version in effect, which the owner may replace, and the requests it is sent.
  const server = { policy: policy(1), asked: [] as Record<string, unknown>[] };
  const live: Api = async (route, method, path, query) => {
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "GET" && path === "/workspace/purchases")
      return json(
        200,
        api.GetCustomerPurchasesResponse.parse({
          available: true,
          message: "Payments are taken by Paystack. A saved order does not prove payment.",
          livePaymentsEnabled: true,
          ordersInTestMode: false,
          liveRefundPolicy: server.policy,
          purchaseCarriesToLaterEditions: true,
          bundles: [],
          orders: [paid],
          products: [],
          ownedDownloads: [],
        }),
      );
    if (method === "POST" && path === `/workspace/orders/${paid.id}/refund`) {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      server.asked.push(body);
      if (body.acceptedPolicyVersion !== server.policy.version)
        return json(409, {
          error:
            "Valo's refund policy changed since you read it. Read the version now in effect and ask again. Nothing was changed.",
        });
      return json(
        201,
        api.RequestCommerceRefundResponse.parse({
          reference: "00000000-0000-4000-8000-00000000f314",
          status: "requested",
        }),
      );
    }
    await answer(route, method, path, query);
  };
  const { page, errors, unknown, close } = await phone("/workspace/purchases", live);
  try {
    await ready(page);
    await page.getByText("Request a refund", { exact: true }).click();
    const accepting = (n: number) =>
      page.getByRole("checkbox", {
        name: `I accept Valo's refund policy, version synthetic-refunds-${n}, for this request.`,
      });
    const ask = page.getByRole("button", { name: "Request refund review" });
    await expect(page.getByTestId("order-refund-wait")).toHaveCount(0);
    // The words of the version in effect, under its label, in a box the customer can scroll with the keyboard.
    const words = page.getByRole("region", { name: "Valo's refund policy, version synthetic-refunds-1" });
    await expect(words).toHaveText(policy(1).words);
    await expect(words).toHaveAttribute("tabindex", "0");
    await page.getByLabel("Refund amount in NGN").fill("500");
    await page.getByLabel("Reason for refund request").fill("Synthetic reason for a live refund.");
    await expect(ask).toBeDisabled();
    await accepting(1).check();
    await expect(ask).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "a live order's refund under Valo's refund policy"), []);
    // The owner's next version starts before the customer asks: the request names the version the customer read,
    // and is refused. The card then reads the version now in effect, and asks for it to be accepted.
    server.policy = policy(2);
    await ask.click();
    await expect(page.getByRole("alert")).toContainText("Valo's refund policy changed since you read it.");
    await expect(
      page.getByRole("region", { name: "Valo's refund policy, version synthetic-refunds-2" }),
    ).toHaveText(policy(2).words);
    await expect(accepting(2)).not.toBeChecked();
    await expect(ask).toBeDisabled();
    await accepting(2).check();
    await ask.click();
    await expect(
      page.getByRole("status").filter({ hasText: "Refund request saved for finance review." }),
    ).toBeVisible();
    // Each request named the version shown when it was sent; another version is another request, with a key of
    // its own.
    assert.deepEqual(
      server.asked.map((body) => ({ ...body, requestKey: typeof body.requestKey })),
      [1, 2].map((n) => ({
        reason: "Synthetic reason for a live refund.",
        amountKobo: 50000,
        acceptedPolicyVersion: `synthetic-refunds-${n}`,
        requestKey: "string",
      })),
    );
    assert.notEqual(server.asked[0]!.requestKey, server.asked[1]!.requestKey);
    // Nothing on the screen speaks of a test.
    assert.doesNotMatch(await page.locator("main").innerText(), /\btest\b/i);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// PAY-006 (docs/architecture/order-safety.md, slice 3): coming back from the payment page is not proof of
// payment. The purchases screen asks the server once about the workspace's own order named in the address,
// says what the server found, and takes the reference out of the address.
test("back from the payment page, the purchases screen asks once for the status of the workspace's own order named in the address, says what the server found, and takes the reference out of the address", async () => {
  const order = (n: number, reference: string, title: string, verified: boolean) => {
    const edition = "00000000-0000-4000-8000-00000000c" + String(n).padStart(3, "0");
    return {
      id: "00000000-0000-4000-8000-00000000d" + String(n).padStart(3, "0"),
      reference,
      title,
      amountKobo: 250000,
      currency: "NGN",
      status: verified ? ("verified_success" as const) : ("pending" as const),
      createdAt: at(20),
      lastCheckedAt: verified ? at(21) : null,
      licenceVersion: "synthetic-licence-1",
      licenceText: "Synthetic licence.",
      taxTreatment: "Synthetic tax treatment.",
      vat: null,
      contentVersionId: edition,
      editions: [{ contentVersionId: edition, title }],
      carriesToLaterEditions: true,
      refundStatus: null,
      receiptReference: verified ? "RCT-SYNTH-" + String(n) : null,
      refunds: [],
      refundableKobo: verified ? 250000 : 0,
      refundedKobo: 0,
      refundPolicy: "Synthetic refund policy.",
      disputeStatus: null,
    };
  };
  const waiting = order(1, "ORD-SYNTH-RETURN", "Synthetic agreement", false);
  const earlier = order(2, "ORD-SYNTH-EARLIER", "Synthetic policy", true);
  const refresh = `/workspace/orders/${waiting.id}/refresh`;
  // The server, stood in for: it says what the provider said of the order when it was last asked, and
  // can be made unable to ask.
  const server = { paid: false, down: false, unread: false, asked: [] as string[] };
  const returning: Api = async (route, method, path, query) => {
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "POST" && /^\/workspace\/orders\/[^/]+\/refresh$/.test(path)) {
      server.asked.push(path);
      if (server.down)
        return json(503, {
          error:
            "Paystack did not respond. Keep this order and refresh its status before starting another payment.",
        });
      server.paid = true;
      return json(
        200,
        api.RefreshCommerceOrderResponse.parse(order(1, waiting.reference, waiting.title, true)),
      );
    }
    if (method === "GET" && path === "/workspace/purchases") {
      if (server.unread) return json(500, { error: "Synthetic failure: the orders cannot be read." });
      return json(
        200,
        api.GetCustomerPurchasesResponse.parse({
          available: true,
          message: "Synthetic purchases.",
          livePaymentsEnabled: false,
          ordersInTestMode: true,
          checkoutAvailable: true,
          liveRefundPolicy: null,
          purchaseCarriesToLaterEditions: true,
          bundles: [],
          orders: [order(1, waiting.reference, waiting.title, server.paid), earlier],
          products: [],
          ownedDownloads: [],
        }),
      );
    }
    await answer(route, method, path, query);
  };
  const back = (search: string) => phone("/workspace/purchases" + search, returning);

  // An address with the order's reference under both names, as the provider is expected to send the
  // customer back. The server is asked once, and the screen says what it answered.
  const paid = await back("?trxref=ORD-SYNTH-RETURN&reference=ORD-SYNTH-RETURN");
  try {
    await ready(paid.page);
    const notice = paid.page.getByTestId("payment-return");
    await expect(notice).toHaveText(
      "Test purchase verifiedYour payment for Synthetic agreement is verified. Its order is below.Jump to this order",
    );
    assert.equal(await notice.getAttribute("role"), "status");
    assert.deepEqual(server.asked, [refresh]);
    // The order below reads as the notice does, once the list has been read again: the notice's title,
    // this order and the earlier one.
    await expect(paid.page.getByText("Test purchase verified", { exact: true })).toHaveCount(3);
    // The reference has left the address, so opening the address again asks nothing.
    assert.equal(new URL(paid.page.url()).search, "");
    await settled(paid.page);
    assert.deepEqual(await phoneProblems(paid.page, "the purchases screen back from the payment page"), []);
    await paid.page.reload();
    await ready(paid.page);
    await expect(paid.page.getByRole("heading", { name: "Your orders" })).toBeVisible();
    await expect(paid.page.getByTestId("payment-return")).toHaveCount(0);
    assert.deepEqual(server.asked, [refresh]);
    assert.deepEqual(paid.errors, []);
    assert.deepEqual(paid.unknown, []);
  } finally {
    await paid.close();
  }

  // When the server cannot ask, the screen says so in the server's own words and points at the order's
  // own button. Nothing is called verified.
  Object.assign(server, { paid: false, down: true, asked: [] });
  const unasked = await back("?reference=ORD-SYNTH-RETURN");
  try {
    await ready(unasked.page);
    const notice = unasked.page.getByTestId("payment-return");
    await expect(notice).toHaveText(
      'Your payment could not be checked just nowPaystack did not respond. Keep this order and refresh its status before starting another payment. Use "Check payment status" on the order for Synthetic agreement below.Jump to this order',
    );
    assert.deepEqual(server.asked, [refresh]);
    await expect(unasked.page.getByText("Awaiting verified payment", { exact: true })).toBeVisible();
    assert.equal(new URL(unasked.page.url()).search, "");
    assert.deepEqual(unasked.unknown, []);
  } finally {
    await unasked.close();
  }

  // An order already verified is not asked about again, and a reference no listed order has is nobody's
  // here: the server is asked nothing for either.
  Object.assign(server, { paid: false, down: false, asked: [] });
  for (const [search, words] of [
    [
      "?reference=ORD-SYNTH-EARLIER",
      "Test purchase verifiedYour payment for Synthetic policy is verified. Its order is below.Jump to this order",
    ],
    [
      "?trxref=ORD-SYNTH-ANOTHER-WORKSPACE",
      "No order found for this paymentNo order listed here has the reference this page was opened with. Your orders are below.",
    ],
  ] as const) {
    const shown = await back(search);
    try {
      await ready(shown.page);
      await expect(shown.page.getByTestId("payment-return")).toHaveText(words);
      assert.equal(new URL(shown.page.url()).search, "");
      assert.deepEqual(shown.errors, []);
      assert.deepEqual(shown.unknown, []);
    } finally {
      await shown.close();
    }
  }
  assert.deepEqual(server.asked, []);

  // When the orders cannot be read, the order is not looked for and the screen says so. The reference
  // stays in the address until they can be read: "Try again" reads them, and the order is asked about
  // once.
  Object.assign(server, { paid: false, down: false, unread: true, asked: [] });
  const unread = await back("?reference=ORD-SYNTH-RETURN");
  try {
    await ready(unread.page);
    const notice = unread.page.getByTestId("payment-return");
    await expect(notice).toHaveText(
      'Your payment has not been checked yetYour orders could not be read, so the order you have come back from paying for has not been looked for. Use "Try again" below.',
    );
    assert.deepEqual(server.asked, []);
    assert.equal(new URL(unread.page.url()).search, "?reference=ORD-SYNTH-RETURN");
    server.unread = false;
    await unread.page.getByTestId("button-retry").click();
    await expect(notice).toHaveText(
      "Test purchase verifiedYour payment for Synthetic agreement is verified. Its order is below.Jump to this order",
    );
    assert.deepEqual(server.asked, [refresh]);
    assert.equal(new URL(unread.page.url()).search, "");
    assert.deepEqual(unread.unknown, []);
  } finally {
    await unread.close();
  }
});

test("an owned guided card starts its exact downloadable edition and keeps a denied start on Purchases", async () => {
  const edition = "10000000-0000-4000-8000-000000000013";
  const bought = "20000000-0000-4000-8000-000000000013";
  const title = GUIDED_SPECS_V1["TPL-13"].title;
  const listing = api.GetCustomerPurchasesResponse.parse({
    available: true,
    message: "Test purchases.",
    livePaymentsEnabled: false,
    ordersInTestMode: true,
    checkoutAvailable: true,
    liveRefundPolicy: null,
    purchaseCarriesToLaterEditions: true,
    bundles: [],
    orders: [],
    products: [],
    ownedDownloads: [
      {
        offerId: bought,
        edition: bought,
        title,
        downloadPath: "/api/workspace/manual-premium-templates/" + edition + "/download",
        carried: { boughtVersion: 1, version: 2 },
        guidedStart: { templateId: "TPL-13", edition },
      },
    ],
  });
  const starts: unknown[] = [];
  const fixture: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/workspace/form-documents") {
      starts.push(route.request().postDataJSON());
      await route.fulfill(
        starts.length === 1
          ? {
              status: 403,
              contentType: "application/json",
              body: JSON.stringify({
                error: "This edition is no longer available to start. Refresh My Templates.",
              }),
            }
          : {
              status: 201,
              contentType: "application/json",
              body: JSON.stringify(api.StartFormDocumentResponse.parse(document(1))),
            },
      );
    } else await except({ "GET /workspace/purchases": listing })(route, method, path, query);
  };
  const { page, close } = await phone("/workspace", fixture);
  try {
    await ready(page);
    await page.getByRole("link", { name: "My templates", exact: true }).click();
    await expect(page).toHaveURL(/\/workspace\/purchases\?view=templates$/);
    await expect(page.getByRole("heading", { level: 1, name: "My templates" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Your orders" })).toHaveCount(0);
    const mine = page.getByRole("region", { name: "My templates", exact: true });
    const btn = mine.getByRole("button", { name: "Start a document with " + title });
    await btn.click();
    await expect(mine.getByRole("alert")).toBeVisible();
    assert.ok(new URL(page.url()).pathname.endsWith("/workspace/purchases"));
    await btn.click();
    await expect(page).toHaveURL(new RegExp("/workspace/documents/" + DOCUMENT + "$"));
    assert.deepEqual(starts, [
      { templateId: "TPL-13", ownedEdition: edition },
      { templateId: "TPL-13", ownedEdition: edition },
    ]);
  } finally {
    await close();
  }
});

test("all 28 owned editions have original downloads and only their five guided starts in My templates", async () => {
  const paid = baselineTemplates.filter((template) => template.access === "premium");
  const ownedDownloads = paid.map((template, index) => {
    const edition = "30000000-0000-4000-8000-" + String(index + 1).padStart(12, "0");
    return {
      offerId: edition,
      edition,
      title: template.title,
      downloadVersion: 1,
      downloadPath: "/api/workspace/manual-premium-templates/" + edition + "/download",
      ...(template.guided && { guidedStart: { templateId: template.id, edition } }),
    };
  });
  const listing = api.GetCustomerPurchasesResponse.parse({
    ...(answers["GET /workspace/purchases"] as object),
    checkoutAvailable: false,
    orders: [],
    products: [],
    bundles: [],
    ownedDownloads,
  });
  const starts: unknown[] = [];
  const { page, close, errors, unknown } = await phone(
    "/workspace/purchases?view=templates",
    async (route, method, path, query) => {
      if (method === "POST" && path === "/workspace/form-documents") {
        starts.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: api.StartFormDocumentResponse.parse(document(1)) });
      }
      return except({ "GET /workspace/purchases": listing })(route, method, path, query);
    },
  );
  try {
    await ready(page);
    const mine = page.getByRole("region", { name: "My templates", exact: true });
    assert.equal(paid.length, 28);
    await expect(mine.getByRole("listitem")).toHaveCount(28);
    await expect(mine.getByRole("button", { name: /^Start a document with / })).toHaveCount(5);
    for (const file of ownedDownloads) {
      const card = mine
        .getByRole("listitem")
        .filter({ has: page.getByRole("heading", { name: file.title, exact: true }) });
      await expect(card.getByText("Edition 1", { exact: true })).toBeVisible();
      await expect(
        card.getByRole("link", { name: "Download original template for " + file.title, exact: true }),
      ).toHaveAttribute("href", file.downloadPath);
      await expect(card.getByTestId("start-owned-document")).toHaveCount(file.guidedStart ? 1 : 0);
    }
    await mine.getByRole("searchbox", { name: "Search by title" }).fill("non-disclosure");
    await expect(mine.getByRole("listitem")).toHaveCount(1);
    await expect(mine.getByTestId("start-owned-document")).toBeVisible();
    for (const file of ownedDownloads.filter((entry) => entry.guidedStart)) {
      await mine.getByRole("searchbox", { name: "Search by title" }).fill(file.title);
      await mine.getByRole("button", { name: "Start a document with " + file.title, exact: true }).click();
      await expect(page).toHaveURL(new RegExp("/workspace/documents/" + DOCUMENT + "$"));
      await expect(page.getByTestId("input-title")).toBeVisible();
      await page.goBack();
    }
    assert.deepEqual(
      starts,
      ownedDownloads.flatMap((file) =>
        file.guidedStart ? [{ templateId: file.guidedStart.templateId, ownedEdition: file.edition }] : [],
      ),
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("My Templates lists owned editions once, including older purchases and closed offers", async () => {
  const id = (suffix: number) => "00000000-0000-4000-8000-" + String(suffix).padStart(12, "0");
  const edition = (n: number, title: string, reviewed = false) => ({
    offerId: id(100 + n),
    edition: id(n),
    title,
    downloadPath: reviewed
      ? "/api/workspace/templates/" + id(n) + "/files/docx"
      : "/api/workspace/manual-premium-templates/" + id(n) + "/download",
  });
  const letter = edition(1, "Engagement letter");
  const budget = edition(2, "Budget planner", true);
  const otherLetter = edition(3, "Engagement letter");
  const current = {
    id: letter.offerId,
    title: letter.title,
    currency: "NGN",
    amountKobo: 250000,
    licenceVersion: "1.0",
    licenceText: "Synthetic licence.",
    taxTreatment: "Synthetic price.",
  };
  const listing = api.GetCustomerPurchasesResponse.parse({
    available: true,
    message: "Test purchases.",
    livePaymentsEnabled: false,
    ordersInTestMode: true,
    checkoutAvailable: true,
    liveRefundPolicy: null,
    purchaseCarriesToLaterEditions: true,
    bundles: [],
    orders: [],
    products: [current, { ...current, id: id(200), title: "Another template" }],
    ownedDownloads: [
      otherLetter,
      letter,
      budget,
      { ...letter, offerId: id(300), title: "Old listing title" },
    ],
  });
  const { page, errors, unknown, close } = await phone(
    "/workspace/purchases",
    except({ "GET /workspace/purchases": listing }),
  );
  try {
    await ready(page);
    const mine = page.getByRole("region", { name: "My templates", exact: true });
    const shop = page.getByRole("region", { name: "Template prices and licences" });
    const links = mine.getByRole("link");
    await expect(links).toHaveCount(3);
    assert.deepEqual(await mine.getByRole("heading", { level: 3 }).allTextContents(), [
      budget.title,
      letter.title,
      otherLetter.title,
    ]);
    assert.deepEqual(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href"))), [
      budget.downloadPath,
      letter.downloadPath,
      otherLetter.downloadPath,
    ]);
    await expect(
      mine.getByRole("link", { name: "Download original template for Budget planner" }),
    ).toBeVisible();
    await expect(shop.getByRole("heading", { level: 3 })).toHaveCount(1);
    await expect(shop.getByRole("heading", { name: /Another template/ })).toBeVisible();
    const search = mine.getByRole("searchbox", { name: "Search by title" });
    const clear = mine.getByRole("button", { name: "Clear search" });
    await search.fill("  GaGeMeNt  ");
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute("href", letter.downloadPath);
    await expect(links.nth(1)).toHaveAttribute("href", otherLetter.downloadPath);
    await expect(mine.getByRole("status")).toHaveText("2 editions available to download.");
    await search.fill("PLANNER");
    await expect(links).toHaveCount(1);
    await expect(links).toHaveAttribute("href", budget.downloadPath);
    await expect(mine.getByRole("status")).toHaveText("1 edition available to download.");
    await search.fill("Another template");
    await expect(links).toHaveCount(0);
    await expect(mine.getByRole("status")).toHaveText("No owned editions match your search.");
    await expect(shop.getByRole("heading", { name: /Another template/ })).toBeVisible();
    await clear.focus();
    await clear.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(links).toHaveCount(3);
    await search.fill("   ");
    await expect(links).toHaveCount(3);
    await clear.click();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "My Templates with several owned editions"), []);
    listing.products = [listing.products[0]!];
    await page.reload();
    await expect(shop).toContainText("Your workspace owns every template currently on sale.");
    listing.ownedDownloads = [];
    await page.reload();
    await search.fill("Engagement letter");
    await expect(mine).toContainText("Your workspace has no premium templates available to download.");
    await expect(links).toHaveCount(0);
    await expect(shop.getByRole("heading", { name: /Engagement letter/ })).toBeVisible();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("purchase history offers the exact owned file on a verified order and keeps its receipt after access ends", async () => {
  const listing = api.GetCustomerPurchasesResponse.parse(answers["GET /workspace/purchases"]);
  const paid = listing.orders[0]!;
  const edition = paid.contentVersionId!;
  const downloadPath = "/api/workspace/manual-premium-templates/" + edition + "/download";
  listing.ownedDownloads = [
    "00000000-0000-4000-8000-00000000a301",
    "00000000-0000-4000-8000-00000000a302",
  ].map((offerId) => ({ offerId, edition, title: paid.title, downloadPath }));
  listing.orders.push(
    {
      ...paid,
      id: "00000000-0000-4000-8000-00000000a102",
      reference: "ORD-SYNTH-2",
      contentVersionId: "00000000-0000-4000-8000-00000000a202",
      editions: [{ contentVersionId: "00000000-0000-4000-8000-00000000a202", title: paid.title }],
      // Made while the owner's rule said a purchase covers only the edition bought (ADM-006).
      carriesToLaterEditions: false,
    },
    { ...paid, id: "00000000-0000-4000-8000-00000000a103", reference: "ORD-SYNTH-3", status: "reversed" },
    {
      ...paid,
      id: "00000000-0000-4000-8000-00000000a104",
      reference: "ORD-SYNTH-4",
      status: "created",
      receiptReference: null,
    },
  );
  const { page, errors, unknown, close } = await phone(
    "/workspace/purchases",
    except({ "GET /workspace/purchases": listing }),
  );
  try {
    const history = page.getByRole("region", { name: "Your orders" });
    const order = history
      .getByRole("article")
      .filter({ has: page.getByText(paid.reference, { exact: true }) });
    const download = history.getByRole("link", {
      name: "Download original template for " + paid.title,
      exact: true,
    });
    // PAY-009: the receipt downloads as a file, by a plain link to the order's own receipt.
    const receipt = order.getByRole("link", {
      name: `Download test receipt (PDF) for order ${paid.reference}`,
    });
    await expect(download).toHaveCount(1);
    await expect(
      order.getByRole("link", { name: "Download original template for " + paid.title }),
    ).toHaveAttribute("href", downloadPath);
    await expect(receipt).toBeVisible();
    await expect(receipt).toHaveText("Test receipt (PDF)");
    await expect(receipt).toHaveAttribute("href", `/api/workspace/orders/${paid.id}/receipt/file`);
    // It says what the receipt is not, and what became of its email, in the delivery log's words.
    await expect(order.getByTestId("order-receipt-note")).toHaveText(
      "This is Valo's receipt for a test purchase. It is not a live payment, a business invoice, a government receipt or an official tax invoice. " +
        "Receipt email: On hold. Valo is not sending emails yet. Nothing has been emailed.",
    );
    // An order the log holds no message for says that nothing was emailed, and an unpaid order has no receipt.
    await expect(
      history
        .getByRole("article")
        .filter({ has: page.getByText("ORD-SYNTH-2", { exact: true }) })
        .getByTestId("order-receipt-message"),
    ).toHaveText("Receipt email: none. Valo emailed nothing about it.");
    const unpaid = history
      .getByRole("article")
      .filter({ has: page.getByText("ORD-SYNTH-4", { exact: true }) });
    await expect(unpaid.getByTestId("order-receipt-download")).toHaveCount(0);
    await expect(unpaid.getByTestId("order-receipt-note")).toHaveCount(0);
    // Each order shows the access rule it recorded when it was made.
    await expect(order.getByTestId("order-later-editions")).toHaveText("Included at no further charge");
    await expect(
      history
        .getByRole("article")
        .filter({ has: page.getByText("ORD-SYNTH-2", { exact: true }) })
        .getByTestId("order-later-editions"),
    ).toHaveText("Not included: this order covers the edition bought, while it stays released");
    listing.ownedDownloads = [];
    await page.reload();
    await expect(receipt).toBeVisible();
    await expect(download).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
  // While the delivery log cannot be read, the orders are still shown, and a receipt says nothing of its
  // email rather than that none was sent.
  const unread = await phone("/workspace/purchases", async (route, method, apiPath, query) => {
    if (`${method} ${apiPath}` === "GET /workspace/messages")
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: '{"error":"Synthetic failure"}',
      });
    else await except({ "GET /workspace/purchases": listing })(route, method, apiPath, query);
  });
  try {
    const order = unread.page
      .getByRole("region", { name: "Your orders" })
      .getByRole("article")
      .filter({ has: unread.page.getByText(paid.reference, { exact: true }) });
    await expect(order.getByTestId("order-receipt-download")).toBeVisible();
    await expect(order.getByTestId("order-receipt-note")).toHaveText(
      "This is Valo's receipt for a test purchase. It is not a live payment, a business invoice, a government receipt or an official tax invoice.",
    );
    await expect(order.getByTestId("order-receipt-message")).toHaveCount(0);
    assert.deepEqual(unread.unknown, []);
  } finally {
    await unread.close();
  }
});

// WRK-003: "... and a delivery log." The workspace's log of every message, in the customer's words. No
// message is called sent or delivered, and one Valo only recorded is said not to have been emailed
// (docs/architecture/messages.md, slice 1b).
test("the messages screen says in plain words what has happened to each message and reminder, calls none of them sent, calls delivered only one the email service reported as delivered, and says of a message Valo only recorded that nothing was emailed", async () => {
  const message = (n: number, fields: Record<string, unknown>) => ({
    id: `00000000-0000-4000-8000-00000000d20${n}`,
    kind: "purchase_receipt",
    orderId: "00000000-0000-4000-8000-00000000a101",
    orderReference: "ORD-SYNTH-1",
    refundReference: null,
    noticesDay: null,
    forYou: true,
    status: "queued",
    reason: null,
    attempts: 0,
    createdAt: at(12),
    lastAttemptAt: null,
    nextAttemptAt: null,
    acceptedAt: null,
    delivery: null,
    deliveryAt: null,
    ...fields,
  });
  /** A message an email service accepted on `day`, and what that service reported about it since. */
  const reported = (n: number, day: number, delivery: string) =>
    message(n, {
      status: "accepted",
      attempts: 1,
      createdAt: at(day),
      lastAttemptAt: at(day),
      acceptedAt: at(day),
      delivery,
      deliveryAt: at(day),
    });
  const records = api.ListWorkspaceMessagesResponse.parse([
    message(1, { status: "held", reason: "SENDER_NOT_CONFIGURED", createdAt: at(24), nextAttemptAt: at(25) }),
    message(2, {
      status: "recorded",
      attempts: 1,
      createdAt: at(23),
      lastAttemptAt: at(23),
      acceptedAt: at(23),
    }),
    message(3, {
      kind: "refund_processed",
      refundReference: "RFD-SYNTH-1",
      forYou: false,
      status: "accepted",
      attempts: 1,
      createdAt: at(22),
      lastAttemptAt: at(22),
      acceptedAt: at(22),
    }),
    message(4, {
      status: "failed",
      reason: "ATTEMPT_LIMIT_REACHED",
      attempts: 5,
      createdAt: at(21),
      lastAttemptAt: at(21),
    }),
    message(5, {
      orderId: null,
      orderReference: null,
      status: "cancelled",
      reason: "ORDER_NOT_VERIFIED",
      createdAt: at(20),
    }),
    message(6, {
      status: "queued",
      reason: "SENDER_DID_NOT_TAKE",
      attempts: 2,
      createdAt: at(19),
      lastAttemptAt: at(19),
      nextAttemptAt: at(26),
    }),
    reported(7, 18, "delivered"),
    reported(8, 17, "bounced"),
    reported(9, 16, "undelivered"),
    // A day's notices of changes that affect the workspace, which Valo only recorded the morning after.
    message(10, {
      id: "00000000-0000-4000-8000-00000000d2a0",
      kind: "notices_digest",
      orderId: null,
      orderReference: null,
      noticesDay: "2026-11-14",
      status: "recorded",
      attempts: 1,
      createdAt: at(15),
      lastAttemptAt: at(15),
      acceptedAt: at(15),
    }),
  ]);
  const reminders = api.ListRemindersResponse.parse(answers["GET /workspace/reminders"]);
  const row = (page: Page, n: number) => page.getByTestId(`row-message-${records[n - 1]!.id}`);
  {
    const { page, errors, unknown, close } = await desktop(
      "/workspace/messages",
      except({ "GET /workspace/messages": records }),
    );
    try {
      await ready(page);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Messages from Valo");
      await expect(page.getByTestId("text-messages-intro")).toHaveText(
        "Each message Valo owes this workspace about a purchase, a refund or a change that affects it, and each reminder about a task, with what has happened to it. " +
          "A message is shown as delivered only when the email service reports that it was. Until then, the most Valo knows is that an email service accepted it.",
      );
      // Newest first, the reminder among the messages.
      const rows = page.getByTestId("list-messages").locator("> li");
      await expect(rows).toHaveCount(11);
      assert.deepEqual(
        await rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-testid"))),
        [`row-reminder-${reminders[0]!.id}`, ...records.map((record) => `row-message-${record.id}`)],
      );
      // A day's notices: headed by the day they are about, with where the notices themselves are.
      await expect(row(page, 10).locator("p").first()).toHaveText(
        "Changes on 14 Nov 2026 that affect your workspace",
      );
      await expect(row(page, 10)).toContainText("15 Nov 2026, 10:00 · For you");
      await expect(row(page, 10).locator(".pill")).toHaveText("Not emailed");
      await expect(row(page, 10)).toContainText("The notices themselves are on your Workspace page.");
      await expect(row(page, 10).getByRole("link", { name: "Go to Workspace" })).toHaveAttribute(
        "href",
        "/workspace",
      );
      await expect(row(page, 10).getByRole("link", { name: "Go to Purchases" })).toHaveCount(0);

      // Waiting because nothing is emailed yet. The receipt itself is where it always is.
      await expect(row(page, 1)).toContainText("Receipt for order ORD-SYNTH-1");
      await expect(row(page, 1)).toContainText("24 Nov 2026, 10:00 · For you");
      await expect(row(page, 1)).toContainText("Valo is not sending emails yet. Nothing has been emailed.");
      await expect(row(page, 1)).toContainText("Valo looks at this again after 25 Nov 2026, 10:00.");
      await expect(row(page, 1)).toContainText("The receipt itself is on your Purchases page.");
      await expect(row(page, 1).getByRole("link", { name: "Go to Purchases" })).toHaveAttribute(
        "href",
        "/workspace/purchases#order-00000000-0000-4000-8000-00000000a101",
      );
      await expect(row(page, 1).locator(".pill")).toHaveText("On hold");
      // A message Valo only recorded: nothing was emailed, and it is not called accepted, sent or tried.
      await expect(row(page, 2).locator(".pill")).toHaveText("Not emailed");
      await expect(row(page, 2)).toContainText(
        "Nothing was emailed: Valo was not sending emails when this message was due.",
      );
      assert.doesNotMatch(await row(page, 2).innerText(), /accept|delivered|\bsent\b|Tried/i);
      // The email service took a refund's notice for another member. That is not called sent, or delivered.
      await expect(row(page, 3)).toContainText("Refund notice for order ORD-SYNTH-1");
      await expect(row(page, 3)).toContainText(
        "22 Nov 2026, 10:00 · For another member of this workspace · Refund RFD-SYNTH-1",
      );
      await expect(row(page, 3).locator(".pill")).toHaveText("Accepted by email service");
      await expect(row(page, 3)).toContainText(
        "The email service accepted this message. That does not show it reached your inbox.",
      );
      await expect(row(page, 3)).toContainText("Tried once. Last tried 22 Nov 2026, 10:00.");
      await expect(row(page, 3)).toContainText("The refund itself is on your Purchases page.");
      assert.doesNotMatch(await row(page, 3).innerText(), /delivered|\bsent\b/i);
      // Five tries and no more: the customer cannot clear this alone, so the way to report it is here.
      await expect(row(page, 4).locator(".pill")).toHaveText("Not confirmed");
      await expect(row(page, 4)).toContainText(
        "Valo tried five times and stopped. The email service did not confirm that it accepted this message.",
      );
      await expect(row(page, 4)).toContainText("Tried 5 times. Last tried 21 Nov 2026, 10:00.");
      await expect(row(page, 4).getByRole("link", { name: "Report a problem" })).toHaveAttribute(
        "href",
        "/support",
      );
      // Cancelled, about an order the workspace no longer holds, which is not named.
      await expect(row(page, 5).locator("p").first()).toHaveText("Receipt");
      await expect(row(page, 5).locator(".pill")).toHaveText("Cancelled");
      await expect(row(page, 5)).toContainText(
        "This order's payment is no longer recorded as verified, so no message is sent about it.",
      );
      // Not taken yet, and to be tried again with the same message.
      await expect(row(page, 6).locator(".pill")).toHaveText("Waiting");
      await expect(row(page, 6)).toContainText(
        "The email service did not confirm that it accepted this message. Valo will try again, and asks for this same message to be sent, not a second one.",
      );
      await expect(row(page, 6)).toContainText(
        "Tried 2 times. Last tried 19 Nov 2026, 10:00.Valo tries again after 26 Nov 2026, 10:00.",
      );
      // The email service reported that it delivered this one. Only then is a message called delivered, and
      // the row says who says so, when, and what Valo cannot see.
      await expect(row(page, 7).locator(".pill")).toHaveText("Delivered");
      await expect(row(page, 7)).toContainText(
        "The email service reports that this message was delivered. Valo cannot see whether it was opened, or which folder it went to.",
      );
      await expect(row(page, 7)).toContainText("The email service reported this on 18 Nov 2026, 10:00.");
      assert.doesNotMatch(await row(page, 7).innerText(), /\bsent\b|\bread\b/i);
      // One that came back says the address may be wrong. Valo's staff cannot clear that, so no report is offered.
      await expect(row(page, 8).locator(".pill")).toHaveText("Not delivered");
      await expect(row(page, 8)).toContainText(
        "The email service reports that this message came back: the address did not take it. The email address may be wrong or no longer in use.",
      );
      await expect(row(page, 8).getByRole("link", { name: "Report a problem" })).toHaveCount(0);
      // One the email service could not send is Valo's to look at.
      await expect(row(page, 9).locator(".pill")).toHaveText("Not delivered");
      await expect(row(page, 9)).toContainText("The email service could not send this message.");
      await expect(row(page, 9).getByRole("link", { name: "Report a problem" })).toHaveAttribute(
        "href",
        "/support",
      );
      // No message the email service made no report about is called delivered, or not delivered.
      for (const n of [1, 2, 3, 4, 5, 6])
        assert.doesNotMatch(await row(page, n).innerText(), /delivered/i, `message ${n}`);
      // The reminder, in the reminders' own words, with the way to its own page.
      const reminder = page.getByTestId(`row-reminder-${reminders[0]!.id}`);
      await expect(reminder).toContainText("Reminder: Synthetic task 1");
      await expect(reminder).toContainText("Planned for 25 Nov 2026, 10:00");
      await expect(reminder.locator(".pill")).toHaveText("On hold");
      await expect(reminder.getByRole("link", { name: "Go to Reminders" })).toHaveAttribute(
        "href",
        "/workspace/reminders",
      );

      // None of the system's own words.
      const shown = (await page.locator("main").innerText()).replace(/\s+/g, " ");
      assert.doesNotMatch(
        shown,
        /provider|dispatch|\bserver\b|outbox|stand-in|\bsender\b|queue|[A-Z]{3,}_[A-Z]/i,
      );
      assert.deepEqual((await wcagFailures(page)).failures, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(unknown, []);
    } finally {
      await close();
    }
  }
  const { page, errors, unknown, close } = await phone(
    "/workspace/messages",
    except({ "GET /workspace/messages": records }),
  );
  try {
    await ready(page);
    assert.deepEqual(await phoneProblems(page, "the messages, with eleven in the log"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// The purchases screen with nothing for sale and nothing ordered, which is how it opens while no
// document is published with a price. The other tests give the screen an order, so its list with
// no order had never been drawn.
test("with nothing for sale and no order, the purchases screen says so in plain words, keeps what a saved order and a checkout here do not mean, and fits a phone", async () => {
  const { page, errors, unknown, close } = await phone(
    "/workspace/purchases",
    except({
      "GET /workspace/purchases": api.GetCustomerPurchasesResponse.parse({
        available: true,
        message: "Synthetic test fixture: a note in the server's own words.",
        ownedDownloads: [],
        livePaymentsEnabled: false,
        ordersInTestMode: true,
        checkoutAvailable: true,
        liveRefundPolicy: null,
        purchaseCarriesToLaterEditions: true,
        bundles: [],
        orders: [],
        products: [],
      }),
    }),
  );
  try {
    await ready(page);
    const main = page.locator("main");
    // PAY-003: "a browser success URL alone cannot unlock a template".
    await expect(page.getByTestId("text-purchases-message")).toHaveText(
      "Your orders, their receipts and the licences you accepted are listed here. A saved order is not proof of payment, and neither is coming back from the payment page.",
    );
    // What is switched off, and what a checkout on this screen is.
    await expect(main).toContainText("Real payments are switched off");
    await expect(main).toContainText(
      "Only test checkout is available here. Do not enter a real card, or real or confidential customer details. A receipt sent by email is not shown as delivered unless its delivery is confirmed.",
    );
    await expect(page.getByRole("heading", { name: "Template prices and licences" })).toBeVisible();
    await expect(page.getByTestId("text-nothing-to-buy")).toHaveText(
      "Nothing can be bought yet. A document is listed here once it is published with a price and a licence. The documents you have made, and their files, stay in your workspace.",
    );
    await expect(page.getByRole("heading", { name: "Your orders" })).toBeVisible();
    const empty = page.getByTestId("status-empty");
    await expect(empty).toContainText("No orders yet");
    await expect(empty).toContainText(
      "An order appears here once you choose a document to buy and accept its licence. Saving an order does not pay for it.",
    );
    await expect(empty.getByRole("link", { name: "Back to Home" })).toHaveAttribute("href", "/workspace");
    // The system's own words for these are gone, and the server's note is not printed.
    const shown = (await main.innerText()).replace(/\s+/g, " ");
    assert.doesNotMatch(
      shown,
      /released documents|approved prices|commercial licences|private exports|test-mode|delivery evidence|checkout return|server's own words/i,
    );
    assert.deepEqual(oldWordsIn(shown), []);
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the purchases screen with nothing on it"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// AI-001: "unsupported customer legal requests are directed to a scoped published resource, official
// authority or independent adviser; no adviser availability is implied." The sentence is the one the
// server adds to such a reply (its database test shows that); the screen shows it and offers no save.
test("a drafting request the assistant does not take says so, shows where to go instead, offers no adviser and no save, and leads to a new request", async () => {
  const redirect =
    "This request exceeds the four bounded business tasks. Use a scoped published resource, official authority or independent adviser; no adviser availability is implied.";
  const unsupported = api.GetCustomerAIDraftResponse.parse({
    ...(answers[`GET /workspace/ai-drafts/${DRAFT}`] as object),
    status: "unsupported",
    limitations: ["Synthetic test fixture limitation.", redirect, legalRequestReplies.legal_document],
  });
  const { page, errors, unknown, close } = await desktop(
    `/workspace/ai/${DRAFT}`,
    except({ [`GET /workspace/ai-drafts/${DRAFT}`]: unsupported }),
  );
  try {
    await ready(page);
    const main = page.locator("main");
    await expect(main).toContainText("Unsupported");
    await expect(main).toContainText("This request cannot be drafted by Valo. Nothing was generated.");
    await expect(main.getByText(redirect)).toBeVisible();
    // For a legal document, where to go: Valo's documents or a lawyer the customer chooses, and
    // links to the library and to the official bodies the guidance page lists (AI-001).
    await expect(main.getByText(legalRequestReplies.legal_document)).toBeVisible();
    await expect(page.getByTestId("link-unsupported-library")).toHaveAttribute("href", "/library");
    await expect(page.getByTestId("link-unsupported-official-bodies")).toHaveAttribute("href", "/compliance");
    await expect(page.getByTestId("button-accept-draft")).toHaveCount(0);
    const next = page.getByTestId("link-new-request");
    await expect(next).toHaveText("Start a new request");
    await expect(next).toHaveAttribute("href", "/workspace/ai");
    const shown = (await main.innerText()).replace(/\s+/g, " ");
    assert.doesNotMatch(
      shown,
      /\b(book|contact|call|speak|talk)\b.{0,25}\b(adviser|advisor|lawyer)|\b(adviser|advisor|lawyer)s? (is|are) (available|ready|on hand)/i,
    );
    assert.deepEqual((await wcagFailures(page)).failures, []);
    await next.click();
    await expect(page).toHaveURL(/\/workspace\/ai$/);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

/** A server for the editor's saves: it holds `held()` and refuses a save made from an older version
 * with 409 and the version it holds, as the API does (EDT-004). `GET` answers with the version it
 * holds, under `titleAt(version)`. Every save it is sent is kept in `sent`. */
function documentServer(titleAt: (version: number) => string = () => "Synthetic invoice") {
  const sent: { expectedRevision: number; title: string }[] = [];
  const state = { held: 3, down: false };
  const json = (route: Parameters<Api>[0], status: number, body: unknown) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  const serve: Api = async (route, method, path, query) => {
    // With the connection down nothing reaches the server.
    if (state.down) return route.abort("internetdisconnected");
    if (method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      const body = route.request().postDataJSON() as (typeof sent)[number];
      sent.push(body);
      if (body.expectedRevision !== state.held)
        return json(route, 409, {
          error: "This document was saved somewhere else after you opened it. Your text here was not saved.",
          currentRevision: state.held,
        });
      state.held += 1;
      return json(route, 200, api.SaveDocumentResponse.parse({ ...document(state.held), title: body.title }));
    }
    if (method === "GET" && path === `/workspace/documents/${DOCUMENT}`)
      return json(
        route,
        200,
        api.GetDocumentResponse.parse({ ...document(state.held), title: titleAt(state.held) }),
      );
    await answer(route, method, path, query);
  };
  return { sent, state, serve };
}

test("a slow document save sends the edits made while waiting exactly once on the returned revision", async () => {
  const server = documentServer();
  let release = () => {};
  const first = new Promise<void>((done) => (release = done));
  let attempts = 0;
  const { page, errors, unknown, close } = await desktop(
    `/workspace/documents/${DOCUMENT}`,
    async (route, method, path, query) => {
      if (method === "PATCH" && ++attempts === 1) await first;
      await server.serve(route, method, path, query);
    },
  );
  try {
    await ready(page);
    const title = page.getByTestId("input-title");
    await title.fill("Synthetic first edit");
    await title.press("Control+s");
    await expect.poll(() => attempts).toBe(1);
    await title.fill("Synthetic second edit");
    await title.press("Control+s");
    await expect(page.getByTestId("status-save")).toHaveText("Saving");
    release();
    await expect(page.getByTestId("status-save")).toHaveText("Saved · version 5");
    assert.deepEqual(
      server.sent.map(({ expectedRevision, title }) => [expectedRevision, title]),
      [
        [3, "Synthetic first edit"],
        [4, "Synthetic second edit"],
      ],
    );
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    release();
    await close();
  }
});

test("an expired document session clears the draft and cannot retry a save", async () => {
  const server = documentServer();
  let attempts = 0;
  const { page, errors, unknown, close } = await desktop(
    `/workspace/documents/${DOCUMENT}`,
    async (route, method, path, query) => {
      if (method === "PATCH") {
        attempts++;
        await route.fulfill({ status: 401, json: { error: "Synthetic expired session." } });
      } else await server.serve(route, method, path, query);
    },
  );
  try {
    await ready(page);
    const title = page.getByTestId("input-title");
    await title.fill("Synthetic private draft");
    await title.press("Control+s");
    await expect(page.getByText(/Your session ended or changed/)).toBeVisible();
    await expect(title).toHaveCount(0);
    await expect(page.getByTestId("status-save")).toHaveCount(0);
    assert.equal(attempts, 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-004: "two open tabs cannot silently overwrite each other". The server refuses a save made from
// an older version. The editor says so with the version now saved, stops saving, keeps what was
// typed, and saves it as the newest version only when the customer asks.
test("when the document was saved somewhere else, the editor says so with the version now saved, stops saving, keeps what was typed, and saves it as the newest version only when asked", async () => {
  const server = documentServer((v) =>
    v > 3 ? "Synthetic invoice, saved in another tab" : "Synthetic invoice",
  );
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, server.serve);
  try {
    await ready(page);
    const title = page.getByTestId("input-title"),
      status = page.getByTestId("status-save"),
      conflict = page.getByTestId("notice").filter({ hasText: "Changed somewhere else" });
    await expect(status).toHaveText("Saved · version 3");
    // Another tab saves twice after this one opened version 3.
    server.state.held = 5;
    await title.fill("Synthetic invoice, typed here");
    await expect.poll(() => server.sent.length).toBe(1);
    assert.equal(server.sent[0]!.expectedRevision, 3);
    await expect(status).toHaveText("Not saved — changed somewhere else");
    await expect(conflict.locator("p").first()).toHaveText("Changed somewhere else — now at version 5");
    await expect(conflict).toContainText("What you typed here is still on the screen and has not been lost.");
    await expect(title).toHaveValue("Synthetic invoice, typed here");
    // Nothing more is saved on its own while the two versions differ. The wait is longer than the
    // autosave's.
    await title.fill("Synthetic invoice, typed here, and more");
    await page.waitForTimeout(2200);
    assert.equal(server.sent.length, 1);
    await expect(status).toHaveText("Not saved — changed somewhere else");
    // A failed read must leave the conflict open. Cached version 3 cannot substitute for version 5.
    server.state.down = true;
    await conflict.getByTestId("button-keep-mine").click();
    await expect(conflict.getByRole("alert")).toContainText("The newest version could not be loaded");
    await expect(title).toHaveValue("Synthetic invoice, typed here, and more");
    assert.equal(server.sent.length, 1);
    server.state.down = false;
    // Asked to, the editor saves what was typed over the newest version, and says so.
    await conflict.getByTestId("button-keep-mine").click();
    await expect(status).toHaveText("Saved · version 6");
    assert.equal(server.sent.length, 2);
    assert.deepEqual(
      { expectedRevision: server.sent[1]!.expectedRevision, title: server.sent[1]!.title },
      { expectedRevision: 5, title: "Synthetic invoice, typed here, and more" },
    );
    await expect(title).toHaveValue("Synthetic invoice, typed here, and more");
    await expect(conflict).toHaveCount(0);
    assert.deepEqual(oldWordsIn(await page.locator("main").innerText()), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("when the document was saved somewhere else, the customer can load the newest version instead: the editor asks first, keeping changes nothing, and going ahead shows the newest version without saving anything", async () => {
  const server = documentServer((v) =>
    v > 3 ? "Synthetic invoice, saved in another tab" : "Synthetic invoice",
  );
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, server.serve);
  try {
    await ready(page);
    const title = page.getByTestId("input-title"),
      status = page.getByTestId("status-save"),
      dialog = page.getByTestId("dialog-confirm");
    server.state.held = 5;
    await title.fill("Synthetic invoice, typed here");
    await expect(status).toHaveText("Not saved — changed somewhere else");
    await page.getByTestId("button-load-theirs").click();
    await expect(dialog.locator("h2")).toHaveText("Discard what you typed here?");
    await dialog.getByTestId("button-keep").click();
    await expect(dialog).toBeHidden();
    await expect(title).toHaveValue("Synthetic invoice, typed here");
    await expect(status).toHaveText("Not saved — changed somewhere else");
    await page.getByTestId("button-load-theirs").click();
    await dialog.getByTestId("button-confirm").click();
    await expect(title).toHaveValue("Synthetic invoice, saved in another tab");
    await expect(status).toHaveText("Saved · version 5");
    await page.waitForTimeout(2200);
    assert.equal(server.sent.length, 1, "loading the newest version saves nothing");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-004: "show saving/saved/offline states". The editor's saves go out even offline, so a save
// made then fails, and the editor saves again on its own when the connection returns.
test("offline, the editor says so; a save that cannot go out says it is not saved and keeps what was typed; and when the connection returns the editor saves what was typed on its own", async () => {
  const server = documentServer();
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, server.serve);
  try {
    await ready(page);
    const title = page.getByTestId("input-title"),
      status = page.getByTestId("status-save"),
      offline = page.getByTestId("notice").filter({ hasText: "You are offline" }),
      failed = page.locator('p[role="alert"]', { hasText: "What you typed is still here." });
    await expect(status).toHaveText("Saved · version 3");
    server.state.down = true;
    await page.context().setOffline(true);
    await expect(offline).toContainText(
      "Keep editing — your changes stay in this browser tab and will save automatically when your connection returns.",
    );
    await title.fill("Synthetic invoice, typed offline");
    await expect(status).toHaveText("Not saved");
    await expect(failed).toHaveText(
      "You seem to be offline. Reconnect and try again. What you typed is still here.",
    );
    await expect(title).toHaveValue("Synthetic invoice, typed offline");
    assert.equal(server.sent.length, 0);
    server.state.down = false;
    await page.context().setOffline(false);
    await expect(status).toHaveText("Saved · version 4");
    assert.deepEqual(server.sent, [
      { ...server.sent[0]!, expectedRevision: 3, title: "Synthetic invoice, typed offline" },
    ]);
    await expect(offline).toHaveCount(0);
    await expect(failed).toHaveCount(0);
    await expect(title).toHaveValue("Synthetic invoice, typed offline");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-004: "retry preserves unsaved text in memory".
test("a save the server could not take says what happened, keeps what was typed, and Retry sends exactly what is on the screen", async () => {
  const server = documentServer();
  let refuse = true;
  const serve: Api = async (route, method, path, query) => {
    if (refuse && method === "PATCH" && path === `/workspace/documents/${DOCUMENT}`) {
      refuse = false;
      return route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "Synthetic test fixture: saving is briefly unavailable." }),
      });
    }
    await server.serve(route, method, path, query);
  };
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, serve);
  try {
    await ready(page);
    const title = page.getByTestId("input-title"),
      status = page.getByTestId("status-save");
    await title.fill("Synthetic invoice, kept through a failed save");
    await expect(status).toHaveText("Not saved");
    await expect(page.locator('p[role="alert"]', { hasText: "What you typed is still here." })).toHaveText(
      "Synthetic test fixture: saving is briefly unavailable. What you typed is still here.",
    );
    await expect(title).toHaveValue("Synthetic invoice, kept through a failed save");
    assert.equal(server.sent.length, 0);
    await page.getByTestId("button-retry-save").click();
    await expect(status).toHaveText("Saved · version 4");
    assert.equal(server.sent.length, 1);
    assert.equal(server.sent[0]!.title, "Synthetic invoice, kept through a failed save");
    assert.equal(server.sent[0]!.expectedRevision, 3);
    await expect(page.getByTestId("button-retry-save")).toHaveCount(0);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-003: "Support section-level text editing, undo, preview and a clear draft status."
test("undo and redo step back and forward through the editor's changes, with the buttons and with the keyboard outside a text box, and each step is saved as shown", async () => {
  const server = documentServer();
  const { page, errors, unknown, close } = await desktop(`/workspace/documents/${DOCUMENT}`, server.serve);
  try {
    await ready(page);
    const title = page.getByTestId("input-title"),
      status = page.getByTestId("status-save"),
      undo = page.getByTestId("button-undo"),
      redo = page.getByTestId("button-redo");
    await expect(undo).toBeDisabled();
    await expect(redo).toBeDisabled();
    // Two changes, far enough apart to be two steps.
    await title.fill("Synthetic invoice, first change");
    await page.waitForTimeout(900);
    await title.fill("Synthetic invoice, second change");
    await undo.click();
    await expect(title).toHaveValue("Synthetic invoice, first change");
    await expect(redo).toBeEnabled();
    await redo.click();
    await expect(title).toHaveValue("Synthetic invoice, second change");
    // The keyboard, with focus outside a text box, where the browser's own undo does not apply.
    await page.getByTestId("status-save").click();
    await page.keyboard.press("Control+z");
    await expect(title).toHaveValue("Synthetic invoice, first change");
    await page.keyboard.press("Control+z");
    await expect(title).toHaveValue("Synthetic invoice");
    await expect(undo).toBeDisabled();
    await page.keyboard.press("Control+Shift+z");
    await expect(title).toHaveValue("Synthetic invoice, first change");
    // What is saved is what the screen shows.
    await expect(status).toHaveText(/^Saved · version \d+$/);
    assert.equal(server.sent.at(-1)!.title, "Synthetic invoice, first change");
    assert.equal(server.sent.at(-1)!.expectedRevision, server.state.held - 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// EDT-003: "Support section-level text editing, undo, preview and a clear draft status." On a phone
// the editor keeps a bar of its own at the foot of the screen.
test("on a phone, the editor's bar switches between editing and the preview and says which, saves what is on the screen at once and once, and applies amounts typed and not applied", async () => {
  const server = documentServer();
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let saves = 0;
  const { page, errors, unknown, close } = await phone(
    `/workspace/documents/${DOCUMENT}`,
    async (route, method, path, query) => {
      // The first save, the one the bar's button sends, stays on its way until the test lets it finish.
      if (method === "PATCH" && ++saves === 1) await held;
      await server.serve(route, method, path, query);
    },
  );
  try {
    await ready(page);
    // With motion reduced the site does not scroll smoothly, so the bar's buttons are pressed with the
    // page at rest, not while it is still on its way to the box just typed in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const bar = page.getByTestId("bar-mobile-editor"),
      toggle = bar.getByTestId("button-mobile-toggle-preview"),
      apply = bar.getByTestId("button-mobile-apply-financial"),
      save = bar.getByTestId("button-mobile-save"),
      status = page.getByTestId("status-save"),
      title = page.getByTestId("input-title");
    await expect(bar).toBeVisible();
    await expect(bar).toHaveAttribute("aria-label", "Quick document actions");
    await expect(bar.getByTestId("link-mobile-export")).toHaveAttribute("href", "#private-exports");
    // With everything saved the bar offers neither to save nor to apply.
    await expect(status).toHaveText("Saved · version 3");
    await expect(save).toHaveCount(0);
    await expect(apply).toHaveCount(0);

    // Its first button opens the preview and then says it leads back; pressed again, it returns to
    // editing.
    await expect(toggle).toHaveText("Preview");
    await toggle.click();
    await expect(toggle).toHaveText("Back to edit");
    await expect(page.getByTestId("tab-preview")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#editor-preview-panel")).toBeVisible();
    await expect(page.locator("#editor-edit-panel")).toBeHidden();
    await expect(page.getByTestId("preview-doc")).toBeVisible();
    await expect(page.getByTestId("input-field-notes")).toHaveCount(0);
    await toggle.click();
    await expect(toggle).toHaveText("Preview");
    await expect(page.getByTestId("tab-edit")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#editor-edit-panel")).toBeVisible();
    await expect(page.locator("#editor-preview-panel")).toBeHidden();
    await expect(page.getByTestId("input-field-notes")).toBeVisible();

    // A change not saved: the bar's button saves what is on the screen at once, and while that save
    // is on its way it is not offered again. What is typed meanwhile is saved after it, once.
    // The page's clock stands still from the edit until that save is on its way, so the editor's
    // autosave cannot send it in the button's place: only the button can. It stops a second ahead,
    // as the clock moves only forward.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await title.fill("Synthetic invoice, typed on a phone");
    await expect(save).toHaveText("Save");
    await save.click();
    await expect.poll(() => saves).toBe(1);
    await expect(status).toHaveText("Saving");
    await expect(save).toHaveCount(0);
    await page.clock.resume();
    await title.fill("Synthetic invoice, typed on a phone, and more");
    release();
    await expect(status).toHaveText("Saved · version 5", { timeout: 15_000 });
    // Nothing more is saved. The wait is longer than the autosave's.
    await page.waitForTimeout(2200);
    assert.deepEqual(
      server.sent.map(({ expectedRevision, title }) => [expectedRevision, title]),
      [
        [3, "Synthetic invoice, typed on a phone"],
        [4, "Synthetic invoice, typed on a phone, and more"],
      ],
    );
    await expect(save).toHaveCount(0);

    // An amount typed and not applied: the bar offers to apply it in place of saving, and applying it
    // puts it in the document's tables, which are then saved.
    const price = page.getByTestId("input-doc-price-0");
    await price.fill("250");
    await expect(apply).toHaveText("Apply totals");
    await expect(save).toHaveCount(0);
    await apply.click();
    await expect(apply).toHaveCount(0);
    await expect(page.getByTestId("status-financial-unsaved")).toHaveCount(0);
    await expect(price).toHaveValue("250");
    await expect(status).toHaveText("Saved · version 6", { timeout: 15_000 });
    assert.equal(server.sent.length, 3);
    const applied = server.sent[2] as unknown as {
      expectedRevision: number;
      title: string;
      content: {
        financialInput: { lines: { unitPriceKobo: string }[] };
        blocks: { id: string; rows: string[][] }[];
      };
    };
    assert.equal(applied.expectedRevision, 5);
    assert.equal(applied.title, "Synthetic invoice, typed on a phone, and more");
    assert.equal(applied.content.financialInput.lines[0]!.unitPriceKobo, "25000");
    assert.deepEqual(applied.content.blocks.find((b) => b.id === "financial-summary-v1")!.rows[1], [
      "Subtotal",
      "₦1,000.00",
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    release();
    await close();
  }
});

// NFR-007: "Latest and preceding major Chrome, Edge, Firefox and Safari at release; Android Chrome/iOS
// Safari; no horizontal page overflow at 360px." Once an invoice's amounts are applied, its financial
// tables are drawn among its text and tables.
test("on a phone, an invoice's editor still fits the screen once its amounts are applied, and its bar's Save button can be pressed", async () => {
  const server = documentServer();
  const { page, errors, unknown, close } = await phone(`/workspace/documents/${DOCUMENT}`, server.serve);
  try {
    await ready(page);
    const bar = page.getByTestId("bar-mobile-editor"),
      save = bar.getByTestId("button-mobile-save"),
      status = page.getByTestId("status-save"),
      title = page.getByTestId("input-title");
    await page.getByTestId("input-doc-price-0").fill("250");
    await bar.getByTestId("button-mobile-apply-financial").click();
    await expect(status).toHaveText("Saved · version 4", { timeout: 15_000 });
    // Each table is a region named by the line above it, which the keyboard can reach, and a table
    // wider than the screen scrolls within it.
    const tables = page.getByRole("region", { name: /change it in Financial details above$/ });
    await expect(tables).not.toHaveCount(0);
    const boxes = await tables.evaluateAll((all) =>
      all.map((box) => ({
        inside: box.clientWidth,
        whole: box.scrollWidth,
        tab: box.getAttribute("tabindex"),
      })),
    );
    assert.ok(
      boxes.some((box) => box.whole > box.inside),
      JSON.stringify(boxes),
    );
    assert.ok(
      boxes.every((box) => box.tab === "0"),
      JSON.stringify(boxes),
    );
    // A change typed after them is saved by the bar's button, which nothing on the page covers. Motion
    // is not reduced, as on most phones. The page's clock stands still until that save is on its way,
    // so only the button can send it.
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1000);
    await title.fill("Synthetic invoice, with its amounts");
    await save.click();
    await expect.poll(() => server.sent.length).toBe(2);
    await page.clock.resume();
    await expect(status).toHaveText("Saved · version 5", { timeout: 15_000 });
    assert.equal(server.sent.at(-1)!.title, "Synthetic invoice, with its amounts");
    assert.deepEqual(await phoneProblems(page, "an invoice's editor with its amounts applied"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/library-holds.md, slice 2 (ADM-007): a Content editor's hold on a published regulatory
// guide shows on the owner's panel, which alone lifts it, and only with why.
test("the owner's panel shows a Content editor's hold on a published guide and lifts it only with why", async () => {
  const shown = (answers["GET /admin/owner-guidance"] as { items: Record<string, unknown>[] }).items[0]!;
  const published = { ...shown, state: "published", live: { version: 1, digest: "a".repeat(64) } };
  const hold = {
    reason: "Synthetic: held while a reader's report on the filing period is checked.",
    placedBy: "synthetic-content-editor",
    placedAt: "2026-11-25T09:00:00.000Z",
    workspaces: 0,
  };
  let listed = api.ListOwnerGuidanceResponse.parse({
    items: [{ ...published, libraryHold: hold }],
    hasMore: false,
  });
  const sent: unknown[] = [];
  const lifting: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/owner-guidance")
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listed) });
    else if (method === "POST" && path === `/admin/owner-guidance/${String(shown.itemId)}/hold-lifts`) {
      sent.push(route.request().postDataJSON());
      listed = api.ListOwnerGuidanceResponse.parse({
        items: [{ ...published, libraryHold: null }],
        hasMore: false,
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.LiftOwnerGuidanceHoldResponse.parse({ itemId: shown.itemId, version: 1, state: "published" }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", lifting);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Regulatory source sign-off" });
    await panel.getByLabel("Regulatory draft").selectOption(String(shown.itemId));
    await expect(panel.getByTestId("text-owner-held")).toHaveText(
      "Version 1 is held since 25 Nov 2026: Synthetic: held while a reader's report on the filing period is checked. Customers cannot find, download or buy it. What they already have is unchanged.",
    );
    // Lifting waits for why, in 20 characters or more.
    const lift = panel.getByRole("button", { name: "Lift the hold" });
    const why = panel.getByLabel("Why is the hold lifted?");
    await expect(lift).toBeDisabled();
    await why.fill("Too short.");
    await expect(lift).toBeDisabled();
    await why.fill("  Synthetic: the filing period was checked and is right.  ");
    await expect(lift).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's panel with a held guide"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the lift.
    await page.setViewportSize({ width: 360, height: 640 });
    await lift.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Hold lifted. Customers can find, download and buy this version again.",
    );
    await expect(panel.getByTestId("text-owner-held")).toHaveCount(0);
    assert.deepEqual(sent, [
      {
        version: 1,
        digest: "a".repeat(64),
        reason: "Synthetic: the filing period was checked and is right.",
      },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/guidance-record.md, slice 1 (CMP-001): the owner's panel shows a draft's record with
// its text, and offers to sign it only once it says whom it applies to.
test("the owner's panel shows a guide's record with its text, and offers no sign-off until it says whom it applies to", async () => {
  const shown = (answers["GET /admin/owner-guidance"] as { items: Record<string, unknown>[] }).items[0]!;
  const checked = { ...shown, holds: [], checkId: "00000000-0000-4000-8000-00000000a903", checkedAt: at(1) };
  let listed = api.ListOwnerGuidanceResponse.parse({
    items: [{ ...checked, appliesTo: null, actionEvidence: null, relatedTemplates: [] }],
    hasMore: false,
  });
  const owner: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/owner-guidance")
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listed) });
    else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", owner);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Regulatory source sign-off" });
    await panel.getByLabel("Regulatory draft").selectOption(String(shown.itemId));
    const record = panel.getByTestId("owner-guidance-record");
    await expect(record).toContainText("Who it applies toNot given yet.");
    await expect(panel.getByTestId("text-owner-record-missing")).toHaveText(
      "This version does not say whom it applies to. A Content editor saves a new version that says it before you can sign.",
    );
    await expect(panel.getByRole("button", { name: "Sign off and publish this version" })).toHaveCount(0);
    await settled(page);
    assert.deepEqual(
      await phoneProblems(page, "the owner's panel with a guide that does not say whom it applies to"),
      [],
    );
    await page.setViewportSize({ width: 360, height: 640 });
    // A new version says it: the panel shows the record, and signing is offered.
    listed = api.ListOwnerGuidanceResponse.parse({ items: [checked], hasMore: false });
    await page.reload();
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    await panel.getByLabel("Regulatory draft").selectOption(String(shown.itemId));
    await expect(record).toContainText("Synthetic businesses that keep a synthetic register.");
    await expect(record).toContainText("Keep the synthetic register and the receipts that show it.");
    await expect(record.getByRole("listitem")).toHaveText(["TPL-16 Employment contract"]);
    await expect(panel.getByTestId("text-owner-record-missing")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Sign off and publish this version" })).toBeVisible();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's panel with a guide's record"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("the owner can request a single official source check on a phone without signing a rule", async () => {
  const shown = api.ListOwnerRulesResponse.parse(answers["GET /admin/owner-rules"]).items[0]!;
  const dailyRuleChecks = [
    {
      ruleId: "synthetic-released-rule",
      version: 1,
      title: "Synthetic rule about collecting customer information",
      sourceId: "S04",
      registeredUrl: "https://ndpc.gov.ng/example.pdf",
      verifiedUrl: "https://www.ncc.gov.ng/media/1084/view",
      via: "ncc",
      verifiedAt: "2026-12-16T14:49:21Z",
      nextCheckAt: "2026-12-17T14:19:21Z",
      state: "current",
      reviewBy: "2027-01-13T19:00:00Z",
    },
  ];
  let statusReads = 0;
  let current = false;
  const item = () =>
    api.WatchOwnerRuleSourcesResponse.parse({
      ...shown,
      holds: current ? [] : shown.holds,
      checks: ["controlling_text", "amendments", "effective_dates", "exceptions", "jurisdiction"].map(
        (id) => ({ id, label: "Review " + id }),
      ),
      sources: [
        {
          title: "Synthetic Act",
          url: "https://example.test/source",
          locator: "Section 1",
          quote: "Synthetic source",
          watched: true,
          checkedAt: current ? at(1) : null,
          current,
          failure: null,
          passage: current ? "Synthetic source" : null,
          recordedLocator: null,
          effectiveFrom: null,
          amendments: null,
        },
      ],
    });
  const sent: unknown[] = [];
  const respond: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/owner-rules") {
      statusReads++;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.ListOwnerRulesResponse.parse({ items: [item()], dailyRuleChecks })),
      });
    } else if (method === "POST" && path === "/admin/owner-rules/synthetic-owner-rule/source-watches") {
      sent.push(route.request().postDataJSON());
      current = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(item()) });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", respond);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Requirements check: rule sign-off" });
    const checks = panel.getByRole("region", { name: "Daily source checks" });
    await expect(checks).toContainText("Synthetic rule about collecting customer information");
    const details = checks.getByRole("button", { name: "Times and NCC backup for S04" });
    await expect(details).toHaveAttribute("aria-expanded", "false");
    await expect(checks.getByRole("link")).toHaveCount(0);
    await details.press("Enter");
    await expect(details).toHaveCount(0);
    await expect(checks.getByRole("button", { name: "Hide details for S04" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    await expect(checks).toContainText("16 Dec 2026, 15:49");
    await expect(checks.getByRole("link", { name: /www\.ncc\.gov\.ng/ })).toHaveAttribute(
      "href",
      "https://www.ncc.gov.ng/media/1084/view",
    );
    const beforeRefresh = statusReads;
    await checks.getByRole("button", { name: "Refresh status" }).press("Enter");
    await expect.poll(() => statusReads).toBeGreaterThan(beforeRefresh);
    assert.deepEqual(sent, []);
    await panel.getByLabel("Prepared rule").selectOption("synthetic-owner-rule");
    await expect(checks.getByRole("button", { name: "Refresh status" })).toHaveCount(0);
    const button = panel.getByRole("button", { name: "Check sources now" });
    await expect(button).toBeVisible();
    await expect(panel.getByRole("button", { name: "Watch these sources" })).toHaveCount(0);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's source check before signing"), []);
    await button.press("Enter");
    await expect(panel.getByRole("status")).toHaveText(/source copies are current/);
    await expect(button).toHaveCount(0);
    await expect(panel.getByRole("checkbox", { name: /Review / })).toHaveCount(5);
    await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await expect(panel.getByRole("button", { name: "Sign and release version 1" })).toBeDisabled();
    assert.deepEqual(sent, [{ watch: "check_now" }]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/rule-changes.md, slice 1 (ADM-007, EDP-011): a version that replaces a released
// one says what changed, and a withdrawal says why, and the reason goes with the owner's decision.
test("the owner's panel asks what changed before a version replaces a released one, and why before a withdrawal, and sends each reason with the decision", async () => {
  const shown = (answers["GET /admin/owner-rules"] as { items: Record<string, unknown>[] }).items[0]!;
  const checks = (
    ["controlling_text", "amendments", "effective_dates", "exceptions", "jurisdiction"] as const
  ).map((id) => ({ id, label: `Synthetic check of ${id.replace("_", " ")}` }));
  const listed = api.ListOwnerRulesResponse.parse({
    items: [{ ...shown, version: 2, live: { version: 1, manifestHash: "b".repeat(64) }, holds: [], checks }],
  });
  const sent: unknown[] = [];
  const deciding: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/owner-rules")
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listed) });
    else if (method === "POST" && path === "/admin/owner-rules/synthetic-owner-rule/decisions") {
      const body = route.request().postDataJSON() as { action: string };
      sent.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.DecideOwnerRuleResponse.parse(
            body.action === "sign"
              ? { ruleId: "synthetic-owner-rule", version: 2, state: "published", superseded: [1] }
              : { ruleId: "synthetic-owner-rule", version: 1, state: "withdrawn", superseded: [] },
          ),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", deciding);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Requirements check: rule sign-off" });
    await panel.getByLabel("Prepared rule").selectOption("synthetic-owner-rule");
    // Signing version 2 waits for what changed since released version 1, in 20 characters or more.
    const changed = panel.getByLabel("What changed in this version?");
    const sign = panel.getByRole("button", { name: "Sign and release version 2" });
    for (const check of checks) await panel.getByLabel(check.label).check();
    await panel.getByLabel(/I have read this rule version/).check();
    await expect(sign).toBeDisabled();
    await changed.fill("Too short.");
    await expect(sign).toBeDisabled();
    await changed.fill("  Synthetic change: version 2 restates the synthetic provision.  ");
    await expect(sign).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's panel asking what changed"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the next.
    await page.setViewportSize({ width: 360, height: 640 });
    await sign.click();
    await expect(panel.getByRole("status")).toHaveText(/Version 2 is released/);
    // Withdrawing waits for why.
    await panel.getByLabel(/I want to withdraw released version 1/).check();
    const why = panel.getByLabel("Why is this rule withdrawn?");
    const withdraw = panel.getByRole("button", { name: "Withdraw version 1" });
    await expect(withdraw).toBeDisabled();
    await why.fill("Synthetic withdrawal: the synthetic provision no longer applies.");
    await expect(withdraw).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's panel asking why it is withdrawn"), []);
    await withdraw.click();
    await expect(panel.getByRole("status")).toHaveText(/Version 1 is withdrawn/);
    assert.deepEqual(sent, [
      {
        action: "sign",
        version: 2,
        manifestHash: "a".repeat(64),
        confirmedChecks: checks.map((c) => c.id),
        confirmed: true,
        reason: "Synthetic change: version 2 restates the synthetic provision.",
      },
      {
        action: "withdraw",
        version: 1,
        manifestHash: "b".repeat(64),
        confirmedChecks: [],
        confirmed: true,
        reason: "Synthetic withdrawal: the synthetic provision no longer applies.",
      },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/rule-changes.md, slice 2 (EDP-011, RUL-009): the home tells the business that a rule
// version it saved results under, or made a task from, changed, and the notice can be marked read.
test("the home lists a changed rule's notice with its reason, links to checking again, and marks it read", async () => {
  const listed = answers["GET /workspace/rule-notices"] as { items: { id: string }[] };
  const notice = listed.items[0]!;
  const read: string[] = [];
  const marking: Api = async (route, method, path, query) => {
    if (method === "POST" && path === `/workspace/rule-notices/${notice.id}/read`) {
      read.push(path);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.MarkRuleNoticeReadResponse.parse({ items: [] })),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/workspace", marking);
  try {
    await ready(page);
    const card = page.getByTestId("card-rule-notices");
    await expect(card.getByRole("heading", { name: "Changes to requirements you checked" })).toBeVisible();
    await expect(card).toContainText(
      "“Synthetic checker rule” version 1 was replaced by version 2 on 19 Nov 2026",
    );
    await expect(card).toContainText(
      "What changed: Synthetic change: the second version restates the synthetic provision.",
    );
    await expect(card).toContainText(
      "Your 2 saved results that list it are kept as they were saved. Check again to see what applies now.",
    );
    await expect(card).toContainText(
      "Your task made from it is marked for review, and its reminders have stopped.",
    );
    await expect(card.getByRole("link", { name: "Check again" })).toHaveAttribute(
      "href",
      "/workspace/checker",
    );
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the home with a rule notice"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await card.getByRole("button", { name: /^Mark as read: / }).click();
    await expect(page.getByTestId("card-rule-notices")).toHaveCount(0);
    assert.deepEqual(read, [`/workspace/rule-notices/${notice.id}/read`]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/rule-changes.md, slice 3 (CMP-005, EDP-011): a saved result says which of its rules
// changed since it was saved, with the date and the reason, and is otherwise shown as it was saved.
test("a saved result whose rule changed since says so above it and under that rule, with the date and the reason, and offers to check again", async () => {
  const item = assessment.result.items[0]!;
  const changed = api.GetAssessmentResponse.parse({
    ...assessment,
    ruleChanges: [
      {
        ruleId: item.ruleId,
        version: item.ruleVersion,
        kind: "replaced",
        replacementVersion: item.ruleVersion + 1,
        reason: "Synthetic change: the next version restates the synthetic provision",
        changedAt: at(20),
      },
    ],
  });
  const { page, errors, unknown, close } = await phone(
    `/workspace/assessments/${ASSESSMENT}`,
    except({ [`GET /workspace/assessments/${ASSESSMENT}`]: changed }),
  );
  try {
    await ready(page);
    const notice = page.getByTestId("notice-result-rules-changed");
    await expect(notice).toContainText("A rule in this result has changed since it was saved");
    await expect(notice).toContainText(
      "This result is kept as it was saved. Each changed rule says what changed below it.",
    );
    await expect(notice.getByRole("link", { name: "Check again" })).toHaveAttribute(
      "href",
      `/workspace/checker?fromAssessment=${ASSESSMENT}`,
    );
    await expect(page.getByTestId(`changed-${item.ruleId}`)).toHaveText(
      `Version ${item.ruleVersion + 1} of this rule was published on 20 Nov 2026. What changed: Synthetic change: the next version restates the synthetic provision.`,
    );
    // The result itself is as it was saved.
    await expect(page.getByTestId(`card-item-${item.ruleId}`)).toContainText(item.reason);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "a saved result whose rule changed"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// PRO-003: "Version relevant profile changes and offer a new requirements assessment without overwriting
// the prior result. Accept: changed location, activities or employee count produces a dated comparison
// and preserves user-created tasks." The server decides when a new check is offered and names the
// changed answers (`Workspace.recheck`); these are the screens that show its offer.
test("a new requirements check is offered where the server offers one: with the profile's save, on the home page and on the result it follows, and the result saved from it opens compared with that one", async () => {
  const workspace = answers["GET /workspace"] as Record<string, unknown>;
  const recheck = {
    assessmentId: ASSESSMENT,
    savedAt: assessment.createdAt,
    changed: ["state", "employees"],
  };
  const offered = api.GetWorkspaceResponse.parse({ ...workspace, recheck });
  const href = `/workspace/checker?prefill=profile&since=${ASSESSMENT}`;
  const changed =
    "These answers have changed since the result saved on 18 Nov 2026, 10:00: State or FCT and Employees.";
  const offer = async (page: Page) => {
    const notice = page.getByTestId("notice-check-again");
    await expect(notice).toContainText("Your business profile has changed since your last saved result");
    await expect(notice).toContainText(changed);
    await expect(notice).toContainText(
      "Check again to see what that means for your requirements. Your saved results and your tasks stay as they are.",
    );
    await expect(notice.getByRole("link", { name: "Check again with my profile" })).toHaveAttribute(
      "href",
      href,
    );
    return notice;
  };

  // The profile's page offers nothing until a save brings the offer, and then brings it into view.
  {
    const { page, errors, unknown, close } = await phone(
      "/workspace/profile",
      except({
        "PUT /workspace/profile": api.SaveBusinessProfileResponse.parse({
          ...workspace,
          profileRevision: 4,
          profile: { ...profile, state: "Bayelsa", employees: "6" },
          recheck,
        }),
      }),
    );
    try {
      await ready(page);
      await expect(page.getByTestId("notice-check-again")).toHaveCount(0);
      await page.getByTestId("input-state").selectOption("Bayelsa");
      await page.getByTestId("input-employees").fill("6");
      // Saved from the foot of the form, where the head of the page is out of sight.
      await page.getByTestId("checkbox-marketing").scrollIntoViewIfNeeded();
      await page.getByTestId("button-save-profile").click();
      await expect(await offer(page)).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId("text-profile-revision")).toHaveText("Version 4");
      assert.deepEqual([...errors, ...unknown], []);
    } finally {
      await close();
    }
  }
  // It is still offered when the page is opened again. (The sweep runs here, on the page at rest:
  // the message that confirms a save is on screen for some seconds after one.)
  {
    const { page, errors, unknown, close } = await phone(
      "/workspace/profile",
      except({ "GET /workspace": offered }),
    );
    try {
      await ready(page);
      await offer(page);
      await settled(page);
      assert.deepEqual(await phoneProblems(page, "the business profile with a new check offered"), []);
      assert.deepEqual([...errors, ...unknown], []);
    } finally {
      await close();
    }
  }

  // The home page lists it with what needs attention, and says so beside the latest result.
  {
    const { page, errors, unknown, close } = await phone("/workspace", except({ "GET /workspace": offered }));
    try {
      await ready(page);
      const item = page.getByTestId("attention-stale-check");
      await expect(item).toContainText("Your business profile has changed since your last saved result");
      await expect(item).toContainText(changed);
      await expect(item.getByRole("link", { name: "Check again with my profile" })).toHaveAttribute(
        "href",
        href,
      );
      const beside = page.getByTestId("status-profile-changed-since-check");
      await expect(beside).toContainText("Your business profile has changed since this saved result.");
      await expect(beside.getByRole("link", { name: "Check again with my profile" })).toHaveAttribute(
        "href",
        href,
      );
      await settled(page);
      assert.deepEqual(await phoneProblems(page, "the home page with a new check offered"), []);
      assert.deepEqual([...errors, ...unknown], []);
    } finally {
      await close();
    }
  }

  // The result it follows shows it too, and is itself as it was saved.
  {
    const { page, errors, unknown, close } = await phone(
      `/workspace/assessments/${ASSESSMENT}`,
      except({ "GET /workspace": offered }),
    );
    try {
      await ready(page);
      await offer(page);
      await expect(page.getByTestId(`card-item-${assessment.result.items[0]!.ruleId}`)).toContainText(
        assessment.result.items[0]!.reason,
      );
      await settled(page);
      assert.deepEqual(await phoneProblems(page, "a saved result with a new check offered"), []);
      assert.deepEqual([...errors, ...unknown], []);
    } finally {
      await close();
    }
  }

  // Without the server's offer no screen makes one: not when the profile's version is newer than
  // the one a result names, which a change to the business name alone brings about.
  const renamed = api.GetWorkspaceResponse.parse({ ...workspace, profileRevision: 5 });
  for (const path of ["/workspace", `/workspace/assessments/${ASSESSMENT}`, "/workspace/profile"]) {
    const { page, errors, unknown, close } = await phone(path, except({ "GET /workspace": renamed }));
    try {
      await ready(page);
      await settled(page);
      for (const id of ["notice-check-again", "attention-stale-check", "status-profile-changed-since-check"])
        await expect(page.getByTestId(id), `${path}: ${id}`).toHaveCount(0);
      assert.deepEqual([...errors, ...unknown], [], path);
    } finally {
      await close();
    }
  }

  // The check the offer opens is filled in from the profile. The result saved from it opens compared
  // with the one it follows, each under the time it was saved, and the offer is not repeated on it.
  {
    const NEXT = "00000000-0000-4000-8000-00000000a002";
    const next = { ...assessment, id: NEXT, profileRevision: null, createdAt: at(19) };
    const { page, errors, unknown, close } = await phone(
      href,
      except({
        "GET /workspace": offered,
        "POST /workspace/checker/preview": api.PreviewWorkspaceAssessmentResponse.parse(assessment.result),
        "POST /workspace/assessments": api.CreateAssessmentResponse.parse(next),
        "GET /workspace/assessments": api.ListAssessmentsResponse.parse([next, assessment]),
        [`GET /workspace/assessments/${NEXT}`]: api.GetAssessmentResponse.parse(next),
        [`GET /workspace/assessments/${NEXT}/compare/${ASSESSMENT}`]: api.CompareAssessmentsResponse.parse({
          previousId: ASSESSMENT,
          currentId: NEXT,
          changedFacts: ["employees", "state"],
          addedRuleIds: [],
          removedRuleIds: [],
          changedRuleIds: [],
          explanations: [],
        }),
      }),
    );
    try {
      await ready(page);
      await expect(page.getByText("Filled in from your business profile.")).toBeAttached();
      await page.getByTestId("button-step-5").click();
      await page.getByTestId("button-run").click();
      await page.getByTestId("checkbox-save-consent").check();
      await page.getByTestId("button-save-assessment").click();
      await page.waitForURL(`**/workspace/assessments/${NEXT}?compare=${ASSESSMENT}`);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Result saved 19 Nov 2026, 10:00");
      const earlier = page.getByTestId("select-compare");
      await expect(earlier).toHaveValue(ASSESSMENT);
      await expect(earlier.locator("option:checked")).toHaveText("18 Nov 2026, 10:00");
      await expect(page.getByTestId("comparison")).toContainText("Changed answers (2)");
      await expect(page.getByTestId("notice-check-again")).toHaveCount(0);
      assert.deepEqual([...errors, ...unknown], []);
    } finally {
      await close();
    }
  }
});

// NFR-006: the message that confirms an action shows for a few seconds over the page. It must not
// hide the header, the button just pressed, or the control the keyboard moves to next.
test("the message that confirms a save has a close button with a name, lies under the header and clear of the save button, passes the automated checks while it shows, and goes when the keyboard moves on", async () => {
  const workspace = answers["GET /workspace"] as Record<string, unknown>;
  const saved = api.SaveBusinessProfileResponse.parse({ ...workspace, profileRevision: 4 });
  /** Whether two boxes share any area. */
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  for (const [kind, open] of [
    ["phone", phone],
    ["desktop", desktop],
  ] as const) {
    const { page, errors, unknown, close } = await open(
      "/workspace/profile",
      except({ "PUT /workspace/profile": saved }),
    );
    try {
      await ready(page);
      const save = page.getByTestId("button-save-profile");
      // The save button is held at the foot of the screen while the form runs on below it.
      await save.click();
      const message = page.getByTestId("toast").filter({ hasText: "Profile saved" });
      await expect(message).toContainText("Saved as version 4.");
      // Its close button shows without a pointer over the message, as on a phone.
      const shut = message.getByRole("button", { name: "Close this message" });
      await expect(shut).toBeVisible();
      assert.equal(
        await page.evaluate(
          `getComputedStyle(document.querySelector('[data-testid="toast"] button')).opacity`,
        ),
        "1",
        kind,
      );
      // The pointer on the message keeps it on screen while it is looked at. It is moved there as a
      // hand moves it. A test's own "hover" may first scroll its target into view, and a browser
      // takes a scroll to an element as the place the keyboard carries on from.
      const point = async () => {
        const at = (await message.boundingBox())!;
        await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
      };
      await point();
      await settled(page);
      const box = (await message.boundingBox())!,
        header = (await page.locator("header").first().boundingBox())!,
        button = (await save.boundingBox())!,
        view = page.viewportSize()!;
      assert.ok(box.y >= header.y + header.height - 1, `${kind}: the message lies over the header`);
      assert.ok(!overlap(box, button), `${kind}: the message lies over the save button`);
      assert.ok(box.x >= 0 && box.x + box.width <= view.width, `${kind}: the message leaves the screen`);
      // The automated checks, with the message showing.
      const { passes, failures } = await wcagFailures(page);
      assert.ok(passes > 10, kind);
      assert.deepEqual(failures, [], kind);
      // Only the message takes a tap: the room around it leaves the page beneath in reach.
      assert.equal(
        await page.evaluate(
          `document.elementFromPoint(${box.x - 8}, ${box.y + box.height / 2}) !==
            document.querySelector('[data-testid="toast"]').parentElement`,
        ),
        true,
        `${kind}: the room beside the message takes taps`,
      );
      // The header's own controls stay in reach under the pointer.
      const logo = (await page.locator("header a").first().boundingBox())!;
      assert.equal(
        await page.evaluate(
          `!!document.elementFromPoint(${logo.x + logo.width / 2}, ${logo.y + logo.height / 2})?.closest("header")`,
        ),
        true,
        `${kind}: the header is under the message`,
      );
      // The message follows the header. At the head of the page the header sits lower, under the
      // development banner; further down it rests at the top of the screen.
      const under = async () => {
        const at = (await message.boundingBox())!,
          head = (await page.locator("header").first().boundingBox())!;
        return { header: Math.round(head.y), gap: Math.round(at.y - (head.y + head.height)) };
      };
      await page.evaluate("window.scrollTo(0, 0)");
      await expect.poll(async () => (await under()).header > 0 && (await under()).gap === 16).toBe(true);
      await page.getByTestId("checkbox-marketing").scrollIntoViewIfNeeded();
      await expect.poll(under).toEqual({ header: 0, gap: 16 });
      await point();
      // The keyboard moves on from the save button, and the message goes: nothing the keyboard
      // reaches is hidden. The focus is on the control the key moved it to, in the footer.
      await save.focus();
      await page.keyboard.press("Tab");
      await expect(message).toHaveCount(0);
      assert.equal(
        await page.evaluate(`!!document.activeElement.closest("footer")`),
        true,
        `${kind}: the keyboard is on the control after the save button`,
      );
      if (kind === "phone")
        assert.deepEqual(await phoneProblems(page, "the business profile after a save"), []);
      assert.deepEqual([...errors, ...unknown], [], kind);
    } finally {
      await close();
    }
  }
});

// The message itself can be reached and closed from the keyboard.
// The message is the last thing on a page, so the keyboard reaches it after the page's last control.
// It must not go as the keyboard arrives: the focus would be left in something that is gone.
test("the keyboard moving on from the page's last control reaches the message that confirms a save, which stays while the keyboard is in it and goes once the keyboard leaves it", async () => {
  const workspace = answers["GET /workspace"] as Record<string, unknown>;
  const saved = api.SaveBusinessProfileResponse.parse({ ...workspace, profileRevision: 4 });
  const { page, errors, unknown, close } = await phone(
    "/workspace/profile",
    except({ "PUT /workspace/profile": saved }),
  );
  try {
    await ready(page);
    await page.getByTestId("button-save-profile").click();
    const message = page.getByTestId("toast").filter({ hasText: "Profile saved" });
    await expect(message).toContainText("Saved as version 4.");
    // On a phone the page's last control is the last link of the bar at the foot of the screen.
    await page.getByTestId("link-bar-profile").focus();
    await page.keyboard.press("Tab");
    await expect(message).toBeFocused();
    // Longer than the message takes to go.
    await delay(600);
    await expect(message).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(message.getByRole("button", { name: "Close this message" })).toBeFocused();
    await delay(600);
    await expect(message).toBeVisible();
    // The next key takes the keyboard out of the message and off the end of the page.
    await page.keyboard.press("Tab");
    await expect(message).toHaveCount(0);
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("the message that confirms a save is reached with F8, and its close button closes it", async () => {
  const workspace = answers["GET /workspace"] as Record<string, unknown>;
  const { page, errors, unknown, close } = await desktop(
    "/workspace/profile",
    except({
      "PUT /workspace/profile": api.SaveBusinessProfileResponse.parse({ ...workspace, profileRevision: 4 }),
    }),
  );
  try {
    await ready(page);
    await page.getByTestId("button-save-profile").click();
    const message = page.getByTestId("toast").filter({ hasText: "Profile saved" });
    await expect(message).toBeVisible();
    await page.keyboard.press("F8");
    // Tab from the messages' own region moves to the message, then to its close button, and does
    // not dismiss it on the way.
    await page.keyboard.press("Tab");
    await expect(message).toBeFocused();
    // A message that is on its way out stays a moment longer: it must still be there after one.
    await delay(600);
    await expect(message).toBeVisible();
    await page.keyboard.press("Tab");
    const shut = message.getByRole("button", { name: "Close this message" });
    await expect(shut).toBeFocused();
    await delay(600);
    await expect(message).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(message).toHaveCount(0);
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("a private template file and form wording cannot follow a change to a free item", async () => {
  const { page, errors, unknown, close } = await phone("/staff", answer);
  try {
    await ready(page);
    const panel = page.locator('section[aria-labelledby="manual-library-title"]');
    const kind = panel.getByLabel("Content type", { exact: true });
    const mode = panel.getByLabel("Content source", { exact: true });
    const upload = panel.locator('input[type="file"]');
    const wording = panel.getByLabel("Form text for the fill-in form", { exact: false });
    await kind.selectOption("premium_template");
    await expect(mode).toHaveValue("upload");
    await panel.getByLabel("Public description", { exact: true }).fill("Synthetic public description");
    await upload.setInputFiles({
      name: "synthetic-private.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("Synthetic file"),
    });
    await wording.fill("Synthetic buyer wording");
    await kind.selectOption("template");
    const dialog = page.getByRole("dialog", { name: "Change template access?" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Keep editing" }).click();
    await expect(kind).toHaveValue("premium_template");
    await expect(wording).toHaveValue("Synthetic buyer wording");
    await expect(upload).toHaveValue(/synthetic-private\.pdf$/);
    await kind.selectOption("template");
    await dialog.getByRole("button", { name: "Change and clear" }).click();
    await expect(kind).toHaveValue("template");
    await expect(mode).toHaveValue("text");
    await expect(wording).toHaveValue("");
    await expect(panel.getByLabel("Template text or description", { exact: true })).toHaveValue("");
    await mode.selectOption("upload");
    await expect(upload).toHaveValue("");
    await expect(upload).toHaveAttribute("required", "");
    await expect(panel).not.toContainText("synthetic-private");
    await kind.selectOption("premium_template");
    await expect(upload).toHaveValue("");
    await expect(panel.getByLabel("Public description", { exact: true })).toHaveValue("");
    await wording.fill("Synthetic private form");
    await kind.selectOption("practical_guide");
    await page.keyboard.press("Escape");
    await expect(wording).toHaveValue("Synthetic private form");
    await kind.selectOption("practical_guide");
    await dialog.getByRole("button", { name: "Change and clear" }).click();
    await expect(mode).toHaveValue("text");
    await expect(panel.getByLabel("Guide text", { exact: true })).toHaveValue("");
    await kind.selectOption("template");
    await expect(wording).toHaveValue("");
    await mode.selectOption("upload");
    await upload.setInputFiles({
      name: "synthetic-free.docx",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("Synthetic"),
    });
    await kind.selectOption("premium_template");
    await dialog.getByRole("button", { name: "Change and clear" }).click();
    await expect(upload).toHaveValue("");
    await expect(panel.getByLabel("Public description", { exact: true })).toHaveAccessibleDescription(
      /private folder/,
    );
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "private template file selection"), []);
    assert.deepEqual([...errors, ...unknown], []);
  } finally {
    await close();
  }
});

test("staff edits stay locked through incomplete MFA, return after verification and clear on permission loss", async () => {
  let permission = "active";
  let verified = false;
  const { page, errors, unknown, close } = await phone("/staff", async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/operations" && permission !== "active") {
      const error = permission === "expired" ? "Recent MFA required." : "No permission for this staff area.";
      await route.fulfill({ status: 403, json: { error } });
    } else if (method === "GET" && path === "/session/mfa") {
      if (verified) permission = "active";
      await route.fulfill({ json: { verified, checkedAt: at(12) } });
    } else await answer(route, method, path, query);
  });
  try {
    await ready(page);
    const field = page
      .locator('section[aria-labelledby="manual-library-title"]')
      .getByLabel("Title", { exact: true });
    const refresh = page.getByRole("button", { name: "Refresh staff access" });
    await field.fill("Synthetic unsaved guide");
    await expect(page.getByTestId("status-staff-area-locked")).toBeVisible();
    permission = "expired";
    await refresh.click();
    const verify = page.getByRole("button", { name: "Verify MFA" });
    await expect(verify).toBeVisible();
    await expect(field).toHaveCount(0);
    await verify.click();
    await expect(page.getByText("Verification could not be completed. Try again.")).toBeVisible();
    await expect(field).toHaveCount(0);
    verified = true;
    await verify.click();
    await expect(field).toHaveValue("Synthetic unsaved guide");
    permission = "revoked";
    await refresh.click();
    await expect(page.getByText("Content permission required")).toBeVisible();
    await expect(field).toHaveCount(0);
    await expect(page.getByTestId("tab-staff-support")).toBeEnabled();
    permission = "active";
    await refresh.click();
    await expect(field).toHaveValue("");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/library-holds.md, slice 3 (ADM-008): support staff refer a case to a staff-library
// entry found by its title, and the referral sends that entry's published version.
test("support staff find a library entry by its title and refer a case to its published version", async () => {
  const listed = (answers["GET /admin/support-cases"] as { cases: Record<string, unknown>[] }).cases[0]!;
  const caseId = String(listed.id);
  const edition = "00000000-0000-4000-8000-00000000a7e1";
  const detail = (version: number, escalations: unknown[]) =>
    api.GetStaffSupportCaseResponse.parse({
      case: {
        ...listed,
        category: "support",
        scope: "Synthetic request: a template's payment clause reads wrongly.",
        contactEmail: "synthetic-accessibility@example.test",
        sharingConsent: true,
        version,
        createdAt: at(17),
      },
      messages: [],
      messagesPage: 1,
      messagePageSize: 25,
      moreMessages: false,
      events: [],
      eventsTruncated: false,
      escalations,
      escalationsTruncated: false,
      replyByEmail: false,
      notice: "Synthetic test fixture.",
    });
  let current = detail(1, []);
  const searched: string[] = [],
    sent: unknown[] = [];
  const referring: Api = async (route, method, path, query) => {
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "GET" && path === `/admin/support-cases/${caseId}`) await json(current);
    else if (method === "GET" && path === "/admin/support-library-entries") {
      searched.push(query.get("q") ?? "");
      await json(
        api.FindSupportLibraryEntriesResponse.parse({
          entries: [
            { editionId: edition, title: "Synthetic sales agreement", kind: "premium_template", version: 2 },
          ],
        }),
      );
    } else if (method === "POST" && path === `/admin/support-cases/${caseId}/action`) {
      sent.push(route.request().postDataJSON());
      current = detail(2, [
        {
          id: "00000000-0000-4000-8000-00000000a7e2",
          caseId,
          targetKind: "library",
          targetId: edition,
          targetHash: "a".repeat(64),
          targetVersion: 2,
          reason: "Synthetic referral: the payment clause reads wrongly.",
          status: "queued",
          sourceImpactId: null,
          libraryHoldId: null,
          createdAt: at(18),
          updatedAt: at(18),
        },
      ]);
      await json(current);
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", referring);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-support").click();
    const cases = page.getByTestId("staff-support-cases");
    await cases.getByRole("button", { name: "Open case operations" }).click();
    await cases.getByLabel("Operation").selectOption("escalate_content");
    await cases.getByLabel("Review target").selectOption("library");
    await cases
      .getByLabel("Reason and relevant scope")
      .fill("Synthetic referral: the payment clause reads wrongly.");
    // Words of the title find the entry; Enter finds it too, and never sends the referral.
    const words = cases.getByLabel("Find the guide or template by words of its title");
    await words.fill("sales agreement");
    await words.press("Enter");
    const entry = cases.getByRole("radio", {
      name: "Synthetic sales agreement · Premium template · version 2",
    });
    await expect(entry).toBeVisible();
    assert.deepEqual(searched, ["sales agreement"]);
    assert.deepEqual(sent, []);
    const send = cases.getByRole("button", { name: "Queue internal content triage" });
    await expect(send).toBeDisabled();
    await entry.check();
    await expect(send).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the support case referring a library entry"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await send.click();
    await expect(
      page.getByText("Content review was queued. No hold or publication change was made.", { exact: true }),
    ).toBeVisible();
    assert.deepEqual(
      sent.map((body) => {
        const { idempotencyKey: _key, ...rest } = body as Record<string, unknown>;
        return rest;
      }),
      [
        {
          expectedVersion: 1,
          action: "escalate_content",
          body: "Synthetic referral: the payment clause reads wrongly.",
          targetKind: "library",
          targetId: edition,
        },
      ],
    );
    await expect(cases.getByText(`queued · Guide or template · ${edition}`, { exact: false })).toBeVisible();
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// docs/architecture/library-holds.md, slice 3 (ADM-008): the Content triage queue names a library
// referral's entry and holds that version in the staff library, with the triage reason.
// docs/architecture/source-register.md, slice 1 (ADM-003): the register lists each official source with its
// fields, daily check and earlier versions, files the sources kept in the repository, and records a
// correction as a new version only with why.
test("the source register lists each source's fields and daily check, and records a correction only with why", async () => {
  const listed = answers["GET /admin/source-register"] as { entries: { sourceId: string }[] };
  const sent: { path: string; body: unknown }[] = [];
  const keeping: Api = async (route, method, path, query) => {
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "POST" && path.startsWith("/admin/source-register/")) {
      sent.push({ path, body: route.request().postDataJSON() });
      await json(api.ReviseSourceRegisterEntryResponse.parse(listed));
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", keeping);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-content").click();
    const register = page.getByRole("region", { name: "Official sources" });
    await expect(register.getByTestId("text-register-summary")).toHaveText(
      "3 sources in the register · 26 kept in the repository not filed yet",
    );
    await expect(register.getByTestId("button-file-register")).toHaveText(
      "File the 26 sources kept in the repository",
    );
    const act = register.getByTestId("register-entry-S04");
    await expect(act).toContainText("Nigeria · Act · As enacted · in effect from 12 Jun 2023");
    await expect(act).toContainText("Synthetic Data Commission");
    await expect(act).toContainText(/Checked by the daily check .+ · next check /);
    await expect(act).toContainText("2 versions rest on it");
    await expect(register.getByTestId("register-entry-S06")).toContainText(
      "Retired. The daily check no longer reads it, and what rested on it is held until a new version passes the gates.",
    );
    await act.getByRole("button", { name: "Correct this entry" }).click();
    const form = act.getByTestId("form-register-S04");
    const save = form.getByRole("button", { name: "Save a new version" });
    // Choosing to retire it says what that does before anything is saved, and choosing active again
    // takes the warning away.
    await form.getByRole("radio", { name: "Retired" }).check();
    await expect(form.getByTestId("text-retire-S04")).toHaveText(
      "Retiring it stops its daily check and holds the 2 versions that rest on it, until a new version of each passes the gates.",
    );
    await form.getByRole("radio", { name: "Active" }).check();
    await expect(form.getByTestId("text-retire-S04")).toHaveCount(0);
    await form.getByLabel("Version in force").fill("As enacted, 2023");
    await expect(save).toBeDisabled();
    await form.getByLabel("Why").fill("Synthetic: the edition was named from the Act's own copy.");
    await expect(save).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the source register with a correction"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await save.click();
    await expect(register.getByRole("status")).toHaveText(
      "Saved version 3 of Synthetic Data Protection Act.",
    );
    assert.deepEqual(sent, [
      {
        path: "/admin/source-register/S04/versions",
        body: {
          baseVersion: 2,
          authority: "Synthetic Data Commission",
          jurisdiction: "Nigeria",
          instrument: "act",
          versionInForce: "As enacted, 2023",
          effectiveFrom: "2023-06-12",
          status: "active",
          reason: "Synthetic: the edition was named from the Act's own copy.",
        },
      },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/source-register.md, slice 2 (ADM-003): a Content editor adds a source on a host the
// guidance policy lists, with why, and the register marks the sources staff added.
test("the source register adds a source only with why, names the policy's hosts, and marks the sources staff added", async () => {
  const listed = answers["GET /admin/source-register"] as { entries: object[] };
  const sent: unknown[] = [];
  const adding: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/source-register") {
      sent.push(route.request().postDataJSON());
      const added = {
        sourceId: "REG-002",
        url: "https://nafdac.gov.ng/synthetic-labelling",
        origin: "staff",
        version: 1,
        title: "Synthetic labelling guideline",
        authority: "Synthetic agency",
        jurisdiction: "Nigeria",
        instrument: "regulatory_document",
        versionInForce: null,
        effectiveFrom: "2026-03-01",
        status: "active",
        reason: "Synthetic: added from the agency's own guideline page.",
        createdBy: "synthetic-content-editor",
        createdAt: new Date().toISOString(),
        earlier: [],
        restingVersions: 0,
        watch: { checkedAt: null, failureCode: null, nextCheckAt: new Date().toISOString(), stoppedAt: null },
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.AddSourceRegisterEntryResponse.parse({ ...listed, entries: [...listed.entries, added] }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", adding);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-content").click();
    const register = page.getByRole("region", { name: "Official sources" });
    await expect(register.getByTestId("register-entry-REG-001")).toContainText("Added by staff");
    await expect(register.getByTestId("register-entry-S04")).not.toContainText("Added by staff");
    await register.getByRole("button", { name: "Add an official source" }).click();
    const form = register.getByTestId("form-register-new");
    await expect(form).toContainText(
      "An https address on one of the hosts the guidance policy lists: ndpc.gov.ng, nafdac.gov.ng.",
    );
    const add = form.getByRole("button", { name: "Add it to the register" });
    await form.getByLabel("Title").fill("Synthetic labelling guideline");
    await form.getByLabel("Address").fill("https://nafdac.gov.ng/synthetic-labelling");
    await form.getByLabel("Who issues it").fill("Synthetic agency");
    await form.getByLabel("Kind of text").selectOption("regulatory_document");
    await form.getByLabel("In effect from").fill("2026-03-01");
    await expect(add).toBeDisabled();
    await form.getByLabel("Why").fill("Synthetic: added from the agency's own guideline page.");
    await expect(add).toBeEnabled();
    await expect(form.getByLabel("Start its daily check now")).toBeChecked();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the source register adding a source"), []);
    await add.click();
    await expect(register.getByRole("status")).toHaveText(
      "Added Synthetic labelling guideline to the register as REG-002.",
    );
    assert.deepEqual(sent, [
      {
        title: "Synthetic labelling guideline",
        url: "https://nafdac.gov.ng/synthetic-labelling",
        authority: "Synthetic agency",
        jurisdiction: "Nigeria",
        instrument: "regulatory_document",
        versionInForce: null,
        effectiveFrom: "2026-03-01",
        reason: "Synthetic: added from the agency's own guideline page.",
        watch: true,
      },
    ]);
    await expect(register.getByTestId("register-entry-REG-002")).toContainText("Added by staff");
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/source-register.md, slice 3 (ADM-008, CMP-007): review work reaches its owner, oldest
// first, with what opened it and what was checked on it.
test("the review queue says what each hold opened and who is accountable, and records what was checked only with words", async () => {
  const listed = answers["GET /admin/source-review"] as { open: { notes: object[] }[]; closed: object[] };
  const sent: { path: string; body: unknown }[] = [];
  const noting: Api = async (route, method, path, query) => {
    if (method === "POST" && path.startsWith("/admin/source-review/")) {
      sent.push({ path, body: route.request().postDataJSON() });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.NoteSourceReviewResponse.parse(listed)),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", noting);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-content").click();
    const queue = page.getByRole("region", { name: "Review work" });
    const work = queue.getByTestId("review-work-00000000-0000-4000-8000-00000000c001");
    await expect(work).toContainText("Template or guide TPL-16, version 2 · held since");
    await expect(work).toContainText("Opened by the daily check of S04");
    await expect(work).toContainText("Accountable: a Content editor");
    await expect(work).toContainText("synthetic-content-editor: Synthetic: read the changed section");
    await expect(queue).toContainText("SYNTHETIC-RULE, version 1: closed, replaced by a later release");
    await work.getByRole("button", { name: "Record what was checked" }).click();
    const form = work.getByTestId("form-review-00000000-0000-4000-8000-00000000c001");
    const save = form.getByRole("button", { name: "Save the note" });
    await expect(save).toBeDisabled();
    await form
      .getByLabel("What you checked")
      .fill("Synthetic: compared the new section with the clause; it still holds.");
    await expect(save).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the review queue with a note"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the rest.
    await page.setViewportSize({ width: 360, height: 640 });
    await save.click();
    await expect(queue.getByRole("status")).toHaveText("Recorded what was checked on TPL-16, version 2.");
    assert.deepEqual(sent, [
      {
        path: "/admin/source-review/00000000-0000-4000-8000-00000000c001/notes",
        body: { note: "Synthetic: compared the new section with the clause; it still holds." },
      },
    ]);
    // The development owner's queue, in the System area, holds the rules the owner signed.
    await page.getByTestId("tab-staff-system").click();
    const owner = page.getByRole("region", { name: "Review work on the rules you signed" });
    const rule = owner.getByTestId("review-work-00000000-0000-4000-8000-00000000c003");
    await expect(rule).toContainText("Rule SYNTHETIC-RULE, version 2");
    await expect(rule).toContainText("Opened when REG-001 was retired from the register");
    await expect(rule).toContainText("Accountable: the development owner");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's review queue"), []);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("review work on a held template asks for its next candidate, and says where each preparation stands and that its reviews wait for the owner's allocation", async () => {
  const listed = answers["GET /admin/source-review"] as {
    open: { id: string; preparation: object | null }[];
  };
  const sent: string[] = [];
  const preparing: Api = async (route, method, path, query) => {
    if (method === "POST" && path.endsWith("/prepare")) {
      sent.push(path);
      const queue = structuredClone(listed);
      queue.open = queue.open.map((item) =>
        item.id === "00000000-0000-4000-8000-00000000c004"
          ? {
              ...item,
              preparation: {
                status: "pending",
                requestedBy: "synthetic-content-editor",
                requestedAt: at(14),
                completedAt: null,
                candidateVersion: null,
                reasons: [],
              },
            }
          : item,
      );
      await route.fulfill({
        status: 202,
        contentType: "application/json",
        body: JSON.stringify(api.PrepareSourceReviewResponse.parse(queue)),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", preparing);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-content").click();
    const queue = page.getByRole("region", { name: "Review work" });
    await expect(queue).toContainText("Its two reviews run only under an AI allocation the owner approves.");
    const prepared = queue.getByTestId("preparation-00000000-0000-4000-8000-00000000c006");
    await expect(prepared).toContainText("Version 2 was prepared on");
    await expect(prepared).toContainText("It waits for its two reviews");
    const notReady = queue.getByTestId("preparation-00000000-0000-4000-8000-00000000c005");
    await expect(notReady).toContainText("Version 2 was not ready on");
    await expect(notReady).toContainText(
      "What the checks named: missing_evidence:GUD-03-C2, source_stale:S07.",
    );
    await expect(notReady.getByRole("button", { name: "Prepare again" })).toBeVisible();
    // A premium template has no preparer, so its row offers none.
    await expect(
      queue
        .getByTestId("review-work-00000000-0000-4000-8000-00000000c001")
        .getByRole("button", { name: /Prepare/ }),
    ).toHaveCount(0);
    const ask = queue
      .getByTestId("preparation-00000000-0000-4000-8000-00000000c004")
      .getByRole("button", { name: "Prepare a new candidate" });
    await expect(ask).toHaveAccessibleDescription(/Nothing is sent or published from here/);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the review queue with preparations"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the rest.
    await page.setViewportSize({ width: 360, height: 640 });
    await ask.click();
    await expect(queue.getByRole("status")).toHaveText(
      "Asked for a new candidate of TPL-10, after version 1. The worker prepares it next.",
    );
    const waiting = queue.getByTestId("preparation-00000000-0000-4000-8000-00000000c004");
    await expect(waiting).toContainText(
      "A new candidate waits for the worker, asked by synthetic-content-editor on",
    );
    // While the worker has it, the row offers no second request.
    await expect(waiting.getByRole("button")).toHaveCount(0);
    assert.deepEqual(sent, ["/admin/source-review/00000000-0000-4000-8000-00000000c004/prepare"]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("an acceptance reviewer reads a corpus's cases with what a confirmation claims, and records a decision with why, bound to the case's words", async () => {
  const sent: unknown[] = [];
  const deciding: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/acceptance-cases/decisions") {
      const body = route.request().postDataJSON() as { reason: string };
      sent.push(body);
      const listed = acceptanceCases("checker");
      listed.cases[1] = {
        ...listed.cases[1]!,
        decision: {
          answer: "rejected",
          reason: body.reason,
          reviewer: "user_synthetic_reviewer",
          createdAt: at(14),
        },
        decisions: 1,
      };
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(api.RecordAcceptanceDecisionResponse.parse({ ...listed, rejected: 1 })),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff/acceptance", deciding);
  try {
    await ready(page);
    await expect(page.getByTestId("text-acceptance-claim")).toHaveText(
      /It is not legal, tax or regulatory advice unless the reviewer is engaged to give that\./,
    );
    await expect(page.getByTestId("text-acceptance-tally")).toHaveText(
      "1 confirmed, 0 rejected and 1 without a decision, of 2 cases.",
    );
    const decided = page.getByTestId("acceptance-decision-EVAL-EDP-C001");
    await expect(decided).toContainText("Confirmed by user_synthetic_reviewer on");
    await expect(decided).toContainText("· 1 earlier decision");
    await page.getByTestId("tab-acceptance-checker").click();
    const scenario = page.getByTestId("acceptance-case-CHK-CAND-SYNTH-002");
    await expect(scenario).toContainText("No decision on these words yet.");
    await expect(scenario).toContainText("Hold the guide until its source is checked again.");
    await expect(scenario).toContainText("The guide is published on a source not checked for over a day.");
    await expect(scenario).toContainText("SYNTH-SOURCE-02");
    await scenario.getByRole("button", { name: "Record a decision" }).click();
    const form = page.getByTestId("form-acceptance-CHK-CAND-SYNTH-002");
    const save = form.getByRole("button", { name: "Save the decision" });
    await expect(save).toBeDisabled();
    await form.getByRole("radio", { name: /^Reject/ }).check();
    const why = form.getByRole("textbox", { name: "Why" });
    await expect(why).toHaveAccessibleDescription(/in 20 to 2,000 characters/);
    await why.fill("The scenario's expected result leaves out the exception in the cited section.");
    // While a decision is started, the other sets and the other cases wait.
    await expect(page.getByTestId("tab-acceptance-editorial")).toBeDisabled();
    await expect(
      page
        .getByTestId("acceptance-case-CHK-CAND-SYNTH-001")
        .getByRole("button", { name: "Record a decision" }),
    ).toBeDisabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the acceptance cases with a decision started"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the rest.
    await page.setViewportSize({ width: 360, height: 640 });
    await save.click();
    const saved = page.getByRole("status").filter({ hasText: "Recorded" });
    await expect(saved).toHaveText("Recorded: you rejected the expected outcome of CHK-CAND-SYNTH-002.");
    await expect(saved).toBeFocused();
    await expect(page.getByTestId("acceptance-decision-CHK-CAND-SYNTH-002")).toContainText(
      "Rejected by user_synthetic_reviewer on",
    );
    await expect(page.getByTestId("text-acceptance-tally")).toHaveText(
      "1 confirmed, 1 rejected and 0 without a decision, of 2 cases.",
    );
    assert.deepEqual(sent, [
      {
        corpus: "checker",
        caseId: "CHK-CAND-SYNTH-002",
        caseHash: "b".repeat(64),
        answer: "rejected",
        reason: "The scenario's expected result leaves out the exception in the cited section.",
      },
    ]);
    await expect(page.getByTestId("tab-acceptance-editorial")).toBeEnabled();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("an acceptance reviewer reads the latest kept run of a corpus, and records whether it met a case with why, bound to the case as kept", async () => {
  const sent: unknown[] = [];
  const deciding: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/acceptance-runs/decisions") {
      const body = route.request().postDataJSON() as { reason: string };
      sent.push(body);
      const view = acceptanceRun("checker");
      view.run!.left[1] = {
        ...view.run!.left[1]!,
        decision: {
          answer: "not_met",
          reason: body.reason,
          reviewer: "user_synthetic_reviewer",
          createdAt: at(14),
        },
        decisions: 1,
      };
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify(
          api.RecordAcceptanceRunDecisionResponse.parse({ ...view, run: { ...view.run!, notMet: 1 } }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff/acceptance", deciding);
  try {
    await ready(page);
    await page.getByTestId("tab-acceptance-view-run").click();
    await expect(page.getByTestId("text-acceptance-no-run")).toHaveText(
      "No run of this suite is kept for review yet. Its command keeps one when it is run with --keep-for-review.",
    );
    await page.getByTestId("tab-acceptance-checker").click();
    const run = page.getByTestId("acceptance-kept-run");
    await expect(run).toContainText("Kept by synthetic-operator on");
    await expect(run).toContainText("The suite's own results: 2 differs, 78 matches expected.");
    await expect(page.getByTestId("text-acceptance-run-tally")).toHaveText(
      "1 met, 0 not met and 1 without a decision, of 2 left for a reviewer.",
    );
    await expect(page.getByTestId("text-acceptance-run-score")).toHaveText(
      "With the record, 1 of 80 scored cases count, and 80 must count. This accepts no requirement.",
    );
    await expect(page.getByTestId("run-decision-CHK-CAND-SYNTH-001")).toContainText(
      "Met, by user_synthetic_reviewer on",
    );
    const open = page.getByTestId("run-case-CHK-CAND-SYNTH-002");
    await expect(open).toContainText("result: Likely relevant");
    await expect(open).toContainText("The suite's result: differs. The research note's own result");
    await open.getByRole("button", { name: "Record a decision" }).click();
    const form = page.getByTestId("form-run-CHK-CAND-SYNTH-002");
    const save = form.getByRole("button", { name: "Save the decision" });
    await expect(save).toBeDisabled();
    await form.getByRole("radio", { name: /^Not met/ }).check();
    const why = form.getByRole("textbox", { name: "Why" });
    await expect(why).toHaveAccessibleDescription(
      /what in the run's result meets the case, or what it misses/,
    );
    await why.fill("The live result names importation, which the scenario's answers rule out.");
    // While a decision is started, the other corpora and the other view wait.
    await expect(page.getByTestId("tab-acceptance-editorial")).toBeDisabled();
    await expect(page.getByTestId("tab-acceptance-view-expected")).toBeDisabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the latest kept run with a decision started"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the rest.
    await page.setViewportSize({ width: 360, height: 640 });
    await save.click();
    const saved = page.getByRole("status").filter({ hasText: "Recorded" });
    await expect(saved).toHaveText("Recorded: you decided the run did not meet CHK-CAND-SYNTH-002.");
    await expect(saved).toBeFocused();
    await expect(page.getByTestId("run-decision-CHK-CAND-SYNTH-002")).toContainText(
      "Not met, by user_synthetic_reviewer on",
    );
    assert.deepEqual(sent, [
      {
        corpus: "checker",
        runId: "00000000-0000-4000-8000-0000000aa001",
        caseId: "CHK-CAND-SYNTH-002",
        caseHash: "d".repeat(64),
        resultHash: "f".repeat(64),
        answer: "not_met",
        reason: "The live result names importation, which the scenario's answers rule out.",
      },
    ]);
    await expect(page.getByTestId("tab-acceptance-view-expected")).toBeEnabled();
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("the triage queue names a library referral's entry and holds that exact version in the staff library", async () => {
  const referral = {
    id: "00000000-0000-4000-8000-00000000a7f1",
    caseId: "00000000-0000-4000-8000-00000000a701",
    reference: "VALO-SYNTH-1",
    targetKind: "library",
    targetId: "00000000-0000-4000-8000-00000000a7e1",
    targetVersion: 2,
    targetHash: "a".repeat(64),
    targetTitle: "Synthetic sales agreement",
    status: "queued",
    reason: "Synthetic referral: the payment clause reads wrongly.",
    sourceImpactId: null,
    libraryHoldId: null,
    caseVersion: 2,
    createdAt: at(18),
    updatedAt: at(18),
  };
  let listed = api.ListContentEscalationsResponse.parse({
    escalations: [referral],
    page: 1,
    pageSize: 25,
    hasMore: false,
    notice: "Synthetic test fixture.",
  });
  const sent: unknown[] = [];
  const triaging: Api = async (route, method, path, query) => {
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "GET" && path === "/admin/support-escalations") await json(listed);
    else if (method === "POST" && path === `/admin/support-escalations/${referral.id}/action`) {
      sent.push(route.request().postDataJSON());
      const held = {
        ...referral,
        status: "acknowledged",
        libraryHoldId: "00000000-0000-4000-8000-00000000a7f2",
      };
      listed = api.ListContentEscalationsResponse.parse({
        ...listed,
        escalations: [{ ...held, caseVersion: 3 }],
      });
      const { reference: _r, targetTitle: _t, caseVersion: _v, ...row } = held;
      await json(
        api.ActOnContentEscalationResponse.parse({
          escalation: row,
          caseVersion: 3,
          notice: "Exact version held in the staff library.",
        }),
      );
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", triaging);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-content").click();
    const queue = page.getByTestId("content-escalations");
    await expect(queue).toContainText('queued · guide or template "Synthetic sales agreement", version 2');
    await queue.getByRole("button", { name: "Review referred version" }).click();
    await expect(queue.getByRole("heading", { level: 3, name: /^Referred guide or template/ })).toHaveText(
      'Referred guide or template "Synthetic sales agreement", version 2',
    );
    await expect(queue).toContainText("Hold from new use");
    await expect(queue).toContainText("copies none of its words");
    const hold = queue.getByRole("button", { name: "Hold this version from new use" });
    await expect(hold).toBeDisabled();
    await queue
      .getByLabel("Triage reason and relevant evidence")
      .fill("Synthetic triage: check the payment clause.");
    await expect(hold).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the triage queue with a library referral"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await hold.click();
    await expect(
      queue.getByText(
        "The referred version is held from new use. A Content editor reassesses it, or the owner for a regulatory article. No AI work was dispatched and publication was not approved.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(hold).toBeDisabled();
    assert.deepEqual(
      sent.map((body) => {
        const { idempotencyKey: _key, ...rest } = body as Record<string, unknown>;
        return rest;
      }),
      [
        {
          expectedVersion: 2,
          action: "hold_and_reassess",
          body: "Synthetic triage: check the payment clause.",
        },
      ],
    );
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// docs/architecture/library-holds.md, slice 3 (ADM-008): the owner's panel lists the reported problems
// with the versions of a rule the owner signed.
test("the owner's rule panel lists the reported problems with the versions the owner signed", async () => {
  const shown = (answers["GET /admin/owner-rules"] as { items: Record<string, unknown>[] }).items[0]!;
  const listed = api.ListOwnerRulesResponse.parse({
    items: [
      {
        ...shown,
        live: { version: 1, manifestHash: "b".repeat(64) },
        referrals: [
          {
            reference: "VALO-SYNTH-2",
            version: 1,
            status: "acknowledged",
            reason: "Synthetic referral: the rule's next step reads wrongly.",
            held: true,
            referredAt: at(18),
          },
          {
            reference: "VALO-SYNTH-3",
            version: 1,
            status: "queued",
            reason: "Synthetic referral: the rule names the wrong office.",
            held: false,
            referredAt: at(19),
          },
        ],
      },
    ],
  });
  const owning: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/owner-rules")
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(listed) });
    else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", owning);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Requirements check: rule sign-off" });
    await panel.getByLabel("Prepared rule").selectOption(String(shown.ruleId));
    const reports = panel.getByRole("region", { name: "Reported problems" });
    await expect(reports).toContainText("Content staff triage these in the support queue.");
    await expect(reports.getByTestId("owner-rule-referral")).toHaveText([
      "VALO-SYNTH-2, about version 1, reported 18 Nov 2026. Content staff held that version, so the requirements check no longer uses it.Synthetic referral: the rule's next step reads wrongly.",
      "VALO-SYNTH-3, about version 1, reported 19 Nov 2026. That version is not held.Synthetic referral: the rule names the wrong office.",
    ]);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's rule panel with reported problems"), []);
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// docs/architecture/reviewed-route.md, slice 2b (EDP-002, EDP-004, ADM-005): the development owner reads a
// prepared guide's whole text, each sentence with the passage it rests on and where each source's copy
// stands, and confirms the check of that exact guide. A guide that something holds offers no check.
test("the owner's guide panel shows a prepared guide's text, passages and sources, and records the check of that exact guide only when nothing holds it", async () => {
  const source = {
    id: "SYNTH-ACT-1",
    title: "Synthetic Act, section 1",
    url: "https://example.test/synthetic-act",
    passage: "Every synthetic business shall keep a synthetic register.",
    checkedAt: at(25),
    state: "holds" as const,
  };
  const guide = {
    versionId: "00000000-0000-4000-8000-0000000b0001",
    guideId: "GUD-02",
    title: "Synthetic guide to keeping a register",
    version: 1,
    candidateHash: "c".repeat(64),
    preparedAt: at(25),
    reviewBy: at(29),
    saved: false,
    text: ["A synthetic business keeps a synthetic register.", "What it covers: a synthetic scope."],
    claims: [
      {
        text: "A synthetic business keeps a synthetic register.",
        kind: "source_statement" as const,
        sourceId: source.id,
        locator: "section 1",
        quote: "shall keep a synthetic register",
        held: false,
      },
    ],
    sources: [source],
    holds: [],
    lastCheck: null,
  };
  const held = {
    ...guide,
    versionId: "00000000-0000-4000-8000-0000000b0002",
    guideId: "GUD-03",
    title: "Synthetic guide whose source is stale",
    candidateHash: "d".repeat(64),
    sources: [{ ...source, state: "not_current" as const }],
    holds: [
      "The copy of Synthetic Act, section 1 was not checked within the last day, or its last check failed. Wait for the daily source check, then check again.",
    ],
  };
  const before = api.ListReviewedGuidesResponse.parse({ items: [guide, held] });
  const after = api.ListReviewedGuidesResponse.parse({
    items: [{ ...guide, lastCheck: { checkedAt: at(26), countsUntil: at(27), counts: true } }, held],
  });
  const sent: unknown[] = [];
  let checked = false;
  const owning: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/reviewed-guides")
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(checked ? after : before),
      });
    else if (method === "POST" && path === `/admin/reviewed-guides/${guide.versionId}/checks`) {
      sent.push(route.request().postDataJSON());
      checked = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.CheckReviewedGuideResponse.parse({
            versionId: guide.versionId,
            guide: guide.guideId,
            version: 1,
            candidateHash: guide.candidateHash,
            checkedAt: at(26),
            sources: 1,
          }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", owning);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Guides on the reviewed route" });
    const confirmation = panel.getByLabel(/I have read this guide's whole text/);
    // A guide that something holds says what, and offers no check.
    await panel.getByLabel("Prepared guide").selectOption(held.versionId);
    await expect(panel.getByTestId("list-reviewed-guide-holds")).toContainText(
      "was not checked within the last day, or its last check failed",
    );
    await expect(panel).toContainText(
      "Its copy was not checked within the last day, or the last check failed.",
    );
    await expect(confirmation).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Confirm my check of GUD-03" })).toBeDisabled();
    // A guide that nothing holds: its text, its sentence with the passage it rests on, and its source.
    await panel.getByLabel("Prepared guide").selectOption(guide.versionId);
    await expect(panel.getByTestId("text-reviewed-guide-last-check")).toHaveText(
      "You have not checked this guide's sources yet.",
    );
    await expect(panel).toContainText(
      "What the law says. Synthetic Act, section 1, section 1: “shall keep a synthetic register”",
    );
    await expect(panel).toContainText(
      "The daily source check last read it 25 Nov 2026, 10:00. Its copy holds the passage and every quotation from it.",
    );
    await expect(panel).toContainText("Nothing holds it.");
    await panel.getByText("Its whole text").click();
    await expect(panel).toContainText("What it covers: a synthetic scope.");
    const confirm = panel.getByRole("button", { name: "Confirm my check of GUD-02" });
    await expect(confirm).toBeDisabled();
    await confirmation.check();
    await expect(confirm).toBeEnabled();
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's guide panel"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the next.
    await page.setViewportSize({ width: 360, height: 640 });
    // The check is of the exact guide shown, by its checksum.
    await confirm.click();
    await expect(panel.getByRole("status")).toContainText(
      "Your check of Synthetic guide to keeping a register is recorded, 26 Nov 2026, 10:00.",
    );
    await expect(panel.getByTestId("text-reviewed-guide-last-check")).toHaveText(
      "You checked its sources 26 Nov 2026, 10:00. Its reviews can be admitted, and the guide released, until 27 Nov 2026, 10:00.",
    );
    assert.deepEqual(sent, [{ confirmCandidateHash: "c".repeat(64) }]);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's guide panel after a check"), []);
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

// ADM-009 (docs/architecture/audit-trail.md, slice 4): in the System area, a permanent system operator
// reads one history at a time, newest first, a page at a time.
test("the System area's audit history shows one history at a time and pages through it", async () => {
  const asked: string[] = [];
  const recording: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/audit-history")
      asked.push(`${query.get("kind")}:${query.get("page")}`);
    await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", recording);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const history = page.getByRole("region", { name: "Audit history" });
    const kind = (name: string) => history.getByRole("button", { name, exact: true });
    await expect(kind("Staff reads")).toHaveAttribute("aria-pressed", "true");
    await expect(kind("Refund changes")).toHaveAttribute("aria-pressed", "false");
    await expect(history.getByRole("list", { name: "Staff reads history" }).getByRole("listitem")).toHaveText(
      [
        "Read in system24 Nov 2026, 10:00 · user_synthetic_accessibility · audit_history:accessRead page 1 of the access history",
      ],
    );
    await expect(history.getByRole("navigation", { name: "History pages" })).toContainText("Page 1 of 2");
    await expect(history.getByRole("button", { name: "Newer" })).toBeDisabled();
    await history.getByRole("button", { name: "Older" }).click();
    await expect(history.getByRole("navigation", { name: "History pages" })).toContainText("Page 2 of 2");
    await expect(history.getByRole("button", { name: "Older" })).toBeDisabled();
    await expect(history).toContainText("Read page 2 of the access history");
    // Another history starts at its first page, and a refund's reason is never shown.
    await kind("Refund changes").click();
    await expect(kind("Refund changes")).toHaveAttribute("aria-pressed", "true");
    await expect(
      history.getByRole("list", { name: "Refund changes history" }).getByRole("listitem"),
    ).toHaveText([
      "approved24 Nov 2026, 10:00 · user_synthetic_finance · refund:00000000-0000-4000-8000-000000aa0002",
    ]);
    await expect(history.getByRole("navigation", { name: "History pages" })).toContainText("Page 1 of 2");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the audit history"), []);
    assert.deepEqual(asked, ["access:1", "access:2", "refunds:1"]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// SEC-008, NFR-010 (docs/architecture/alerts.md, part 1): in the System area, a system operator reads the
// alerts active now and the latest changes to them, each in plain words with its reading, its limit, the
// runbook to follow and the roles accountable.
test("the System area's alerts say in plain words what is active now and what changed, and fit a phone", async () => {
  const { page, unknown, errors, close } = await phone("/staff");
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const alerts = page.getByRole("region", { name: "Alerts" });
    await expect(alerts.getByRole("list", { name: "Active alerts" }).getByRole("listitem")).toHaveText([
      "One address is being refused again and againRaised 24 Nov 2026, 10:00Reading 21; limit 20Runbook: Security/privacy incident · Accountable: Incident lead + privacy owner",
    ]);
    await expect(alerts.getByRole("list", { name: "Latest alert changes" }).getByRole("listitem")).toHaveText(
      [
        "Raised 24 Nov 2026, 10:00: One address is being refused again and againReading 21; limit 20",
        "Cleared 23 Nov 2026, 10:00: Valo cannot read the export queueReading 3; limit 100",
        "Raised 22 Nov 2026, 10:00: Valo cannot read the export queueNo reading could be taken; limit 100",
      ],
    );
    await expect(alerts).toContainText("No alert is sent anywhere");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the System area's alerts"), []);
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
  // With nothing raised yet, the list says so.
  const quiet: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/operations/alerts")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.GetOperationalAlertsResponse.parse({ active: [], changes: [] })),
      });
    await answer(route, method, path, query);
  };
  const empty = await phone("/staff", quiet);
  try {
    await ready(empty.page);
    await empty.page.getByTestId("tab-staff-system").click();
    const alerts = empty.page.getByRole("region", { name: "Alerts" });
    await expect(alerts).toContainText("No alert is active.");
    await expect(alerts).toContainText("No alert has been raised yet.");
    assert.deepEqual([...new Set(empty.unknown)], []);
    assert.deepEqual(empty.errors, []);
  } finally {
    await empty.close();
  }
});

// PAY-007 (docs/architecture/reconciliation.md, slice 2): in the Finance area, a member of finance reads each
// difference a daily payment check found in plain words, and settles one only with what they found and why.
test("the Finance area says what each daily payment check found, settles a difference only with an outcome and a reason, and fits a phone", async () => {
  const settlements: unknown[] = [];
  const reason = "Synthetic: Paystack's record shows the event was sent an hour late.";
  const finance: Api = async (route, method, path, query) => {
    const settling = [paymentDifference, abandonedPaymentDifference].find(
      (row) => method === "POST" && path === `/admin/payment-checks/${row.id}/settlement`,
    );
    if (settling) {
      const sent = route.request().postDataJSON() as {
        outcome: "explained" | "no_payment_stands";
        reason: string;
      };
      settlements.push(sent);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SettleFinancePaymentCheckResponse.parse({
            ...settling,
            status: "resolved",
            outcome: sent.outcome,
            resolvedAt: at(25),
            resolvedByYou: true,
            reason: sent.reason,
          }),
        ),
      });
    }
    await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", finance);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-finance").click();
    const checks = page.getByRole("region", { name: "Daily payment checks" });
    const paid = checks.getByRole("article", { name: "valo-test-synthetic-paid" });
    await expect(paid).toContainText("₦2,500.00 · Test purchase verified · Checked for 24 Nov 2026");
    await expect(paid.getByRole("list", { name: "What differs" }).getByRole("listitem")).toHaveText([
      "The order has been paid for more than an hour, and Paystack's event for the payment has not arrived.",
      "The order is paid, and a template it bought is not available to the workspace, with no refund in full or dispute on record to explain it.",
    ]);
    // A paid order cannot be settled as having no payment.
    await expect(paid.getByRole("radio", { name: /^No payment stands/ })).toBeDisabled();
    await expect(paid).toContainText(
      "Valo holds this order as paid, so it cannot be settled as having no payment.",
    );
    // Nothing is recorded without an outcome and a reason of ten characters or more.
    const record = paid.getByRole("button", { name: "Record what you found" });
    await expect(record).toBeDisabled();
    await paid.getByRole("radio", { name: /^Explained/ }).check();
    await expect(record).toBeDisabled();
    await paid.getByLabel(/^Why: what you looked at/).fill("Too short");
    await expect(record).toBeDisabled();
    await paid.getByLabel(/^Why: what you looked at/).fill(reason);
    await record.click();
    await expect.poll(() => settlements).toEqual([{ outcome: "explained", reason }]);
    // An abandoned order the provider never answered for can be settled as having no payment.
    const abandoned = checks.getByRole("article", { name: "valo-test-synthetic-abandoned" });
    await expect(abandoned.getByRole("list", { name: "What differs" }).getByRole("listitem")).toHaveText([
      "Paystack gave no answer that could be used, three times, an hour apart.",
    ]);
    await expect(abandoned.getByRole("radio", { name: /^No payment stands/ })).toBeEnabled();
    // The outcome sent is the one chosen.
    const neverPaid = "Synthetic: Paystack's dashboard shows no payment for this reference.";
    await abandoned.getByRole("radio", { name: /^No payment stands/ }).check();
    await abandoned.getByLabel(/^Why: what you looked at/).fill(neverPaid);
    await abandoned.getByRole("button", { name: "Record what you found" }).click();
    await expect
      .poll(() => settlements)
      .toEqual([
        { outcome: "explained", reason },
        { outcome: "no_payment_stands", reason: neverPaid },
      ]);
    // The latest settled, with what was found, when, by whom and why.
    await expect(checks.getByRole("list", { name: "Latest settled" }).getByRole("listitem")).toHaveText([
      "valo-test-synthetic-settled: Explained, 20 Nov 2026, 10:00, by you.Synthetic: Paystack's own record shows the order's amount.",
    ]);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the Finance area's daily payment checks"), []);
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
  // With nothing found, and with the checks unreadable, each says so.
  const quiet: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/payment-checks")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.GetFinancePaymentChecksResponse.parse({ differences: [], settled: [] })),
      });
    await answer(route, method, path, query);
  };
  const empty = await phone("/staff", quiet);
  try {
    await ready(empty.page);
    await empty.page.getByTestId("tab-staff-finance").click();
    const checks = empty.page.getByRole("region", { name: "Daily payment checks" });
    await expect(checks).toContainText("No difference is waiting to be settled.");
    await expect(checks).toContainText("Nothing has been settled yet.");
    assert.deepEqual([...new Set(empty.unknown)], []);
    assert.deepEqual(empty.errors, []);
  } finally {
    await empty.close();
  }
});

// PAY-007 (docs/architecture/reconciliation.md, slice 3a): finance reads why each Paystack event waits for it,
// and settles one only with a reason.
test("the Finance area says why each Paystack event waits for finance, settles one only with a reason, and fits a phone", async () => {
  const settlements: unknown[] = [];
  const reason = "Synthetic: Paystack's dashboard shows a test payment that no order of Valo's made.";
  const finance: Api = async (route, method, path, query) => {
    if (method === "POST" && path === `/admin/payment-events/${unmatchedPaymentEvent.id}/settlement`) {
      const sent = route.request().postDataJSON() as { reason: string };
      settlements.push(sent);
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.SettleFinancePaymentEventResponse.parse({
            ...unmatchedPaymentEvent,
            resolvedAt: at(25),
            resolvedByYou: true,
            reason: sent.reason,
          }),
        ),
      });
    }
    await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", finance);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-finance").click();
    const events = page.getByRole("region", { name: "Paystack events waiting for finance" });
    const waiting = events.getByRole("article", { name: "valo-test-synthetic-unknown" });
    await expect(waiting).toContainText("A successful payment · Received 24 Nov 2026, 10:00");
    await expect(waiting).toContainText(
      "It names a reference that is no order or refund of Valo's, or no reference at all.",
    );
    // Nothing is recorded without a reason of ten characters or more.
    const record = waiting.getByRole("button", { name: "Record what you found" });
    await expect(record).toBeDisabled();
    await waiting.getByLabel(/^What did you find\?/).fill("Too short");
    await expect(record).toBeDisabled();
    await waiting.getByLabel(/^What did you find\?/).fill(reason);
    await record.click();
    await expect.poll(() => settlements).toEqual([{ reason }]);
    // The latest settled, with what it was, when, by whom and why.
    await expect(
      events.getByRole("list", { name: "Latest settled events" }).getByRole("listitem"),
    ).toHaveText([
      "valo-test-synthetic-refund: A refund, settled 21 Nov 2026, 10:00, by another member of finance.Synthetic: the refund was made at Paystack's dashboard.",
    ]);
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the Finance area's Paystack events"), []);
    assert.deepEqual([...new Set(unknown)], []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
  // With nothing waiting, it says so.
  const quiet: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/payment-events")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(api.GetFinancePaymentEventsResponse.parse({ waiting: [], settled: [] })),
      });
    await answer(route, method, path, query);
  };
  const empty = await phone("/staff", quiet);
  try {
    await ready(empty.page);
    await empty.page.getByTestId("tab-staff-finance").click();
    const events = empty.page.getByRole("region", { name: "Paystack events waiting for finance" });
    await expect(events).toContainText("No event is waiting for finance.");
    await expect(events).toContainText("No event has been settled yet.");
    assert.deepEqual([...new Set(empty.unknown)], []);
    assert.deepEqual(empty.errors, []);
  } finally {
    await empty.close();
  }
  // docs/architecture/reconciliation.md, slice 3b: what Paystack's own list of a day could not give waits
  // as the day's, named by the day as the site writes a day, and recorded rather than received.
  const listing = {
    ...unmatchedPaymentEvent,
    id: "00000000-0000-4000-8000-00000000e103",
    eventType: "listing",
    reference: "2026-11-23",
    finding: "LISTING_UNREAD",
  };
  const lists: Api = async (route, method, path, query) => {
    if (method === "GET" && path === "/admin/payment-events")
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.GetFinancePaymentEventsResponse.parse({
            waiting: [listing],
            settled: [
              {
                ...listing,
                id: "00000000-0000-4000-8000-00000000e104",
                reference: "2026-11-22",
                finding: "LISTING_INCOMPLETE",
                resolvedAt: at(23),
                resolvedByYou: true,
                reason: "Synthetic: the rest of the day's list was read at Paystack.",
              },
            ],
          }),
        ),
      });
    await answer(route, method, path, query);
  };
  const daily = await phone("/staff", lists);
  try {
    await ready(daily.page);
    await daily.page.getByTestId("tab-staff-finance").click();
    const events = daily.page.getByRole("region", { name: "Paystack events waiting for finance" });
    const day = events.getByRole("article", { name: "Paystack's list for 23 Nov 2026" });
    await expect(day).toContainText(
      "Paystack's list of a day's successful payments · Recorded 24 Nov 2026, 10:00",
    );
    await expect(day).toContainText(
      "Valo could not read Paystack's list of this day's successful payments, three times, an hour apart.",
    );
    await expect(
      events.getByRole("list", { name: "Latest settled events" }).getByRole("listitem"),
    ).toHaveText([
      "Paystack's list for 22 Nov 2026: Paystack's list of a day's successful payments, settled 23 Nov 2026, 10:00, by you.Synthetic: the rest of the day's list was read at Paystack.",
    ]);
    await settled(daily.page);
    assert.deepEqual(await phoneProblems(daily.page, "the Finance area's Paystack lists"), []);
    assert.deepEqual([...new Set(daily.unknown)], []);
    assert.deepEqual(daily.errors, []);
  } finally {
    await daily.close();
  }
});

// ADM-006 (docs/architecture/commercial-settings.md, slice 1): the owner previews a premium template's
// price, sees its exact terms and checksum, and records exactly those terms.
test("the owner's price screen previews a price's exact terms and records only what was previewed", async () => {
  const checksum = "c".repeat(64);
  const previews: unknown[] = [],
    recorded: unknown[] = [];
  const pricing: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/owner-prices/previews") {
      const body = route.request().postDataJSON() as Record<string, string> & { carries: boolean };
      previews.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.PreviewOwnerPriceResponse.parse({
            title: "Synthetic priced agreement",
            terms: {
              edition: body.edition,
              amountKobo: Math.round(Number(body.amount) * 100),
              licenceVersion: body.licenceVersion,
              licenceText: body.licenceText,
              taxTreatment: body.taxTreatment,
              vatBasisPoints: body.vat === "7.5" ? 750 : 0,
              from: body.from,
              carries: body.carries,
            },
            // 300,000 kobo × 750 ÷ 10,750 is 20,930.2 kobo (docs/architecture/live-payments.md, slice 2b).
            vat: body.vat === "7.5" ? { basisPoints: 750, vatKobo: 20_930, withoutVatKobo: 279_070 } : null,
            checksum,
          }),
        ),
      });
    } else if (method === "POST" && path === "/admin/owner-prices") {
      recorded.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.RecordOwnerPriceResponse.parse({
            priceId: "00000000-0000-4000-8000-00000000b004",
            edition: "00000000-0000-4000-8000-00000000b001",
            title: "Synthetic priced agreement",
            amountKobo: 300000,
            from: at(25),
            closed: [{ priceId: "00000000-0000-4000-8000-00000000b003", amountKobo: 250000 }],
          }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", pricing);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Premium template prices" });
    await expect(panel.getByRole("list", { name: "Published premium templates" })).toContainText(
      "₦2,500.00 from 21 Nov 2026, 10:00 · licence synthetic-premium-1 · Synthetic tax treatment",
    );
    const preview = panel.getByRole("button", { name: "Preview the exact terms" });
    await expect(preview).toBeDisabled();
    await panel.getByLabel("Template", { exact: true }).selectOption("00000000-0000-4000-8000-00000000b001");
    await panel.getByLabel("Amount in naira, such as 1500 or 1500.00").fill("3000.00");
    await panel.getByLabel("Licence version, such as premium-1").fill("synthetic-premium-2");
    await panel.getByLabel("Licence text").fill("Synthetic licence for one business's own use only.");
    await panel.getByLabel("Tax treatment, on one line").fill("Synthetic tax treatment");
    await panel.getByRole("checkbox", { name: /Carry this price to the template's later editions/ }).check();
    // The VAT the amount includes is asked for, even when it is none.
    await expect(preview).toBeDisabled();
    await panel.getByLabel("VAT the amount includes, as a percentage: 0 if none, such as 7.5").fill("7.5");
    await preview.click();
    const shown = panel.getByTestId("owner-price-preview");
    await expect(shown).toContainText("Amount₦3,000.00");
    await expect(panel.getByTestId("owner-price-vat")).toHaveText(
      "7.5%: ₦209.30 of the amount, ₦2,790.70 without it",
    );
    await expect(shown).toContainText("Later editionsCarries to each one as it is released");
    await expect(shown).toContainText(checksum);
    // A changed term asks for a new preview: recording confirms only the terms previewed.
    await panel.getByLabel("Amount in naira, such as 1500 or 1500.00").fill("3000.50");
    await expect(shown).toHaveCount(0);
    await panel.getByLabel("Amount in naira, such as 1500 or 1500.00").fill("3000.00");
    await preview.click();
    const record = panel.getByRole("button", { name: "Record this price" });
    await expect(record).toBeDisabled();
    await panel
      .getByLabel("Where your approval is written, such as a decision's reference")
      .fill("synthetic-owner-approval-2");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's price screen with a preview"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await record.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Price recorded: ₦3,000.00 for Synthetic priced agreement, from 25 Nov 2026, 10:00. The template's earlier price closes then.",
    );
    const terms = {
      edition: "00000000-0000-4000-8000-00000000b001",
      amount: "3000.00",
      licenceVersion: "synthetic-premium-2",
      licenceText: "Synthetic licence for one business's own use only.",
      taxTreatment: "Synthetic tax treatment",
      vat: "7.5",
      from: "now",
      carries: true,
    };
    // Two previews of the same terms: the changed amount was never previewed.
    assert.deepEqual(previews, [terms, terms]);
    assert.deepEqual(recorded, [{ ...terms, reference: "synthetic-owner-approval-2", confirm: checksum }]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// ADM-006 (docs/architecture/commercial-settings.md, slice 4b): the owner chooses a bundle's premium templates,
// previews its exact terms and checksum, and records exactly those terms.
test("the owner's bundle panel previews a bundle's exact terms and records only what was previewed", async () => {
  const checksum = "e".repeat(64);
  const previews: unknown[] = [],
    recorded: unknown[] = [];
  const titles: Record<string, string> = {
    "00000000-0000-4000-8000-00000000b002": "Synthetic priced agreement",
    "00000000-0000-4000-8000-00000000e002": "Synthetic second agreement",
    "00000000-0000-4000-8000-00000000e003": "Synthetic third agreement",
  };
  const bundling: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/owner-bundles/previews") {
      const body = route.request().postDataJSON() as Record<string, string> & { items: string[] };
      previews.push(body);
      const items = [...body.items].sort();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.PreviewOwnerBundleResponse.parse({
            templates: items.map((item) => ({
              item,
              title: titles[item],
              onSale: item !== "00000000-0000-4000-8000-00000000e002",
            })),
            terms: {
              bundle: body.bundle,
              title: body.title,
              items,
              amountKobo: Math.round(Number(body.amount) * 100),
              licenceVersion: body.licenceVersion,
              licenceText: body.licenceText,
              taxTreatment: body.taxTreatment,
              vatBasisPoints: 0,
              from: body.from,
            },
            vat: null,
            checksum,
          }),
        ),
      });
    } else if (method === "POST" && path === "/admin/owner-bundles") {
      recorded.push(route.request().postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.RecordOwnerBundleResponse.parse({
            bundleId: "00000000-0000-4000-8000-00000000e004",
            bundle: "synthetic-starter",
            title: "Synthetic starter bundle, second",
            amountKobo: 450000,
            from: at(25),
            closed: [{ bundleId: "00000000-0000-4000-8000-00000000e001", amountKobo: 400000 }],
          }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", bundling);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Bundles of premium templates" });
    const bundles = panel.getByRole("list", { name: "Bundles", exact: true });
    await expect(bundles).toContainText(
      "₦4,000.00 from 21 Nov 2026, 10:00 · licence synthetic-bundle-1 · Synthetic tax treatment",
    );
    await expect(bundles).toContainText("Holds: Synthetic priced agreement; Synthetic second agreement");
    const preview = panel.getByRole("button", { name: "Preview the exact terms" });
    await expect(preview).toBeDisabled();
    await panel.getByLabel(/^Bundle name, such as starter-pack/).fill("synthetic-starter");
    await panel.getByLabel("Title, on one line").fill("Synthetic starter bundle, second");
    await panel.getByRole("checkbox", { name: "Synthetic third agreement" }).check();
    await panel.getByLabel("Amount in naira, such as 1500 or 1500.00").fill("4500.00");
    await panel.getByLabel("Licence version, such as bundle-1").fill("synthetic-bundle-2");
    await panel.getByLabel("Licence text").fill("Synthetic licence for one business's own use only.");
    await panel.getByLabel("Tax treatment, on one line").fill("Synthetic tax treatment");
    await panel.getByLabel("VAT the amount includes, as a percentage: 0 if none, such as 7.5").fill("0");
    // One template is not a bundle.
    await expect(preview).toBeDisabled();
    await panel.getByRole("checkbox", { name: "Synthetic priced agreement" }).check();
    const unsold = panel.getByRole("checkbox", { name: "Synthetic second agreement · not on sale now" });
    await expect(unsold).not.toBeChecked();
    await preview.click();
    const shown = panel.getByTestId("owner-bundle-preview");
    await expect(shown).toContainText("Amount₦4,500.00");
    await expect(panel.getByTestId("owner-bundle-vat")).toHaveText("None");
    await expect(
      shown.getByRole("list", { name: "Templates in this bundle" }).getByRole("listitem"),
    ).toHaveText(["Synthetic priced agreement", "Synthetic third agreement"]);
    await expect(shown).toContainText(checksum);
    // A changed choice of templates asks for a new preview: recording confirms only the terms previewed.
    await unsold.check();
    await expect(shown).toHaveCount(0);
    await unsold.uncheck();
    await preview.click();
    const record = panel.getByRole("button", { name: "Record this bundle" });
    await expect(record).toBeDisabled();
    await panel
      .getByLabel("Where your approval is written, such as a decision's reference")
      .fill("synthetic-owner-bundle-approval-2");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's bundle panel with a preview"), []);
    await page.setViewportSize({ width: 360, height: 640 });
    await record.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Bundle recorded: Synthetic starter bundle, second at ₦4,500.00, from 25 Nov 2026, 10:00. Its earlier version closes then.",
    );
    const terms = {
      bundle: "synthetic-starter",
      title: "Synthetic starter bundle, second",
      items: ["00000000-0000-4000-8000-00000000e003", "00000000-0000-4000-8000-00000000b002"],
      amount: "4500.00",
      licenceVersion: "synthetic-bundle-2",
      licenceText: "Synthetic licence for one business's own use only.",
      taxTreatment: "Synthetic tax treatment",
      vat: "0",
      from: "now",
    };
    // Two previews of the same terms: the choice with the second agreement was never previewed.
    assert.deepEqual(previews, [terms, terms]);
    assert.deepEqual(recorded, [
      { ...terms, reference: "synthetic-owner-bundle-approval-2", confirm: checksum },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

test("the owner's settings panel previews a value's exact terms and records only what was previewed", async () => {
  const checksum = "d".repeat(64);
  const previews: unknown[] = [],
    recorded: unknown[] = [];
  const words = {
    drafting_workspace_daily: {
      kind: "count",
      title: "The drafting assistant's daily allowance for each workspace",
      unit: "drafts a day",
      yes: null,
      no: null,
    },
    purchase_carries_to_later_editions: {
      kind: "yes-no",
      title: "Whether a purchase carries to its template's later editions",
      unit: null,
      yes: "A purchase carries to its template's later editions, at no further charge",
      no: "A purchase covers only the edition bought, while it stays released",
    },
  } as const;
  const valueOf = (text: string) => (/^\d+$/.test(text) ? Number(text) : text === "yes");
  const setting: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/owner-settings/previews") {
      const body = route.request().postDataJSON() as {
        key: keyof typeof words;
        value: string;
        from: string;
      };
      previews.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.PreviewOwnerSettingResponse.parse({
            ...words[body.key],
            terms: { key: body.key, value: valueOf(body.value), from: body.from },
            checksum,
          }),
        ),
      });
    } else if (method === "POST" && path === "/admin/owner-settings") {
      const body = route.request().postDataJSON() as { key: keyof typeof words; value: string };
      recorded.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.RecordOwnerSettingResponse.parse({
            settingId: "00000000-0000-4000-8000-00000000c002",
            key: body.key,
            value: valueOf(body.value),
            from: at(25),
            closed:
              body.key === "drafting_workspace_daily"
                ? [{ settingId: "00000000-0000-4000-8000-00000000c001", value: 12 }]
                : [],
          }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", setting);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Commercial settings" });
    const values = panel.getByRole("list", { name: "Each setting and its values" });
    await expect(values).toContainText("12 drafts a day from 21 Nov 2026, 10:00");
    await expect(values).toContainText("120 drafts a day, the default: you have recorded no value.");
    const preview = panel.getByRole("button", { name: "Preview the exact value" });
    await expect(preview).toBeDisabled();
    await panel.getByLabel("Setting", { exact: true }).selectOption("drafting_workspace_daily");
    await panel.getByLabel("Drafts a day, a whole number").fill("40");
    await preview.click();
    const shown = panel.getByTestId("owner-setting-preview");
    await expect(shown).toContainText("SettingThe drafting assistant's daily allowance for each workspace");
    await expect(shown).toContainText("Value40 drafts a day");
    await expect(shown).toContainText(checksum);
    // A changed value asks for a new preview: recording confirms only the terms previewed.
    await panel.getByLabel("Drafts a day, a whole number").fill("41");
    await expect(shown).toHaveCount(0);
    await panel.getByLabel("Drafts a day, a whole number").fill("40");
    await preview.click();
    const record = panel.getByRole("button", { name: "Record this value" });
    await expect(record).toBeDisabled();
    await panel
      .getByLabel("Where your approval is written, such as a decision's reference")
      .fill("synthetic-owner-setting-approval");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's settings panel with a preview"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for the rule's check.
    await page.setViewportSize({ width: 360, height: 640 });
    await record.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Value recorded: 40 drafts a day for the drafting assistant's daily allowance for each workspace, from 25 Nov 2026, 10:00. The setting's earlier value closes then.",
    );
    // The access rule is answered yes or no, each in its own words, not as a number.
    await expect(values).toContainText(
      "A purchase carries to its template's later editions, at no further charge, the default: you have recorded no value.",
    );
    await panel.getByLabel("Setting", { exact: true }).selectOption("purchase_carries_to_later_editions");
    await expect(panel.getByLabel("Drafts a day, a whole number")).toHaveCount(0);
    await expect(preview).toBeDisabled();
    await panel
      .getByRole("radio", { name: "A purchase covers only the edition bought, while it stays released" })
      .check();
    await preview.click();
    await expect(shown).toContainText(
      "ValueA purchase covers only the edition bought, while it stays released",
    );
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's settings panel with the rule's preview"), []);
    await record.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Rule recorded from 25 Nov 2026, 10:00: A purchase covers only the edition bought, while it stays released.",
    );
    const terms = { key: "drafting_workspace_daily", value: "40", from: "now" };
    const rule = { key: "purchase_carries_to_later_editions", value: "no", from: "now" };
    // Two previews of the same terms: the changed value was never previewed.
    assert.deepEqual(previews, [terms, terms, rule]);
    assert.deepEqual(recorded, [
      { ...terms, reference: "synthetic-owner-setting-approval", confirm: checksum },
      { ...rule, reference: "synthetic-owner-setting-approval", confirm: checksum },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});

// docs/architecture/live-payments.md, slice 2c (PAY-008): the owner's refund policy panel lists each version with its
// words, their checksum and where its approval is written, and records a new version only as previewed, with the
// preview's checksum. The words are the owner's to write; these are synthetic.
test("the owner's refund policy panel lists each version, previews a new version's exact words and records only what was previewed", async () => {
  const checksum = "e".repeat(64),
    wordsSha256 = "f".repeat(64);
  const previews: unknown[] = [],
    recorded: unknown[] = [];
  const refundPolicy: Api = async (route, method, path, query) => {
    if (method === "POST" && path === "/admin/owner-refund-policy/previews") {
      const body = route.request().postDataJSON() as { version: string; words: string; from: string };
      previews.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.PreviewOwnerRefundPolicyResponse.parse({ terms: body, wordsSha256, checksum }),
        ),
      });
    } else if (method === "POST" && path === "/admin/owner-refund-policy") {
      const body = route.request().postDataJSON() as { version: string };
      recorded.push(body);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(
          api.RecordOwnerRefundPolicyResponse.parse({
            policyId: "00000000-0000-4000-8000-00000000c102",
            version: body.version,
            from: at(25),
            closed: [{ policyId: "00000000-0000-4000-8000-00000000c101", version: "synthetic-refunds-1" }],
          }),
        ),
      });
    } else await answer(route, method, path, query);
  };
  const { page, unknown, errors, close } = await phone("/staff", refundPolicy);
  try {
    await ready(page);
    await page.getByTestId("tab-staff-system").click();
    const panel = page.getByRole("region", { name: "Valo's refund policy" });
    const versions = panel.getByRole("list", { name: "The versions of the refund policy, the newest first" });
    await expect(versions).toContainText("Version synthetic-refunds-1");
    await expect(versions).toContainText("From 21 Nov 2026, 10:00");
    await expect(versions).toContainText(
      "Approval: synthetic-owner-refund-approval (approved by the development owner, user_synthetic_owner)",
    );
    await versions.getByText("Read its words").click();
    await expect(
      versions.getByRole("region", { name: "The words of version synthetic-refunds-1" }),
    ).toHaveText("Synthetic refund policy words, version one.");
    await expect(versions).toContainText("SHA-256 " + "a".repeat(64));
    const preview = panel.getByRole("button", { name: "Preview the exact version" });
    await expect(preview).toBeDisabled();
    const words = "Synthetic refund policy words, version two.";
    await panel.getByLabel("Its label, such as refunds-2026-12").fill("synthetic-refunds-2");
    await panel.getByLabel("The policy's words, as you approve them").fill(words);
    await expect(panel.getByText(`${words.length} of 20 to 20,000 characters.`)).toBeVisible();
    // A label the test policy could have is not previewed.
    await panel.getByLabel("Its label, such as refunds-2026-12").fill("test-refunds-2");
    await expect(preview).toBeDisabled();
    await panel.getByLabel("Its label, such as refunds-2026-12").fill("synthetic-refunds-2");
    await preview.click();
    const shown = panel.getByTestId("owner-refund-policy-preview");
    await expect(shown).toContainText("Labelsynthetic-refunds-2");
    await expect(shown).toContainText("StartsWhen you record it");
    await expect(shown.getByRole("region", { name: "The words you are recording" })).toHaveText(words);
    await expect(shown).toContainText(wordsSha256);
    await expect(shown).toContainText(checksum);
    // A changed word asks for a new preview: recording confirms only the terms previewed.
    await panel.getByLabel("The policy's words, as you approve them").fill(words.replace(".", "!"));
    await expect(shown).toHaveCount(0);
    await panel.getByLabel("The policy's words, as you approve them").fill(words);
    await preview.click();
    const record = panel.getByRole("button", { name: "Record this version" });
    await expect(record).toBeDisabled();
    await panel
      .getByLabel("Where your approval is written, such as a decision's reference")
      .fill("synthetic-owner-refund-approval-2");
    await settled(page);
    assert.deepEqual(await phoneProblems(page, "the owner's refund policy panel with a preview"), []);
    // The check ends on a 320-pixel screen; the phone is 360 pixels wide again for recording.
    await page.setViewportSize({ width: 360, height: 640 });
    await record.click();
    await expect(panel.getByRole("status")).toHaveText(
      "Version synthetic-refunds-2 recorded, from 25 Nov 2026, 10:00. Version synthetic-refunds-1 closes then.",
    );
    const terms = { version: "synthetic-refunds-2", words, from: "now" };
    // Two previews of the same terms: the changed words were never previewed.
    assert.deepEqual(previews, [terms, terms]);
    assert.deepEqual(recorded, [
      { ...terms, reference: "synthetic-owner-refund-approval-2", confirm: checksum },
    ]);
    assert.deepEqual(errors, []);
    assert.deepEqual(unknown, []);
  } finally {
    await close();
  }
});
