/**
 * The owner's approval of live outbound email in production: null until the owner explicitly
 * approves live email sending (sender domain, DNS SPF/DKIM/DMARC, privacy notice, and webhook
 * secret), then the day of approval and the SHA-256 of the approved checklist text. Only a
 * launched production sends live customer email, only while this is set, and only with
 * `VALO_LIVE_EMAIL=approved-live-email`, `VALO_MESSAGE_SENDER=resend`, `RESEND_API_KEY`, and
 * `VALO_EMAIL_FROM`. Development and staging remain strictly restricted to configured test
 * recipients or allowlisted domains.
 */
export type LiveEmailApproval = {
  /** What it approves, so that no other approval of the owner's is taken for this one. */
  readonly approves: "live-email";
  /** The day the owner approved live email, as YYYY-MM-DD. */
  readonly approvedOn: string;
  /** The SHA-256 of the checklist's exact text the owner approved, in lowercase hexadecimal. */
  readonly checklistSha256: string;
};

export const LIVE_EMAIL_APPROVAL: LiveEmailApproval | null = null;
