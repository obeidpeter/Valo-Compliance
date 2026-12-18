import { LIVE_REFUND_POLICY, TEST_REFUND_POLICY } from "./valo-refund-provider";

/**
 * What an order's screens, receipt, file and refund note say of its mode (docs/architecture/live-payments.md): a
 * test order says it is one; a live order says nothing of a test. Either receipt says what it is not (PAY-009).
 */
export function orderWords(test: boolean) {
  return {
    receiptPrefix: test ? "VALO-TEST-" : "VALO-",
    receiptNotice: test
      ? "Paystack test-mode Valo purchase receipt. Not a live payment, customer-generated business invoice, government receipt or official tax invoice."
      : "Valo purchase receipt. Not a customer-generated business invoice, government receipt or official tax invoice.",
    receiptTitle: test ? "Valo purchase receipt — development" : "Valo purchase receipt",
    transaction: test ? "Provider test transaction: " : "Provider transaction: ",
    refundPolicy: test ? TEST_REFUND_POLICY : LIVE_REFUND_POLICY,
  };
}

/**
 * Formats an order's receipt reference without duplicating a leading `valo-` / `valo-test-` prefix.
 * Live orders produce `VALO-<id>`, test orders produce `VALO-TEST-<id>`.
 */
export function receiptReference(orderReference: string, test: boolean): string {
  const cleaned = orderReference.replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 100);
  const stripped = test
    ? cleaned.replace(/^valo-test-/i, "").replace(/^valo-/i, "")
    : cleaned.replace(/^valo-/i, "");
  return `${orderWords(test).receiptPrefix}${stripped || cleaned}`;
}

/** What the purchases screen says of payments: test mode's words where test payments are taken; in a launched
 * production, whether live payments are on, and while they are not, that no payment page is offered (slice 3). */
export function purchasesMessage(test: boolean, live: boolean): string {
  if (test)
    return "No live payments. Only server-verified Paystack test transactions can grant test purchases. Saved orders do not prove payment.";
  return live
    ? "Payments are taken by Paystack. Only a payment Paystack confirms to Valo grants a purchase. A saved order does not prove payment."
    : "No payment page is offered until payments open again. Your orders are kept, and a saved order does not prove payment.";
}
