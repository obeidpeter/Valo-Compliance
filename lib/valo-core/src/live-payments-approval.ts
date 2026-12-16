/**
 * The owner's approval of live payments (docs/architecture/live-payments.md): null until the owner approves the exact
 * text of docs/valo/live-payments-checklist.md, then the day of the approval and the SHA-256 of that text. Only a
 * launched production takes a real payment, only while it is set, and only with its own switch and a live key;
 * development and staging take Paystack's test payments only. Only the owner's explicit, current approval of the
 * checklist's exact text changes it: a test refuses a hash that is not the file's own, and keeps it null until the
 * owner approves.
 */
export type LivePaymentsApproval = {
  /** What it approves, so that no other approval of the owner's is taken for this one. */
  readonly approves: "live-payments";
  /** The day the owner approved the checklist, as YYYY-MM-DD. */
  readonly approvedOn: string;
  /** The SHA-256 of the checklist's exact text the owner approved, in lowercase hexadecimal. */
  readonly checklistSha256: string;
};

export const LIVE_PAYMENTS_APPROVAL: LivePaymentsApproval | null = null;
