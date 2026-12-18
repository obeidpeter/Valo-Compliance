import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  runInWorkspaceScope,
  valoMemberships,
  valoMessages,
  valoOrders,
  valoPrivacyTombstones,
  valoPurchaseOutbox,
  valoRefundRequests,
  type DbTransaction as Tx,
  type ValoMessage,
} from "@workspace/db";
import { trustedSiteOrigin } from "../../platform/site-origin";
import { environment } from "../../platform/settings";
import { allows } from "../../platform/profile-capabilities";
import { businessDetails, sellerLine } from "../../platform/business-details";
import { configuredMessageSender, type MessageSender } from "./message-sender";
import { noticesMessage, receiptMessage, refundMessage, type ComposedMessage } from "./message-text";
import { offerLeased, type Stop } from "./leased-offer";
import { messagesPaused, messagesReady } from "./valo-messages";
import { dayNotices } from "./valo-notice-digests";

/**
 * Whether the purchases this process's messages are about were made in the payment provider's test mode. Every
 * order where test payments are taken is a test order: only a launched production takes live payments, and only
 * once the owner approves them (docs/architecture/live-payments.md), and it never takes test ones. So a purchase
 * message outside production says that no real money moved, and one in production says nothing of a test.
 */
const paymentsInTestMode = () => allows("test-payments");
const orderVatForMessage = (order: { amountKobo: number; vatBasisPoints: number }) => {
  if (!order.vatBasisPoints || order.vatBasisPoints <= 0) return null;
  const amount = BigInt(order.amountKobo);
  const rate = BigInt(order.vatBasisPoints);
  const divisor = 10_000n + rate;
  const vat = (2n * amount * rate + divisor) / (2n * divisor);
  return {
    basisPoints: order.vatBasisPoints,
    vatKobo: Number(vat),
    withoutVatKobo: Number(amount - vat),
  };
};

const orderEditionsForMessage = (line: { editions?: readonly { title?: string }[] | undefined }) =>
  (line.editions ?? [])
    .map((edition) => (typeof edition.title === "string" ? edition.title.trim() : ""))
    .filter(Boolean);

/** The receipt message's seller line, from Valo's business details when they are set, without their contact
 * (docs/architecture/live-payments.md, slice 2a). */
const seller = () => {
  const details = businessDetails();
  return details ? sellerLine(details, false) : null;
};

/**
 * Everything that could stop a message now, read in the transaction that claims it, just before it is sent
 * (docs/architecture/messages.md, part 1): the pause, an erased workspace, a recipient who is no longer a
 * member, and a record that no longer owes the message. A message that may go is composed from its record as
 * the record is now: an order, a refund, or a day's notices (part 7).
 */
async function check(tx: Tx, row: ValoMessage, origin: string | null): Promise<Stop | ComposedMessage> {
  if (await messagesPaused(tx)) return { status: "held", reason: "MESSAGES_PAUSED" };
  const [erased] = await tx
    .select({ id: valoPrivacyTombstones.id })
    .from(valoPrivacyTombstones)
    .where(eq(valoPrivacyTombstones.workspaceId, row.workspaceId))
    .limit(1);
  if (erased) return { status: "cancelled", reason: "WORKSPACE_ERASED" };
  const [member] = await tx
    .select({ active: valoMemberships.active })
    .from(valoMemberships)
    .where(
      and(
        eq(valoMemberships.workspaceId, row.workspaceId),
        eq(valoMemberships.identityId, row.recipientIdentityId),
      ),
    );
  if (member?.active !== "yes") return { status: "cancelled", reason: "RECIPIENT_NOT_A_MEMBER" };
  if (row.kind === "notices_digest") {
    // The day's notices as they are now: the message names what is still there to open in the app.
    const notices = await dayNotices(tx, row.workspaceId, row.subjectId);
    if (!notices) return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
    if (!notices.rules.length && !notices.templates.length && !notices.corrections)
      return { status: "cancelled", reason: "NOTICES_NOT_FOUND" };
    return noticesMessage(notices, origin);
  }
  if (row.kind === "purchase_receipt") {
    const [order] = await tx
      .select()
      .from(valoOrders)
      .where(and(eq(valoOrders.workspaceId, row.workspaceId), eq(valoOrders.id, row.subjectId)));
    if (!order) return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
    if (order.status !== "verified_success") return { status: "cancelled", reason: "ORDER_NOT_VERIFIED" };
    const [owed] = await tx
      .select({ status: valoPurchaseOutbox.status })
      .from(valoPurchaseOutbox)
      .where(
        and(
          eq(valoPurchaseOutbox.workspaceId, row.workspaceId),
          eq(valoPurchaseOutbox.orderId, order.id),
          eq(valoPurchaseOutbox.kind, "purchase_receipt"),
        ),
      );
    if (!owed || owed.status.startsWith("held_"))
      return { status: "cancelled", reason: "PURCHASE_MESSAGE_HELD" };
    return receiptMessage(
      {
        orderId: order.id,
        reference: order.reference,
        title: order.line.title,
        amountKobo: order.amountKobo,
        vat: orderVatForMessage(order),
        licenceVersion: order.line.licenceVersion,
        editions: orderEditionsForMessage(order.line),
        recordedAt: order.lastCheckedAt ?? row.createdAt,
        testMode: paymentsInTestMode(),
        seller: seller(),
      },
      origin,
    );
  }
  const [refund] = await tx
    .select()
    .from(valoRefundRequests)
    .where(
      and(eq(valoRefundRequests.workspaceId, row.workspaceId), eq(valoRefundRequests.id, row.subjectId)),
    );
  if (!refund) return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
  if (refund.status !== "processed") return { status: "cancelled", reason: "REFUND_NOT_PROCESSED" };
  const [order] = await tx
    .select({ id: valoOrders.id, reference: valoOrders.reference })
    .from(valoOrders)
    .where(and(eq(valoOrders.workspaceId, row.workspaceId), eq(valoOrders.id, refund.orderId)));
  const [owed] = await tx
    .select({ status: valoPurchaseOutbox.status })
    .from(valoPurchaseOutbox)
    .where(
      and(
        eq(valoPurchaseOutbox.workspaceId, row.workspaceId),
        eq(valoPurchaseOutbox.orderId, refund.orderId),
        eq(valoPurchaseOutbox.kind, `refund_processed:${refund.id}`),
      ),
    );
  if (!order) return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
  if (!owed || owed.status.startsWith("held_"))
    return { status: "cancelled", reason: "PURCHASE_MESSAGE_HELD" };
  return refundMessage(
    {
      orderId: order.id,
      orderReference: order.reference,
      refundReference: refund.reference,
      amountKobo: refund.amountKobo,
      processedAt: refund.completedAt ?? row.createdAt,
      testMode: paymentsInTestMode(),
    },
    origin,
  );
}

/**
 * Offers one due message of `workspaceId` to `sender`. It runs in that workspace's database scope: the
 * message, its recipient's membership and the record it is about are the workspace's own rows, and
 * row-level security keeps every read and change to them.
 *
 * The attempt is committed before the sender is called, so a process that dies cannot lose it, and the lease
 * keeps other attempts away meanwhile. No transaction, lock or pooled connection is held while the sender
 * works. The result is recorded in a transaction of its own.
 */
export function dispatchMessage(
  workspaceId: string,
  id: string,
  sender: MessageSender | null,
  now = new Date(),
  env: NodeJS.ProcessEnv = environment(),
) {
  return runInWorkspaceScope(workspaceId, () => offer(workspaceId, id, sender, now, env));
}

/**
 * The message's own row, found by its workspace and its id, is claimed, offered and recorded by
 * `offerLeased`; the message goes to its recipient's identity.
 */
async function offer(
  workspaceId: string,
  id: string,
  sender: MessageSender | null,
  now: Date,
  env: NodeJS.ProcessEnv,
): Promise<string> {
  const origin = trustedSiteOrigin(env) ?? null;
  const mine = and(eq(valoMessages.workspaceId, workspaceId), eq(valoMessages.id, id));
  return offerLeased(sender, now, {
    lock: (tx) => tx.select().from(valoMessages).where(mine).for("update"),
    write: (tx, change) => tx.update(valoMessages).set(change).where(mine),
    check: (tx, row) => check(tx, row, origin),
    recipient: ({ row }) => ({ identityId: row.recipientIdentityId }),
    notFound: "MESSAGE_NOT_FOUND",
    keyPrefix: "valo-message-v1-",
  });
}

/**
 * The worker's job (part 1): offers each due message to the configured sender, one at a time, each in its
 * own workspace's scope. Due means queued or held and past its next time, or sending with a lease that
 * expired. The table is the queue; this run only wakes it.
 */
export async function dispatchDueMessages(
  sender: MessageSender | null = configuredMessageSender(),
  now = new Date(),
  scope?: { workspaceId: string },
) {
  // A database the messages migration has not reached owes no message yet.
  if (!(await messagesReady(db))) return { checked: 0, offered: 0, senderConfigured: sender !== null };
  const due = await db
    .select({ id: valoMessages.id, workspaceId: valoMessages.workspaceId })
    .from(valoMessages)
    .where(
      and(
        ...(scope ? [eq(valoMessages.workspaceId, scope.workspaceId)] : []),
        or(
          and(
            inArray(valoMessages.status, ["queued", "held"]),
            or(isNull(valoMessages.nextAttemptAt), lte(valoMessages.nextAttemptAt, now)),
          ),
          and(eq(valoMessages.status, "sending"), lte(valoMessages.leaseUntil, now)),
        ),
      ),
    )
    .orderBy(
      sql`${valoMessages.nextAttemptAt} asc nulls first`,
      asc(valoMessages.createdAt),
      asc(valoMessages.id),
    )
    .limit(25);
  let offered = 0,
    failures = 0;
  const counted: MessageSender | null = sender && {
    name: sender.name,
    replayWindowMs: sender.replayWindowMs,
    send: (message) => {
      offered++;
      return sender.send(message);
    },
  };
  for (const row of due)
    try {
      await dispatchMessage(row.workspaceId, row.id, counted, now);
    } catch {
      failures++;
    }
  if (failures) throw Error(`MESSAGE_BATCH_PARTIALLY_FAILED_${failures}`);
  return { checked: due.length, offered, senderConfigured: sender !== null };
}
