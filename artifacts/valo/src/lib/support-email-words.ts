import type { SupportEmail, SupportEmailStatus } from "@workspace/api-client-react";
import { deliveryWords } from "./delivery-words";

/**
 * How a reply sent by email to someone who could not sign in stands, in staff's words
 * (docs/architecture/messages.md, part 6). "Accepted" is not "delivered": the email service took it, and only
 * its own report says more. "Not emailed" is a reply the stand-in took: nothing left Valo.
 */
export const SUPPORT_EMAIL_STATUS: Record<SupportEmailStatus, { label: string; means: string }> = {
  queued: { label: "Email waiting", means: "The reply has not been emailed yet." },
  sending: { label: "Email being sent", means: "Valo is sending the reply now. It is not confirmed yet." },
  held: { label: "Email on hold", means: "The reply has not been emailed. It is on hold." },
  accepted: {
    label: "Email accepted",
    means: "The email service accepted the reply. That does not show it reached the inbox.",
  },
  recorded: {
    label: "Not emailed",
    means: "Nothing was emailed: Valo was not sending emails, so the reply stayed on the case.",
  },
  failed: {
    label: "Email not confirmed",
    means: "The email service never confirmed that it took the reply, and Valo has stopped trying.",
  },
  cancelled: { label: "Email cancelled", means: "The reply will not be emailed. It stays on the case." },
};

/** Why an emailed reply is in its state, by the reason the server records. */
const REASONS: Record<string, string> = {
  MESSAGES_PAUSED: "Valo's messages are paused. The reply waits until they start again.",
  SENDER_NOT_CONFIGURED: "Valo is not sending emails, so the reply waits. Nothing has been emailed.",
  SENDER_DID_NOT_TAKE:
    "The email service did not confirm that it took the reply. Valo will try again, as the same email.",
  ATTEMPT_LIMIT_REACHED:
    "Valo tried five times and stopped: the email service never confirmed that it took the reply.",
  REPLAY_WINDOW_PASSED:
    "Valo could not confirm whether an earlier try went through, and stopped, so that the reply is not sent twice.",
  ACCESS_REPLIES_OFF: "Replies by email were switched off before this one was sent.",
  RECORD_NOT_FOUND: "The request or the reply is no longer there.",
};

type Told = Pick<SupportEmail, "status" | "reason" | "delivery">;

/** An emailed reply's label: the email service's report about it, or else its state. */
export function supportEmailLabel(email: Told) {
  return deliveryWords(email)?.label ?? SUPPORT_EMAIL_STATUS[email.status]?.label ?? email.status;
}

/** What has happened to an emailed reply: the email service's report, or else why it is in its state. */
export function supportEmailMeaning(email: Told) {
  return (
    deliveryWords(email)?.means ||
    (email.reason && REASONS[email.reason]) ||
    SUPPORT_EMAIL_STATUS[email.status]?.means ||
    ""
  );
}
