import { randomUUID, createHash } from "node:crypto";
import { and, asc, eq, sql, inArray } from "drizzle-orm";
import { db, valoOrders, valoPaymentEvents } from "@workspace/db";
import { z } from "zod";
import { ValoProblem } from "../../platform/valo-problem";
import {
  paymentEventFinding,
  paystack,
  paystackEventFamily,
  UnmatchedPaymentEvent,
  paymentsConfigured,
  ordersMode,
} from "./valo-paystack-contract";
import { handleRefundEvent } from "./valo-refunds";
import { syncDispute } from "./valo-payment-disputes";
import { refundProvider } from "./valo-refund-provider";
import { settleVerifiedOrder } from "./valo-commerce-settlement";
/** Persist only the minimum authenticated event facts, never card/customer payloads. */
export async function recordPaymentEvent(raw: Buffer) {
  const event = z
    .object({
      event: z.string().min(1).max(80),
      data: z
        .object({
          id: z
            .union([z.string().max(150), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)])
            .optional(),
          reference: z.string().max(150).optional(),
          refund_reference: z.string().max(150).nullable().optional(),
          transaction_reference: z.string().max(150).optional(),
        })
        .optional(),
    })
    .parse(JSON.parse(raw.toString("utf8")));
  const family = paystackEventFamily(event.event);
  const charge = family === "charge",
    refund = family === "refund",
    dispute = family === "dispute";
  const supported = family !== undefined;
  if (charge && (!event.data?.id || !event.data.reference))
    throw new ValoProblem(422, "A charge event requires its transaction ID and reference.");
  const reference = refund
    ? (event.data?.refund_reference ?? undefined)
    : dispute
      ? String(event.data?.id ?? "")
      : event.data?.reference;
  const bodyHash = createHash("sha256").update(raw).digest("hex");
  // Each event is keyed by the mode of the process's orders, as the day's list keys the payments it finds.
  const id = randomUUID(),
    eventKey = `${ordersMode()}:${event.event}:${event.data?.id ?? (refund ? reference : undefined) ?? bodyHash}`;
  const [inserted] = await db
    .insert(valoPaymentEvents)
    .values({
      id,
      eventKey,
      bodyHash,
      eventType: event.event,
      reference,
      status: supported ? "pending" : "ignored",
    })
    .onConflictDoNothing()
    .returning();
  return { received: true, duplicate: !inserted };
}
export async function processPaymentEvents(options?: { retryDelayMs?: (attempts: number) => number }) {
  if (!paymentsConfigured()) return;
  const refundsReady = refundProvider.configured();
  const retryDelayMs =
    options?.retryDelayMs ?? ((attempts: number) => Math.min(3_600_000, 30_000 * 2 ** Math.min(attempts, 7)));
  // Atomically lease up to 20 due pending events using FOR UPDATE SKIP LOCKED so concurrent
  // workers do not duplicate provider verification calls or starve fresh events behind failing ones.
  const events = await db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(valoPaymentEvents)
      .where(
        and(
          eq(valoPaymentEvents.status, "pending"),
          sql`(${valoPaymentEvents.nextAttemptAt} IS NULL OR ${valoPaymentEvents.nextAttemptAt} <= now())`,
          sql`(${valoPaymentEvents.leaseUntil} IS NULL OR ${valoPaymentEvents.leaseUntil} <= now())`,
          refundsReady ? undefined : sql`${valoPaymentEvents.eventType} NOT LIKE 'refund.%'`,
        ),
      )
      .orderBy(asc(valoPaymentEvents.createdAt), asc(valoPaymentEvents.id))
      .limit(20)
      .for("update", { skipLocked: true });
    if (!due.length) return [];
    const leaseUntil = new Date(Date.now() + 60_000);
    await tx
      .update(valoPaymentEvents)
      .set({ leaseUntil })
      .where(
        inArray(
          valoPaymentEvents.id,
          due.map((e) => e.id),
        ),
      );
    return due;
  });
  for (const event of events) {
    try {
      if (!event.reference) throw new UnmatchedPaymentEvent("Missing reference");
      if (event.eventType.startsWith("refund.")) {
        if (!(await handleRefundEvent(event.reference))) {
          await db
            .update(valoPaymentEvents)
            .set({ leaseUntil: null })
            .where(and(eq(valoPaymentEvents.id, event.id), eq(valoPaymentEvents.status, "pending")));
          continue;
        }
        await db
          .update(valoPaymentEvents)
          .set({ status: "processed", failure: null, leaseUntil: null, nextAttemptAt: null })
          .where(and(eq(valoPaymentEvents.id, event.id), eq(valoPaymentEvents.status, "pending")));
        continue;
      }
      if (event.eventType.startsWith("charge.dispute.")) {
        if (!(await syncDispute(event.reference))) {
          await db
            .update(valoPaymentEvents)
            .set({ leaseUntil: null })
            .where(and(eq(valoPaymentEvents.id, event.id), eq(valoPaymentEvents.status, "pending")));
          continue;
        }
        await db
          .update(valoPaymentEvents)
          .set({ status: "processed", failure: null, leaseUntil: null, nextAttemptAt: null })
          .where(and(eq(valoPaymentEvents.id, event.id), eq(valoPaymentEvents.status, "pending")));
        continue;
      }
      const [order] = await db.select().from(valoOrders).where(eq(valoOrders.reference, event.reference));
      if (!order) throw new UnmatchedPaymentEvent("Unmatched reference");
      await settleVerifiedOrder(order.id, await paystack.verify(order.reference));
      await db
        .update(valoPaymentEvents)
        .set({ status: "processed", failure: null, leaseUntil: null, nextAttemptAt: null })
        .where(and(eq(valoPaymentEvents.id, event.id), eq(valoPaymentEvents.status, "pending")));
    } catch (error) {
      // Atomic attempts bound retries even across multiple worker processes. A refusal ends the event at
      // once; anything else is tried again with exponential backoff, five times in all.
      const nextDelayMs = Math.max(0, Math.floor(retryDelayMs(event.attempts)));
      const nextAttemptAt = nextDelayMs > 0 ? new Date(Date.now() + nextDelayMs) : null;
      const terminal = error instanceof ValoProblem && error.status === 409;
      const nextAttemptIso = nextAttemptAt ? nextAttemptAt.toISOString() : null;
      await db.execute(sql`update valo_payment_events set attempts=LEAST(attempts+1,5),
        status=case when attempts>=4 or ${terminal} then 'needs_review' else 'pending' end,
        failure=${paymentEventFinding(error)},
        lease_until=null,
        next_attempt_at=case when attempts>=4 or ${terminal} then null else ${nextAttemptIso}::timestamptz end
        where id=${event.id} and status='pending'`);
    }
  }
}
