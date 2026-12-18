import { test } from "node:test";
import assert from "node:assert/strict";
import { orderWords, purchasesMessage, receiptReference } from "./payment-words";
import { LIVE_REFUND_POLICY, LIVE_REFUNDS_WAIT, TEST_REFUND_POLICY } from "./valo-refund-provider";

// docs/architecture/live-payments.md: a test order says it is one; a live order says nothing of a test, and either
// receipt says what it is not (PAY-009).
test("a test order's words say it is a test, a live order's say nothing of one, and each receipt says what it is not", () => {
  const tested = orderWords(true),
    live = orderWords(false);
  assert.equal(tested.receiptPrefix, "VALO-TEST-");
  assert.equal(live.receiptPrefix, "VALO-");
  assert.match(tested.receiptNotice, /^Paystack test-mode Valo purchase receipt\. Not a live payment, /);
  assert.equal(tested.receiptTitle, "Valo purchase receipt — development");
  assert.equal(tested.transaction, "Provider test transaction: ");
  assert.equal(tested.refundPolicy, TEST_REFUND_POLICY);
  assert.equal(live.receiptTitle, "Valo purchase receipt");
  assert.equal(live.transaction, "Provider transaction: ");
  assert.equal(live.refundPolicy, LIVE_REFUND_POLICY);
  for (const words of [tested, live])
    assert.match(
      words.receiptNotice,
      /customer-generated business invoice, government receipt or official tax invoice\.$/,
    );
  for (const text of Object.values(live)) assert.doesNotMatch(text, /\btest\b/i, text);
  // A live order's refund request is answered with the same words, and says nothing was changed.
  assert.equal(LIVE_REFUNDS_WAIT, `${LIVE_REFUND_POLICY} Nothing was changed.`);
});

test("the purchases screen's message says test mode's words only where test payments are taken", () => {
  assert.match(
    purchasesMessage(true, false),
    /^No live payments\. Only server-verified Paystack test transactions/,
  );
  assert.equal(purchasesMessage(true, true), purchasesMessage(true, false));
  assert.match(purchasesMessage(false, true), /^Payments are taken by Paystack\. /);
  assert.match(purchasesMessage(false, false), /^No payment page is offered until payments open again\. /);
  for (const live of [true, false]) {
    assert.doesNotMatch(purchasesMessage(false, live), /\btest\b/i);
    assert.match(purchasesMessage(false, live), /does not prove payment\.$/);
  }
});

test("receiptReference avoids doubling valo- and valo-test- prefixes", () => {
  assert.equal(receiptReference("valo-1234-abcd", false), "VALO-1234-abcd");
  assert.equal(receiptReference("valo-test-1234-abcd", true), "VALO-TEST-1234-abcd");
  assert.equal(receiptReference("ORD-SYNTH-1", false), "VALO-ORD-SYNTH-1");
  assert.equal(receiptReference("ORD-SYNTH-1", true), "VALO-TEST-ORD-SYNTH-1");
});
