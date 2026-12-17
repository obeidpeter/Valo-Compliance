import assert from "node:assert/strict";
import { test } from "node:test";
import { SupportEmailStatus } from "@workspace/api-client-react";
import { DELIVERY } from "./delivery-words";
import { SUPPORT_EMAIL_STATUS, supportEmailLabel, supportEmailMeaning } from "./support-email-words";

/**
 * Every reason the API's support emails record, as it is spelt there: in valo-support-emails.ts, and in
 * leased-offer.ts for the four that every outbox records (SENDER_NOT_CONFIGURED, SENDER_DID_NOT_TAKE,
 * ATTEMPT_LIMIT_REACHED and REPLAY_WINDOW_PASSED).
 */
const RECORDED = [
  "MESSAGES_PAUSED",
  "SENDER_NOT_CONFIGURED",
  "SENDER_DID_NOT_TAKE",
  "ATTEMPT_LIMIT_REACHED",
  "REPLAY_WINDOW_PASSED",
  "ACCESS_REPLIES_OFF",
  "RECORD_NOT_FOUND",
];

// docs/architecture/messages.md, slice 4b (SRV-002): each reply sent by email shows how it stands on its case,
// and a failed one is visible to staff.
test("every state of a reply sent by email has staff's words, and none calls it delivered without the email service's report", () => {
  for (const status of Object.values(SupportEmailStatus)) {
    const words = SUPPORT_EMAIL_STATUS[status];
    assert.ok(words.label && words.means, status);
    assert.doesNotMatch(`${words.label} ${words.means}`, /\bdelivered\b/i, status);
  }
  assert.equal(supportEmailLabel({ status: "accepted", reason: null, delivery: null }), "Email accepted");
  assert.match(
    supportEmailMeaning({ status: "accepted", reason: null, delivery: null }),
    /does not show it reached/,
  );
  // The stand-in took it: nothing left Valo.
  assert.equal(supportEmailLabel({ status: "recorded", reason: null, delivery: null }), "Not emailed");
  assert.match(
    supportEmailMeaning({ status: "recorded", reason: null, delivery: null }),
    /Nothing was emailed/,
  );
  assert.equal(
    supportEmailLabel({ status: "failed", reason: "ATTEMPT_LIMIT_REACHED", delivery: null }),
    "Email not confirmed",
  );
  assert.match(
    supportEmailMeaning({ status: "failed", reason: "ATTEMPT_LIMIT_REACHED", delivery: null }),
    /tried five times and stopped/,
  );
});

test("what the email service reported comes first, and every reason the server records has words of its own", () => {
  for (const delivery of Object.keys(DELIVERY) as (keyof typeof DELIVERY)[]) {
    const email = { status: "accepted" as const, reason: null, delivery };
    assert.equal(supportEmailLabel(email), DELIVERY[delivery].label);
    assert.equal(supportEmailMeaning(email), DELIVERY[delivery].means);
  }
  for (const reason of RECORDED) {
    const meaning = supportEmailMeaning({ status: "held", reason, delivery: null });
    assert.notEqual(meaning, SUPPORT_EMAIL_STATUS.held.means, reason);
  }
  assert.match(
    supportEmailMeaning({ status: "cancelled", reason: "ACCESS_REPLIES_OFF", delivery: null }),
    /switched off before this one was sent/,
  );
  // A reason this screen does not know says only what the state means.
  assert.equal(
    supportEmailMeaning({ status: "held", reason: "SOMETHING_NEW", delivery: null }),
    SUPPORT_EMAIL_STATUS.held.means,
  );
});
