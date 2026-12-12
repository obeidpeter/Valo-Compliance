/** What the purchases screen calls each status of a test order. */
export const ORDER_STATUS_LABELS: Record<string, string> = {
  created: "Order saved — not paid",
  pending: "Awaiting verified payment",
  abandoned: "Payment not completed",
  failed: "Payment failed",
  verified_success: "Test purchase verified",
  needs_review: "Staff reconciliation required",
  reversed: "Payment reversed — access suspended",
};

/** The name of an order's status in its mode (docs/architecture/live-payments.md): a test order's verified payment
 * says it is a test; a live order's, which only a launched production takes, says nothing of one. */
export function orderStatusLabel(status: string, test: boolean): string | undefined {
  if (status === "verified_success" && !test) return "Purchase verified";
  return ORDER_STATUS_LABELS[status];
}

/** Whether this site's orders are test ones, for the staff screens, which no answer tells: every order is a test
 * one but on the launched production site, which takes live payments only (docs/architecture/live-payments.md). */
export const siteOrdersInTestMode = (launched: boolean) => !launched;
