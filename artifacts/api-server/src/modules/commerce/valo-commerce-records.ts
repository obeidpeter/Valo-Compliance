import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, valoOrders, valoRefundRequests, valoEvents, valoPaymentDisputes } from "@workspace/db";
import { authorizeWorkspaceWrite, type WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import { consumeQuotas, quotaLimit, quotaSubjectHash } from "../../lib/valo-quota";
import { refundView } from "./valo-refunds";
import { refundBalance, testOrders } from "./valo-refund-provider";
import { orderWords } from "./payment-words";
import { orderVat } from "./sale-vat";
import { refundPolicyWordsInEffect } from "./refund-policy";
import { setting } from "../../platform/settings";
import { orderLineEditions } from "./checkout-editions";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const originalReceiptActions = ["payment.verified_success", "payment.synthetic_receipt_recovered"];
function audit(tx: Tx, workspaceId: string, actorId: string, action: string, id: string) {
  return tx.insert(valoEvents).values({ id: randomUUID(), workspaceId, actorId, action, entityId: id });
}
async function limit(tx: Tx, actor: WorkspaceActor) {
  const hash = quotaSubjectHash(setting("SESSION_SECRET"), "user", actor.identityId);
  // SEC-005: ten a minute and an account limit of a hundred a day, each in a counter of its own. One
  // counter for both would carry the day's count, which the alerts read against the minute's
  // ceiling, and in each day's first minute both windows would share one row.
  const { decision: q } = await consumeQuotas(
    [
      {
        bucket: "checkout-create",
        subjectHash: hash,
        limit: quotaLimit("checkout-create"),
        window: "minute",
      },
      {
        bucket: "checkout-create-day",
        subjectHash: hash,
        limit: quotaLimit("checkout-create-day"),
        window: "day",
      },
    ],
    tx,
  );
  if (!q.allowed)
    throw new ValoProblem(
      429,
      `Purchase request limit reached. Retry in ${q.retryAfter} seconds; saved orders are unchanged.`,
      undefined,
      q.retryAfter,
    );
}
function display(
  order: typeof valoOrders.$inferSelect,
  refunds: (typeof valoRefundRequests.$inferSelect)[] = [],
  disputeStatus: string | null = null,
  originalReceipt = false,
  liveRefundPolicyWords?: string | null,
) {
  return {
    id: order.id,
    reference: order.reference,
    offerId: order.priceId ?? order.bundleId ?? undefined,
    title: order.line.title,
    amountKobo: order.amountKobo,
    currency: order.currency,
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    lastCheckedAt: order.lastCheckedAt?.toISOString() ?? null,
    licenceVersion: order.line.licenceVersion,
    licenceText: order.line.licenceText,
    taxTreatment: order.line.taxTreatment,
    // The VAT its amount includes, worked out once from the rate the order recorded, and the amount without it;
    // none when it includes none (docs/architecture/live-payments.md, slice 2b).
    vat: orderVat(order),
    // A template's order names its edition; a bundle's order names none of its own, and lists each it grants.
    contentVersionId: order.line.contentVersionId ?? null,
    editions: orderLineEditions(order.line),
    // The access rule the order recorded when it was made; one made before the rule had a record carries.
    carriesToLaterEditions: order.carriesToLaterEditions ?? true,
    refundStatus: refunds[0]?.status ?? null,
    refunds: refunds.map(refundView),
    ...refundBalance(order.amountKobo, refunds),
    refundPolicy: liveRefundPolicyWords ?? orderWords(testOrders()).refundPolicy,
    disputeStatus,
    receiptReference:
      order.providerTransactionId && (order.status === "verified_success" || originalReceipt)
        ? `${orderWords(testOrders()).receiptPrefix}${order.reference}`
        : null,
  };
}
async function originalReceiptExists(tx: Tx, orderId: string, workspaceId: string) {
  const [row] = await tx
    .select({ id: valoEvents.id })
    .from(valoEvents)
    .where(
      and(
        eq(valoEvents.workspaceId, workspaceId),
        eq(valoEvents.entityId, orderId),
        inArray(valoEvents.action, originalReceiptActions),
      ),
    )
    .limit(1);
  return !!row;
}
async function presentOrder(tx: Tx, order: typeof valoOrders.$inferSelect) {
  const [dispute] = await tx
    .select()
    .from(valoPaymentDisputes)
    .where(eq(valoPaymentDisputes.orderId, order.id))
    .orderBy(desc(valoPaymentDisputes.checkedAt));
  const liveRefundPolicy = testOrders() ? null : await refundPolicyWordsInEffect(tx);
  return display(
    order,
    await tx
      .select()
      .from(valoRefundRequests)
      .where(eq(valoRefundRequests.orderId, order.id))
      .orderBy(desc(valoRefundRequests.createdAt)),
    dispute?.status ?? null,
    await originalReceiptExists(tx, order.id, order.workspaceId),
    liveRefundPolicy?.words,
  );
}
async function ownedOrder(tx: Tx, actor: WorkspaceActor, id: string) {
  const [order] = await tx
    .select()
    .from(valoOrders)
    .where(and(eq(valoOrders.id, id), eq(valoOrders.workspaceId, actor.workspaceId)))
    .for("update");
  if (!order) throw new ValoProblem(404, "Order not found.");
  await authorizeWorkspaceWrite(tx, actor);
  return order;
}
export {
  audit,
  display,
  limit,
  originalReceiptActions,
  originalReceiptExists,
  ownedOrder,
  presentOrder,
  type Tx,
};
