/**
 * Valo's processing inventory (PRV-001; docs/architecture/processing-inventory.md). One record of what
 * Valo processes, why, on what proposed basis, about whom, who receives it, how long it is kept and in
 * which database tables. The privacy notice is made from it, and a test checks it against the database
 * schema and the processor review (docs/valo/processor-review.md).
 *
 * It is a draft for the privacy owner. Each lawful basis, recipient and retention period here is a
 * proposal for that owner to decide. It is not legal advice and not a privacy professional's review.
 */

/** The lawful bases the Nigeria Data Protection Act 2023 names for processing personal data. */
export type LawfulBasis =
  "consent" | "contract" | "legal_obligation" | "vital_interests" | "public_task" | "legitimate_interests";

/**
 * Data protection classification levels (OWASP ASVS v5.0.0-14.1.1 / v5.0.0-14.1.2).
 * Each level specifies encryption, integrity, retention, logging and access requirements
 * enforced across Valo's controls and checked against the schema in CI.
 */
export type DataProtectionLevel = "public" | "internal" | "confidential" | "restricted";

export type DataProtectionRequirement = {
  level: DataProtectionLevel;
  summary: string;
  encryption: string;
  integrity: string;
  retention: string;
  logging: string;
  access: string;
};

export const DATA_PROTECTION_LEVELS: Readonly<Record<DataProtectionLevel, DataProtectionRequirement>> = {
  public: {
    level: "public",
    summary: "Released public guides, templates, prices, sale policies and requirements-check rules.",
    encryption:
      "Served over HTTPS with HSTS in transit; managed database encryption at rest and restic-encrypted backups.",
    integrity:
      "SHA-256 content, source and policy hashes verified at publication; only valo_publisher_login may publish.",
    retention:
      "Published editions remain archived for traceability when replaced or withdrawn; backups retained for 35 days.",
    logging: "Route pattern, status code and latency logged; no private data exists at this level.",
    access:
      "Public read-only API; writes restricted to reviewed staff roles and isolated publication logins.",
  },
  internal: {
    level: "internal",
    summary:
      "Operational telemetry, audit checksums, source snapshots, editorial runs and inference budget ledgers without personal data.",
    encryption:
      "HTTPS in transit for all provider and source calls; managed encryption at rest and restic-encrypted backups.",
    integrity:
      "Append-only history digests, SHA-256 source/candidate checksums and database trigger guards against tampering.",
    retention:
      "Retained according to operational, audit or source-evidence needs; encrypted backups retained for 35 days.",
    logging: "Structured JSON operational events without credentials, raw payloads or customer identifiers.",
    access:
      "Restricted to Valo backend services, dedicated editorial/review/drafter database logins and authorised staff roles.",
  },
  confidential: {
    level: "confidential",
    summary:
      "Account metadata, business profiles, requirements-check results, tasks, reminders and non-payment account messages.",
    encryption:
      "HTTPS/TLS in transit, managed database encryption at rest, restic-encrypted backups and keyed HMAC-SHA-256 for suppressions and unsubscribe marks.",
    integrity:
      "OpenAPI Zod schema validation, versioned profile/consent history and optimistic revision checks.",
    retention:
      "Kept while the account is open and deleted on verified erasure (with 35-day encrypted backup expiry); email delivery reports 30 days and keyed suppression hashes 180 days.",
    logging:
      "Zero personal values, emails, names or query parameters in process logs; only route pattern, correlation ID and status code.",
    access:
      "Authenticated workspace members only, enforced by API session verification and PostgreSQL row-level security via valo_workspace_login.",
  },
  restricted: {
    level: "restricted",
    summary:
      "Customer document bodies and exports, payment/refund/dispute records, AI drafting inputs/outputs, support threads, privacy requests, security keys and staff audit trails.",
    encryption:
      "HTTPS/TLS in transit, managed encryption at rest, private non-public object storage, restic-encrypted backups and HMAC-SHA-256/SHA-512 seals, signatures and scoped credentials.",
    integrity:
      "Append-only database triggers on audit/privacy/payment histories, SHA-256 file and erasure seals, hourly digest verification and strict schema validation.",
    retention:
      "Documents/exports purged on expiry or verified erasure (with signed erasure seals); financial, privacy-tombstone and staff audit records retained per legal/owner schedule; encrypted backups 35 days.",
    logging:
      "Strictly prohibited in process logs; redaction enforced and verified with synthetic private-marker canary tests.",
    access:
      "Workspace RLS (valo_workspace_login) with per-transaction HMAC credentials for customer data; independent staff role plus fresh MFA and mandatory pre-read audit logging for authorised staff.",
  },
};

/**
 * An outside service that may receive personal data, by its name in the processor review's table of
 * services. Healthchecks.io and GitHub are not among them: the review says they receive no customer data.
 */
export type ProcessorName =
  | "Replit"
  | "Neon"
  | "Clerk"
  | "Resend, through Replit Connectors"
  | "Paystack"
  | "OpenAI, through Replit AI Integrations"
  | "Backblaze B2";

export type ProcessingActivity = {
  id: string;
  /** What the activity is, as the notice names it. */
  title: string;
  /** Sensitivity classification linking this activity to DATA_PROTECTION_LEVELS controls. */
  protectionLevel: DataProtectionLevel;
  purpose: string;
  /** The proposed lawful basis, and why, for the privacy owner to decide. */
  basis: LawfulBasis;
  basisReason: string;
  /** The kinds of data, in plain words. */
  data: readonly string[];
  /** The people the data is about. */
  subjects: readonly string[];
  /** Who at Valo reads it, if anyone. */
  staff: string | null;
  /** The outside services it reaches. */
  services: readonly ProcessorName[];
  retention: string;
  /** For optional processing: the consent that starts it, which the person can withdraw. */
  consent: string | null;
  /** The database tables that hold it. */
  tables: readonly string[];
};

/** The approved policy is distinct from evidence that a particular site has working backups. */
export const BACKUP_RETENTION =
  "Valo's policy is to keep encrypted backups for 35 days. We have yet to verify backup coverage and deletion times for the public test site.";

export const processingInventory: readonly ProcessingActivity[] = [
  {
    id: "accounts",
    title: "Your account and sign-in",
    protectionLevel: "confidential",
    purpose:
      "To let you sign in, keep your workspace private to you, and tell your workspace apart from others.",
    basis: "contract",
    basisReason: "Needed to give you the service you signed up for.",
    data: [
      "the identifier the sign-in provider gives your account",
      "your verified email address",
      "your workspace and who belongs to it",
    ],
    subjects: ["account holders"],
    staff: null,
    services: ["Clerk", "Replit", "Neon"],
    retention:
      "Kept while your account is open. A verified deletion request removes your workspace's records at Valo. The sign-in provider keeps its own account record, which Valo's deletion does not yet reach.",
    consent: null,
    tables: ["valo_workspaces", "valo_memberships"],
  },
  {
    id: "business_profile",
    title: "Your business profile",
    protectionLevel: "confidential",
    purpose:
      "To tailor the requirements check and your documents to your business, and to keep each earlier version of the profile.",
    basis: "contract",
    basisReason: "Needed to give you the requirements check and documents you ask for.",
    data: [
      "your business's name, legal form, registration status and activities",
      "its state and local government area, number of employees and turnover band",
      "whether it handles personal data, imports or manufactures",
      "your choice about marketing messages",
      "each change to your choices about marketing messages and reminders, with the version of this notice in force",
    ],
    subjects: ["account holders", "sole traders whose business details are about them"],
    staff: null,
    services: ["Replit", "Neon"],
    retention:
      "Kept while your account is open, with every earlier version. A verified deletion request removes them.",
    consent: null,
    tables: ["valo_profile_versions", "valo_consent_changes"],
  },
  {
    id: "documents",
    title: "Your documents and their files",
    protectionLevel: "restricted",
    purpose:
      "To let you keep business records, prepare and download documents, and find out when a template you used changes.",
    basis: "contract",
    basisReason: "Needed to give you the documents you make.",
    data: [
      "what you write in your documents, and every saved version",
      "saved customer and supplier details, items, quotations, invoices, dates, payment records, logos and signatory text you choose to keep",
      "the details of other people your documents name, such as employees or customers",
      "the Word and PDF files made from them",
      "the templates you save, and notices about their editions",
    ],
    subjects: [
      "account holders",
      "customers, suppliers and other people named in documents and business records",
    ],
    staff: null,
    services: ["Replit", "Neon"],
    retention:
      "Kept while your account is open, until you delete them. The Word and PDF files Valo makes for you to download are kept at Valo only until their retention date; a copy you have saved stays yours. Business records stay in the workspace even if archived or reversed. A verified deletion request removes your documents and business records from Valo.",
    consent: null,
    tables: [
      "valo_documents",
      "valo_document_revisions",
      "valo_saved_templates",
      "valo_business_records",
      "valo_file_assets",
      "valo_export_jobs",
      "valo_export_objects",
      "valo_export_requests",
      "valo_edition_notices",
    ],
  },
  {
    id: "requirements_check",
    title: "The requirements check and your tasks",
    protectionLevel: "confidential",
    purpose:
      "To show which requirements may apply to your business, keep the results you save, and track the tasks you make from them.",
    basis: "contract",
    basisReason: "Needed to give you the requirements check you ask for.",
    data: [
      "your answers to the requirements check and its results",
      "your tasks, their dates and their state",
      "notices about rule changes and corrections that affect your results",
    ],
    subjects: ["account holders"],
    staff: null,
    services: ["Replit", "Neon"],
    retention: "Kept while your account is open. A verified deletion request removes them.",
    consent: null,
    tables: ["valo_assessments", "valo_tasks", "valo_rule_notices", "valo_correction_notices"],
  },
  {
    id: "reminders",
    title: "Reminder emails",
    protectionLevel: "confidential",
    purpose: "To email you before a task you made is due, only if you turn reminders on.",
    basis: "consent",
    basisReason: "Optional. You turn reminders on and off, and nothing else depends on them.",
    data: [
      "your reminder setting and the days before a due date you chose",
      "the reminders waiting to be sent",
      "what the email service reported about a reminder it took: that it was delivered, delayed, sent back or marked as spam",
      "whether Valo has stopped emailing your address, after an email to it came back for good or was marked as spam",
      "the link in each reminder that stops them without signing in: it tells Valo which workspace and which reminder it came from, and holds no name or address",
    ],
    subjects: ["account holders"],
    staff: null,
    services: ["Replit", "Neon", "Resend, through Replit Connectors"],
    retention:
      "Your setting is kept while your account is open. Valo stops emailing an address for 180 days after the last report that an email to it came back for good or was marked as spam. Public test accounts can save a preference while email reminders are paused.",
    consent: "Turning reminders on in your workspace.",
    tables: ["valo_reminder_preferences", "valo_reminder_outbox"],
  },
  {
    id: "orders",
    title: "Orders and payments",
    protectionLevel: "restricted",
    purpose:
      "To sell premium templates, record what you bought and its terms, and handle refunds, disputes and payment concerns.",
    basis: "contract",
    basisReason:
      "Needed to sell you what you buy. Keeping the record of a sale afterwards may also be a legal obligation, which the privacy owner has not yet decided.",
    data: [
      "what you ordered, its price and terms, and its reference",
      "your email address, sent to the payment provider at checkout",
      "the payment provider's reports of each payment, refund and dispute",
      "what you tell Valo about a payment concern",
    ],
    subjects: ["buyers"],
    staff: "Finance staff, for refunds, disputes and reconciliation.",
    services: ["Paystack", "Replit", "Neon"],
    retention:
      "Kept, including after a deletion request, until the owner decides how long financial records are kept. The owner has not decided. Payments run in test mode only.",
    consent: null,
    tables: [
      "valo_orders",
      "valo_payment_events",
      "valo_entitlements",
      "valo_purchase_outbox",
      "valo_refund_requests",
      "valo_refund_transitions",
      "valo_payment_disputes",
      "valo_dispute_information",
      "valo_dispute_actions",
      "valo_dispute_transitions",
      "valo_payment_reconciliations",
      "valo_payment_event_settlements",
      "valo_payment_concerns",
      "valo_payment_concern_events",
      "valo_concern_messages",
    ],
  },
  {
    id: "messages",
    title: "Messages about your account",
    protectionLevel: "confidential",
    purpose:
      "To email you what you need to know about your account, such as the receipt for a purchase, a refund the payment provider processed, and a change that affects what you saved, made or bought.",
    basis: "contract",
    basisReason:
      "Needed to give you what you bought, to tell you what happened to it, and to tell you when something you rely on in Valo was corrected, replaced or withdrawn. These messages carry no marketing.",
    data: [
      "which message Valo owes you, and the order, refund or day's changes it is about",
      "whether it is waiting, was taken for sending, or why it stopped",
      "what the email service reported about a message it took: that it was delivered, delayed, sent back or marked as spam",
      "a keyed checksum of an email address, where its email service sent an email back for good or an email to it was marked as spam, so that Valo stops sending optional emails to that address; the address itself is not kept with it",
    ],
    subjects: ["account holders"],
    staff: null,
    services: ["Replit", "Neon"],
    retention:
      "Kept while your account is open. A verified deletion request removes them. The email service's own report is kept for 30 days after Valo records what it said. An address's checksum is kept for 180 days after the last report about it; a deletion request does not remove it, because it is about the address and names no account. These messages are not yet sent to real addresses.",
    consent: null,
    tables: [
      "valo_messages",
      "valo_message_deliveries",
      "valo_email_events",
      "valo_email_suppressions",
      "valo_notice_digests",
    ],
  },
  {
    id: "ai_drafting",
    title: "The drafting assistant",
    protectionLevel: "restricted",
    purpose:
      "To suggest wording for a document, only when you ask for it and agree to the inputs being sent.",
    basis: "consent",
    basisReason: "Optional. You choose it for each request, and you can make every document without it.",
    data: [
      "the answers you choose to send with a request",
      "the suggestion that comes back",
      "how much the request cost",
    ],
    subjects: ["account holders", "people named in the answers they send"],
    staff: null,
    services: ["OpenAI, through Replit AI Integrations", "Replit", "Neon"],
    retention:
      "Not decided by the owner. No customer request reaches a model yet: none is approved. The AI provider's own retention has not been assessed.",
    consent: "Your agreement for each drafting request.",
    tables: ["valo_ai_drafts", "valo_inference_budget_events", "valo_drafting_attempts"],
  },
  {
    id: "support",
    title: "Support",
    protectionLevel: "restricted",
    purpose:
      "To answer your questions, including from someone who cannot sign in, and to let support staff see what you agree to share.",
    basis: "contract",
    basisReason:
      "Needed to answer you. Staff see your workspace's content only with your consent to share it, which you can refuse.",
    data: [
      "your messages and Valo's replies",
      "the contact email of someone who cannot sign in",
      "for a reply sent by email to someone who cannot sign in, whether it is waiting, was taken for sending or why it stopped, and what the email service reported about it",
      "what you agree to share with support staff, and the version of that agreement",
    ],
    subjects: ["account holders", "people who contact Valo without an account"],
    staff: "Support staff, and content staff for a problem with content.",
    services: ["Replit", "Neon"],
    retention:
      "Kept while your account is open. A verified deletion request replaces the words of your messages; the case and its record are kept.",
    consent: null,
    tables: [
      "valo_support_tickets",
      "valo_support_cases",
      "valo_support_messages",
      "valo_support_actions",
      "valo_support_events",
      "valo_support_escalations",
      "valo_access_support",
      "valo_support_emails",
    ],
  },
  {
    id: "privacy_requests",
    title: "Your privacy requests",
    protectionLevel: "restricted",
    purpose:
      "To handle your requests to see, download, correct or delete your data, and to show later that each was handled.",
    basis: "legal_obligation",
    basisReason: "The Nigeria Data Protection Act 2023 gives you these rights, and Valo must answer them.",
    data: [
      "your request, its messages and its steps",
      "the download prepared for you",
      "a minimal record that an erasure took place",
      "a hold privacy staff may place on your workspace, with why, which stops Valo's own deletion of its data while it stands",
    ],
    subjects: ["account holders"],
    staff: "Privacy staff, who handle each request.",
    services: ["Replit", "Neon"],
    retention:
      "The data download prepared for you is kept at Valo only until its retention date; a copy you have saved stays yours. A minimal record of each erasure is kept to show it happened, until the owner decides how long. A hold on your workspace is kept, with who placed and released it, when and why, until the owner decides how long.",
    consent: null,
    tables: [
      "valo_privacy_cases",
      "valo_privacy_events",
      "valo_privacy_messages",
      "valo_privacy_tombstones",
      "valo_privacy_erasure_objects",
      "valo_workspace_exports",
      "valo_workspace_export_attempts",
      "valo_privacy_holds",
    ],
  },
  {
    id: "security",
    title: "Security and abuse prevention",
    protectionLevel: "restricted",
    purpose:
      "To keep each workspace's data apart, limit repeated requests, and notice and investigate misuse.",
    basis: "legitimate_interests",
    basisReason: "Needed to protect your data and the service. It is limited to what keeps the service safe.",
    data: [
      "a record of what happens in your workspace",
      "counts of recent requests",
      "security events, which record a checksum in place of who was involved",
      "the keys that keep each workspace's data apart",
    ],
    subjects: ["account holders", "visitors"],
    staff: "System staff, to investigate a security event.",
    services: ["Replit", "Neon"],
    retention: "Not decided by the owner. Request counts expire within minutes.",
    consent: null,
    tables: ["valo_events", "valo_rate_buckets", "valo_security_signals", "valo_scope_keys"],
  },
  {
    id: "staff",
    title: "Valo's staff and the record of their work",
    protectionLevel: "restricted",
    purpose:
      "To give each member of staff only the access their role needs, and to record what they read, change, check and release.",
    basis: "legitimate_interests",
    basisReason: "Needed to run Valo safely and to show who did what.",
    data: [
      "each member of staff's sign-in identifier and roles",
      "for the daily message to each member of support staff counting the enquiries waiting, whether it is waiting, was taken for sending or why it stopped",
      "what they read in customers' areas, and why",
      "the checks, sign-offs, notes, prices, settings and releases they record",
    ],
    subjects: ["Valo's staff"],
    staff: "System staff, and the owner.",
    services: ["Clerk", "Replit", "Neon"],
    retention:
      "Kept as the record of Valo's work. It is never changed or removed. The owner has not decided a period.",
    consent: null,
    tables: [
      "valo_staff_assignments",
      "valo_staff_access_audit",
      "valo_staff_role_changes",
      "valo_acceptance_reviews",
      "valo_acceptance_runs",
      "valo_safety_control_audit",
      "valo_safety_switches",
      "valo_manual_regulatory_checks",
      "valo_manual_library",
      "valo_manual_withdrawals",
      "valo_manual_changes",
      "valo_manual_holds",
      "valo_manual_hold_lifts",
      "valo_manual_reviews",
      "valo_reviewed_guide_checks",
      "valo_rule_owner_signoffs",
      "valo_rule_changes",
      "valo_source_register",
      "valo_source_review_notes",
      "valo_source_review_preparations",
      "valo_source_impacts",
      "valo_publication_audit",
      "valo_price_changes",
      "valo_bundle_changes",
      "valo_commercial_setting_changes",
    ],
  },
];

/**
 * Tables that hold no personal data, each with why: Valo's own content, official sources, prices and
 * settings, and the machinery around them. A table with a column naming a person or a workspace never
 * belongs here (the inventory's test checks it).
 */
export const tablesWithoutPersonalData: Readonly<Record<string, string>> = {
  valo_commerce_versions: "which content versions can be sold",
  valo_prices: "template prices and their terms",
  valo_bundles: "bundles of templates and their prices",
  valo_commercial_settings: "Valo's commercial settings",
  valo_sale_policies: "Valo's own sale policies, such as its refund policy",
  valo_publication_policies: "Valo's publication policies",
  valo_content_versions: "Valo's templates and guides",
  valo_prepared_candidates: "content candidates awaiting their reviews",
  valo_publication_ai_attempts: "AI review attempts on Valo's own content",
  valo_editorial_runs: "AI runs on Valo's own content",
  valo_source_watches: "official sources the daily check reads",
  valo_source_check_jobs: "the daily source check's work",
  valo_source_snapshots: "copies of official sources",
  valo_source_release_bindings: "which copies a release rests on",
  valo_source_review_work: "content to review after a source changed",
  valo_source_dependency_jobs: "the work of finding what depends on a source",
  valo_rule_releases: "the requirements check's rules",
  valo_inference_budgets: "Valo's AI budget allocations",
  valo_history_digests: "checksums of the audit histories",
  valo_history_digest_changes: "changes to those checksums not yet folded in",
  valo_history_checks: "checks of those checksums",
  valo_operational_alerts: "the alerts the worker raised and cleared about Valo's own running",
  valo_request_minutes: "how many of the API's requests each minute failed or took how long",
  valo_page_timings: "how many visits to each public page each day took how long to show and respond",
  valo_payment_lists:
    "which days' lists of successful payments Valo read from Paystack, and how many each held",
};

/** Protection level assigned to each non-personal table (OWASP ASVS v5.0.0-14.1.1 / v5.0.0-14.1.2). */
export const tableProtectionLevels: Readonly<Record<string, DataProtectionLevel>> = {
  valo_commerce_versions: "internal",
  valo_prices: "public",
  valo_bundles: "public",
  valo_commercial_settings: "internal",
  valo_sale_policies: "public",
  valo_publication_policies: "internal",
  valo_content_versions: "public",
  valo_prepared_candidates: "internal",
  valo_publication_ai_attempts: "internal",
  valo_editorial_runs: "internal",
  valo_source_watches: "internal",
  valo_source_check_jobs: "internal",
  valo_source_snapshots: "internal",
  valo_source_release_bindings: "internal",
  valo_source_review_work: "internal",
  valo_source_dependency_jobs: "internal",
  valo_rule_releases: "public",
  valo_inference_budgets: "internal",
  valo_history_digests: "internal",
  valo_history_digest_changes: "internal",
  valo_history_checks: "internal",
  valo_operational_alerts: "internal",
  valo_request_minutes: "internal",
  valo_page_timings: "internal",
  valo_payment_lists: "internal",
};
