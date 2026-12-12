import { randomUUID, createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { db, valoOrders, valoEntitlements, valoPaymentDisputes, valoEvents } from "@workspace/db";
import { OTHER_MODE, ordersMode, paystackRequest, paymentsConfigured } from "./valo-paystack-contract";
import { ValoProblem } from "../../platform/valo-problem";
import { verifiedDispute } from "./valo-dispute-schema";
import { singleRow } from "../../platform/rows";
export { verifiedDispute } from "./valo-dispute-schema";
export function disputeSnapshotHash(data: ReturnType<typeof verifiedDispute.parse>) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        id: data.id,
        transaction: data.transaction,
        status: data.status,
        resolution: data.resolution,
        refund_amount: data.refund_amount,
        category: data.category ?? null,
        updatedAt: data.updatedAt ?? null,
        evidence: data.evidence ?? null,
      }),
    )
    .digest("hex");
}
/** Only call with a server-fetched canonical dispute, never with webhook data.
 * No bank evidence, card data, customer payload or attachment is retained. */
export async function storeVerifiedDispute(providerId: string, raw: unknown) {
  const data = verifiedDispute.parse(raw);
  if (data.id !== providerId) throw new ValoProblem(409, "Dispute identity mismatch.");
  // A dispute of another payment mode than this process's orders is never stored (PAY-002).
  if (data.domain !== ordersMode() || data.transaction.domain !== ordersMode())
    throw new ValoProblem(409, OTHER_MODE);
  return db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(valoOrders)
      .where(
        and(
          eq(valoOrders.providerTransactionId, data.transaction.id),
          eq(valoOrders.reference, data.transaction.reference),
        ),
      )
      .for("update");
    if (
      !order ||
      order.amountKobo !== data.transaction.amount ||
      (data.refund_amount !== null && data.refund_amount > order.amountKobo)
    )
      throw new ValoProblem(409, "Dispute does not match a known order and amount.");
    const [old] = await tx
      .select()
      .from(valoPaymentDisputes)
      .where(eq(valoPaymentDisputes.providerId, providerId));
    if (old && old.orderId !== order.id)
      throw new ValoProblem(409, "Dispute is already bound to another order.");
    const snapshotHash = disputeSnapshotHash(data),
      providerUpdatedAt = data.updatedAt ? new Date(data.updatedAt) : null;
    if (old?.providerUpdatedAt && (!providerUpdatedAt || providerUpdatedAt < old.providerUpdatedAt)) {
      await tx
        .update(valoPaymentDisputes)
        .set({ checkedAt: new Date() })
        .where(eq(valoPaymentDisputes.id, old.id));
      return old;
    }
    if (
      old?.providerUpdatedAt &&
      providerUpdatedAt?.getTime() === old.providerUpdatedAt.getTime() &&
      old.snapshotHash &&
      old.snapshotHash !== snapshotHash
    )
      throw new ValoProblem(409, "Contradictory canonical dispute versions require reconciliation.");
    // A late/reordered response cannot reopen a terminal provider observation.
    if (
      old &&
      ["resolved", "archived"].includes(old.status) &&
      !["resolved", "archived"].includes(data.status)
    ) {
      await tx
        .update(valoPaymentDisputes)
        .set({ checkedAt: new Date() })
        .where(eq(valoPaymentDisputes.id, old.id));
      return old;
    }
    const values = {
      status: data.status,
      resolution: data.resolution,
      amountKobo: data.refund_amount,
      checkedAt: new Date(),
      providerUpdatedAt,
      snapshotHash,
      category: data.category ?? null,
    };
    const row = singleRow(
      await tx
        .insert(valoPaymentDisputes)
        .values({
          id: randomUUID(),
          workspaceId: order.workspaceId,
          orderId: order.id,
          providerId,
          ...values,
        })
        .onConflictDoUpdate({ target: valoPaymentDisputes.providerId, set: values })
        .returning(),
    );
    // Terminal/archived is not a documented final bank outcome. Do not newly
    // suspend from that status alone, or restore access held for another reason.
    if (!["resolved", "archived"].includes(data.status))
      await tx
        .update(valoEntitlements)
        .set({ status: "suspended" })
        .where(and(eq(valoEntitlements.orderId, order.id), eq(valoEntitlements.status, "active")));
    await tx.insert(valoEvents).values({
      id: randomUUID(),
      workspaceId: order.workspaceId,
      actorId: "service:dispute-verifier",
      action: "payment.dispute_observed",
      entityId: row.id,
    });
    return row;
  });
}
export async function syncDispute(providerId: string) {
  if (!paymentsConfigured()) return false;
  verifiedDispute.shape.id.parse(providerId);
  await storeVerifiedDispute(providerId, await paystackRequest("/dispute/" + encodeURIComponent(providerId)));
  return true;
}
export async function reconcileKnownDisputes() {
  if (!paymentsConfigured()) return;
  const rows = await db
    .select()
    .from(valoPaymentDisputes)
    .where(
      sql`${valoPaymentDisputes.checkedAt} < now()-interval '1 hour' AND ${valoPaymentDisputes.status} NOT IN ('resolved', 'archived')`,
    )
    .orderBy(sql`${valoPaymentDisputes.checkedAt} asc`, sql`${valoPaymentDisputes.id} asc`)
    .limit(10);
  for (const row of rows) {
    try {
      await syncDispute(row.providerId);
    } catch {
      /* Leave the last verified state; advance checkedAt so one failing dispute cannot starve others. */
      await db
        .update(valoPaymentDisputes)
        .set({ checkedAt: new Date() })
        .where(eq(valoPaymentDisputes.id, row.id))
        .catch(() => undefined);
    }
  }
}
