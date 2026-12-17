import { randomUUID } from "node:crypto";
import { syntheticReceiptBlockers } from "./valo-receipt-provenance";
import { and, eq, sql } from "drizzle-orm";
import {
  db,
  valoOrders,
  valoEntitlements,
  valoPurchaseOutbox,
  valoRefundRequests,
  valoPaymentDisputes,
  valoWorkspaces,
} from "@workspace/db";
import { authorizeWorkspaceRead, authorizeWorkspaceWrite, type WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import {
  assertOrderMatch,
  paystack,
  verifiedTransaction,
  ordersMode,
  OTHER_MODE,
  type VerifiedTransaction,
} from "./valo-paystack-contract";
import { assertCapability } from "../../platform/profile-capabilities";
import { requestOrderRefund } from "./valo-refunds";
import { testOrders } from "./valo-refund-provider";
import { orderWords } from "./payment-words";
import { setting } from "../../platform/settings";
import { singleRow } from "../../platform/rows";
import { queueMessage } from "../messages";
import { orderEditions } from "./checkout-editions";
import {
  audit,
  limit,
  originalReceiptExists,
  ownedOrder,
  presentOrder,
  type Tx,
} from "./valo-commerce-records";
/** The order's purchase receipt in the outbox, if it has one. */
async function receiptOutbox(tx: Tx, orderId: string) {
  const [receipt] = await tx
    .select()
    .from(valoPurchaseOutbox)
    .where(and(eq(valoPurchaseOutbox.orderId, orderId), eq(valoPurchaseOutbox.kind, "purchase_receipt")));
  return receipt;
}
/** PAY-005: the order's grant of each of these editions, once. A settlement and a repair grant alike. */
function grantEditions(tx: Tx, order: typeof valoOrders.$inferSelect, editions: string[]) {
  return tx
    .insert(valoEntitlements)
    .values(
      editions.map((edition) => ({
        id: randomUUID(),
        workspaceId: order.workspaceId,
        orderId: order.id,
        contentVersionId: edition,
      })),
    )
    .onConflictDoNothing();
}
/** Owes the order's receipt message to whoever placed it, in the caller's transaction. */
function oweReceiptMessage(tx: Tx, order: typeof valoOrders.$inferSelect) {
  return queueMessage(tx, {
    workspaceId: order.workspaceId,
    kind: "purchase_receipt",
    recipientIdentityId: order.requestedBy,
    subjectId: order.id,
  });
}
/** Called ONLY with schema-validated data obtained by the server's verify API adapter.
 * Callback/status and durable webhook workers converge on this locked transaction. */
export async function settleVerifiedOrder(id: string, data: VerifiedTransaction, actor?: WorkspaceActor) {
  data = verifiedTransaction.parse(data);
  // A test transaction never settles a live order, nor a live one a test order (PAY-002).
  if (data.domain !== ordersMode()) throw new ValoProblem(409, OTHER_MODE);
  return db.transaction(async (tx) => {
    // Take the same lock as order creation and checkout before locking the order. The stored
    // workspace also covers verified events that arrive without a signed-in customer.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(workspace_id::text)) from public.valo_orders
      where id = ${id}::uuid ${actor ? sql`and workspace_id = ${actor.workspaceId}::uuid` : sql``}`);
    const [order] = await tx
      .select()
      .from(valoOrders)
      .where(and(eq(valoOrders.id, id), ...(actor ? [eq(valoOrders.workspaceId, actor.workspaceId)] : [])))
      .for("update");
    if (!order) throw new ValoProblem(404, "Order not found.");
    if (actor) await authorizeWorkspaceWrite(tx, actor);
    assertOrderMatch(order, data);
    if (order.status === "reversed" && data.status !== "reversed")
      throw new ValoProblem(
        409,
        "A reversed payment requires audited staff reconciliation; it cannot be reactivated by a replay.",
      );
    if (order.providerTransactionId && order.providerTransactionId !== data.id)
      throw new ValoProblem(
        409,
        "A different provider transaction is already attached. Staff reconciliation is required.",
      );
    if (order.status === "verified_success" && data.status === "success") {
      await repairVerifiedFulfilment(tx, order, actor?.identityId ?? "service:paystack-verifier");
      return presentOrder(tx, order);
    }
    const status =
      data.status === "success"
        ? "verified_success"
        : data.status === "reversed"
          ? "reversed"
          : ["failed", "abandoned"].includes(data.status)
            ? data.status
            : "pending";
    // Never silently downgrade a completed purchase on a transient/pending response.
    if (order.status === "verified_success" && status !== "reversed") return presentOrder(tx, order);
    const updated = singleRow(
      await tx
        .update(valoOrders)
        .set({ status, lastCheckedAt: new Date(), providerTransactionId: data.id })
        .where(eq(valoOrders.id, id))
        .returning(),
    );
    if (status === "verified_success") {
      // PAY-005: one grant for each edition the order grants, a bundle's for each of its templates, once.
      await grantEditions(tx, order, orderEditions(order.line));
      await tx
        .insert(valoPurchaseOutbox)
        .values({ id: randomUUID(), workspaceId: order.workspaceId, orderId: id })
        .onConflictDoNothing();
      // The receipt message, to whoever placed the order (docs/architecture/messages.md, part 5).
      await oweReceiptMessage(tx, order);
    }
    if (status === "reversed")
      await tx.update(valoEntitlements).set({ status: "suspended" }).where(eq(valoEntitlements.orderId, id));
    await audit(
      tx,
      order.workspaceId,
      actor?.identityId ?? "service:paystack-verifier",
      `payment.${status}`,
      id,
    );
    return presentOrder(tx, updated);
  });
}
export async function refreshOrder(actor: WorkspaceActor, id: string) {
  const order = await db.transaction(async (tx) => {
    const row = await ownedOrder(tx, actor, id);
    await limit(tx, actor);
    return row;
  });
  const data = await paystack.verify(order.reference);
  // Revalidates membership AFTER the network wait and resource lock.
  return settleVerifiedOrder(id, data, actor);
}
/** The workspace's order whose receipt the caller may read: one with a recorded verified original purchase. */
async function receiptOrder(tx: Tx, actor: WorkspaceActor, id: string) {
  const [order] = await tx
    .select()
    .from(valoOrders)
    .where(and(eq(valoOrders.id, id), eq(valoOrders.workspaceId, actor.workspaceId)));
  if (!order) throw new ValoProblem(404, "Order not found.");
  await authorizeWorkspaceRead(tx, actor);
  if (
    !order.providerTransactionId ||
    (order.status !== "verified_success" && !(await originalReceiptExists(tx, id, order.workspaceId)))
  )
    throw new ValoProblem(409, "There is no recorded verified original purchase receipt for this order.");
  return order;
}
/** The order a receipt file is made from, after the checks its receipt has. */
export async function purchaseReceiptOrder(actor: WorkspaceActor, id: string) {
  return db.transaction((tx) => receiptOrder(tx, actor, id));
}
export async function purchaseReceipt(actor: WorkspaceActor, id: string) {
  return db.transaction(async (tx) => {
    const order = await receiptOrder(tx, actor, id);
    const delivery = await receiptOutbox(tx, id);
    return {
      ...(await presentOrder(tx, order)),
      notice: orderWords(testOrders()).receiptNotice,
      deliveryStatus: delivery?.status ?? "not_queued",
    };
  });
}
/** Called only after canonical transaction verification under the order lock.
 * Never unsuspend an existing grant or bypass refund/dispute decisions. */
async function repairVerifiedFulfilment(
  tx: Tx,
  order: typeof valoOrders.$inferSelect,
  actorId: string,
  receiptStatus: "pending" | "held_synthetic_recovery" = "pending",
) {
  const grants = await tx
    .select({ edition: valoEntitlements.contentVersionId })
    .from(valoEntitlements)
    .where(eq(valoEntitlements.orderId, order.id));
  const missing = orderEditions(order.line).filter(
    (edition) => !grants.some((grant) => grant.edition === edition),
  );
  const receipt = await receiptOutbox(tx, order.id);
  let repaired = false;
  if (missing.length) {
    const [refund] = await tx
      .select({ id: valoRefundRequests.id })
      .from(valoRefundRequests)
      .where(eq(valoRefundRequests.orderId, order.id))
      .limit(1);
    const [dispute] = await tx
      .select({ id: valoPaymentDisputes.id })
      .from(valoPaymentDisputes)
      .where(eq(valoPaymentDisputes.orderId, order.id))
      .limit(1);
    if (!refund && !dispute) {
      await grantEditions(tx, order, missing);
      repaired = true;
    }
  }
  if (!receipt) {
    await tx
      .insert(valoPurchaseOutbox)
      .values({
        id: randomUUID(),
        workspaceId: order.workspaceId,
        orderId: order.id,
        kind: "purchase_receipt",
        status: receiptStatus,
      })
      .onConflictDoNothing();
    // A recovered synthetic receipt stays held, so it owes no message.
    if (receiptStatus === "pending") await oweReceiptMessage(tx, order);
    repaired = true;
  }
  if (repaired) await audit(tx, order.workspaceId, actorId, "payment.fulfilment_repaired", order.id);
}
/** Explicit maintenance of retained synthetic refund fixtures, not provider
 * verification. Uses the same locked, unique, audited fulfilment repair but
 * refuses to manufacture a missing grant or an actual settlement. No HTTP route.
 * Recovered messages stay held even if delivery is configured later. */
export async function recoverSyntheticPurchaseReceipt(id: string) {
  assertCapability("development-tooling");
  if (setting("VALO_SYNTHETIC_RECEIPT_RECOVERY") !== "owned-recorded-fixtures-only")
    throw new ValoProblem(403, "Explicit synthetic receipt maintenance is required.");
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(valoOrders).where(eq(valoOrders.id, id)).for("update");
    if (!order) throw new ValoProblem(404, "Order not found.");
    const [workspace] = await tx
      .select()
      .from(valoWorkspaces)
      .where(eq(valoWorkspaces.id, order.workspaceId));
    // Retained synthetic fixtures are template orders: a bundle's order names no single edition, and none of
    // its grants is a matching one.
    const edition = order.line.contentVersionId;
    const [grant] = edition
      ? await tx
          .select()
          .from(valoEntitlements)
          .where(
            and(
              eq(valoEntitlements.orderId, id),
              eq(valoEntitlements.workspaceId, order.workspaceId),
              eq(valoEntitlements.contentVersionId, edition),
            ),
          )
      : [];
    const blockers = syntheticReceiptBlockers({
      owner: workspace?.ownerIdentityId ?? null,
      requester: order.requestedBy,
      reference: order.reference,
      title: order.line.title,
      licence: order.line.licenceVersion,
      currency: order.currency,
      amount: order.amountKobo,
      status: order.status,
      providerReference: !!order.providerTransactionId,
      matchingGrant: !!grant,
    });
    if (blockers.length)
      throw Object.assign(
        new ValoProblem(
          409,
          "This row is not an eligible retained synthetic fixture. No receipt, entitlement or payment state was changed.",
        ),
        { code: "SYNTHETIC_RECEIPT_INELIGIBLE", blockers },
      );
    const prior = await receiptOutbox(tx, id);
    if (prior)
      return {
        repaired: false,
        receiptId: prior.id,
        deliveryStatus: prior.status,
        realProviderVerification: false,
      };
    await repairVerifiedFulfilment(
      tx,
      order,
      "service:synthetic-receipt-recovery",
      "held_synthetic_recovery",
    );
    const receipt = await receiptOutbox(tx, id);
    if (!receipt) throw Error("PURCHASE_RECEIPT_MISSING_AFTER_SHARED_REPAIR");
    await audit(
      tx,
      order.workspaceId,
      "service:synthetic-receipt-recovery",
      "payment.synthetic_receipt_recovered",
      id,
    );
    return {
      repaired: true,
      receiptId: receipt.id,
      deliveryStatus: receipt.status,
      realProviderVerification: false,
    };
  });
}
export async function requestRefund(actor: WorkspaceActor, id: string, raw: unknown) {
  return requestOrderRefund(actor, id, raw);
}
