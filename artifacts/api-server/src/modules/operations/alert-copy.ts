/**
 * NFR-010: every alert names its accountable roles and the runbook to follow, as
 * docs/valo/operating-runbooks.md names them. They are role assignments, not named or staffed
 * responders. Keyed by what the alert is about; a test drives every alert this module raises.
 */
export const ALERT_RUNBOOKS = {
  DATABASE: { runbook: "Site/database unavailable", accountable: "Engineering lead" },
  WORKER: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  EXPORTS: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  CLEANUP: { runbook: "Deletion and recovery", accountable: "Engineering + privacy owner" },
  EXPORT_RETENTION: { runbook: "Deletion and recovery", accountable: "Engineering + privacy owner" },
  WORKSPACE_CLEANUP: { runbook: "Deletion and recovery", accountable: "Engineering + privacy owner" },
  PRIVACY_REQUESTS: { runbook: "Deletion and recovery", accountable: "Engineering + privacy owner" },
  REMINDERS: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  JOB_QUEUE: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  MESSAGES: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  FAILED_MESSAGES: { runbook: "Broken export / AI outage", accountable: "Engineering" },
  NEW_ENQUIRIES: { runbook: "Provider enquiry dispute", accountable: "Support" },
  WAITING_ENQUIRIES: { runbook: "Provider enquiry dispute", accountable: "Support" },
  PAYMENTS: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  PAYMENT_DIFFERENCES: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  UNMATCHED_PAYMENT_EVENTS: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  REQUEST_FAILURES: { runbook: "Site/database unavailable", accountable: "Engineering lead" },
  REQUEST_TIME: { runbook: "Site/database unavailable", accountable: "Engineering lead" },
  DENIED_ACCESS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  SIGNATURE_FAILURES: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  SPREAD_REFUSALS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  LIMITED_CALLERS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  REFUSED_INPUT: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  ROLE_CHANGES: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  BULK_EXPORTS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  PAYMENT_ACTIVITY: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  AI_ACTIVITY: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  CHECKOUTS: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  CHECKOUT_AMOUNT: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  REFUNDS: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  REFUND_AMOUNT: { runbook: "Payment/entitlement failure", accountable: "Finance + engineering" },
  AI_SPEND: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  WORKSPACE_DOWNLOADS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  STAFF_COPIES: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  GUARD_REFUSALS: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  PRIVILEGED_READING: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
  HISTORY_INTEGRITY: { runbook: "Security/privacy incident", accountable: "Incident lead + privacy owner" },
} as const;
const alertSubject = (code: string) => code.replace(/_(BACKLOG|DETECTED|PROBE_UNAVAILABLE|UNAVAILABLE)$/, "");
export function alertRunbook(code: string) {
  const subject = alertSubject(code);
  return Object.hasOwn(ALERT_RUNBOOKS, subject)
    ? ALERT_RUNBOOKS[subject as keyof typeof ALERT_RUNBOOKS]
    : null;
}
/**
 * What each alert is about, in plain words for the staff who read it (docs/architecture/alerts.md, part
 * 1): what it says when raised, and what Valo reads for it, for when that reading cannot be taken.
 */
export const ALERT_WORDS = {
  DATABASE: { raised: "The database cannot be reached", reading: "the database" },
  WORKER: { raised: "The background worker is not running or is late", reading: "the background worker" },
  EXPORTS: {
    raised: "More exports are waiting than the worker is keeping up with",
    reading: "the export queue",
  },
  CLEANUP: { raised: "Files are waiting to be removed past their time", reading: "file removal" },
  EXPORT_RETENTION: { raised: "Expired files are waiting to be retired", reading: "expired files" },
  WORKSPACE_CLEANUP: {
    raised: "Whole-workspace downloads are waiting to be cleared away",
    reading: "whole-workspace downloads",
  },
  PRIVACY_REQUESTS: {
    raised: "A privacy request is open past the date Valo aims to finish it by",
    reading: "privacy requests",
  },
  REMINDERS: { raised: "Reminder emails are waiting past their time", reading: "reminder emails" },
  JOB_QUEUE: { raised: "Scheduled jobs are waiting past their start", reading: "the job queue" },
  MESSAGES: {
    raised: "Messages are waiting past their time to be sent",
    reading: "the messages waiting to be sent",
  },
  FAILED_MESSAGES: {
    raised: "A message failed to be sent in the last day",
    reading: "the messages that failed",
  },
  NEW_ENQUIRIES: {
    raised: "An enquiry is waiting for someone at Valo to take it",
    reading: "the enquiries nobody has taken",
  },
  WAITING_ENQUIRIES: {
    raised: "An enquiry has waited on Valo for more than two days",
    reading: "the enquiries waiting on Valo",
  },
  PAYMENTS: { raised: "A paid order is missing its access or its receipt", reading: "paid orders" },
  PAYMENT_DIFFERENCES: {
    raised: "A daily payment check found a difference",
    reading: "the daily payment checks",
  },
  UNMATCHED_PAYMENT_EVENTS: {
    raised: "A Paystack event matched nothing in Valo, or could not be processed",
    reading: "the Paystack events waiting for finance",
  },
  REQUEST_FAILURES: {
    raised: "Too many requests failed unexpectedly, counted in 1,000 over ten minutes",
    reading: "the request counts",
  },
  REQUEST_TIME: {
    raised: "Requests are slow: the time 95 in 100 took at most, in milliseconds over ten minutes",
    reading: "the request times",
  },
  DENIED_ACCESS: { raised: "One address is being refused again and again", reading: "refused requests" },
  SIGNATURE_FAILURES: {
    raised: "A message from the payment or email provider failed its signature check",
    reading: "the providers' signatures",
  },
  SPREAD_REFUSALS: {
    raised: "Requests from many addresses together are being refused",
    reading: "refused requests from every address",
  },
  LIMITED_CALLERS: { raised: "Many callers were refused by a limit", reading: "callers refused by a limit" },
  REFUSED_INPUT: {
    raised: "One address is sending input Valo refuses, again and again",
    reading: "refused input",
  },
  ROLE_CHANGES: { raised: "A staff role was changed in the last hour", reading: "staff role changes" },
  BULK_EXPORTS: { raised: "A caller reached the export limit", reading: "the export limit" },
  PAYMENT_ACTIVITY: { raised: "A caller reached a payment limit", reading: "the payment limits" },
  AI_ACTIVITY: {
    raised: "A caller reached the drafting assistant's limit",
    reading: "the drafting assistant's limit",
  },
  CHECKOUTS: { raised: "More checkouts began in the last hour than usual", reading: "checkouts begun" },
  CHECKOUT_AMOUNT: {
    raised: "Checkouts begun in the last hour came to more than usual, in naira",
    reading: "what checkouts came to",
  },
  REFUNDS: { raised: "More refunds were asked for in the last hour than usual", reading: "refund requests" },
  REFUND_AMOUNT: {
    raised: "Refunds authorised in the last hour came to more than usual, in naira",
    reading: "what refunds came to",
  },
  AI_SPEND: {
    raised:
      "The drafting assistant used more of its daily allowance in the last hour than usual, in hundredths of it",
    reading: "the drafting assistant's use",
  },
  WORKSPACE_DOWNLOADS: {
    raised: "More whole-workspace downloads were asked for in the last hour than usual",
    reading: "requests for whole-workspace downloads",
  },
  STAFF_COPIES: {
    raised: "Privacy staff prepared more copies of a workspace's data in the last hour than usual",
    reading: "staff copies of workspace data",
  },
  GUARD_REFUSALS: {
    raised: "The database refused a change to a record it protects",
    reading: "the database's refusals",
  },
  PRIVILEGED_READING: { raised: "A member of staff read more records than usual", reading: "staff reading" },
  HISTORY_INTEGRITY: {
    raised: "A history no longer matches its hourly count",
    reading: "the histories' counts",
  },
} as const satisfies Record<keyof typeof ALERT_RUNBOOKS, { raised: string; reading: string }>;
/** An alert's title, in plain words, or null for a code this module never raises. */
export function alertTitle(code: string) {
  const subject = alertSubject(code);
  if (!Object.hasOwn(ALERT_WORDS, subject)) return null;
  const words = ALERT_WORDS[subject as keyof typeof ALERT_WORDS];
  return code.endsWith("_PROBE_UNAVAILABLE") ? `Valo cannot read ${words.reading}` : words.raised;
}

export { alertSubject };
