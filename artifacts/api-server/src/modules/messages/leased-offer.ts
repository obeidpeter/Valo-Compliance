import { randomUUID } from "node:crypto";
import { db, type DbTransaction as Tx } from "@workspace/db";
import { sha256 } from "@workspace/valo-core";
import { offerToSender, type MessageSender, type OutgoingMessage } from "./message-sender";
import { MESSAGE_ATTEMPT_LIMIT, MESSAGE_HOLD_MS, MESSAGE_LEASE_MS, messageRetryAt } from "./message-policy";

/**
 * How a message waiting in an outbox is offered to a sender (docs/architecture/messages.md, parts 1 and 6).
 * A workspace's message in `valo_messages` (valo-message-dispatcher.ts) and a support email in
 * `valo_support_emails` (valo-support-emails.ts) are each claimed, offered and recorded by `offerLeased`, on
 * their own table's row, with the same attempts, lease, replay window and retries. Each outbox's own check
 * says what stops its messages, the pause among them.
 */

/** What stops a message now: for good (`cancelled`), or for now (`held`) until `retryAt`, if given. */
export type Stop = { status: "held" | "cancelled"; reason: string; retryAt?: Date };

const unleased = { leaseToken: null, leaseUntil: null } as const;

/** The columns of an outbox's row that `offerLeased` reads. */
type OutboxRow = {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  leaseToken: string | null;
  leaseUntil: Date | null;
  nextAttemptAt: Date | null;
  firstAttemptAt: Date | null;
};

/**
 * What `offerLeased` writes to an outbox's row: its state and the reason for it, its attempt and lease, and
 * the sender's reference once one took it.
 */
type OutboxChange = {
  status: string;
  reason: string | null;
  attempts?: number;
  sender?: string;
  providerMessageId?: string;
  firstAttemptAt?: Date;
  lastAttemptAt?: Date;
  leaseToken: string | null;
  leaseUntil: Date | null;
  nextAttemptAt: Date | null;
  acceptedAt?: Date;
  updatedAt: Date;
};

/**
 * Offers one due message of an outbox to `sender`: claims it, offers it, and records the result. The
 * outbox's `lock` locks the message's row and its `write` changes it, each by the outbox's own filter and in
 * the transaction it is given. Its `check` reads everything that could stop the message now, in the
 * transaction that claims it, once the message's state and lease say it is due and before the sender is
 * looked at; a message that may go comes back composed.
 *
 * The attempt is committed before the sender is called, so a process that dies cannot lose it, and the lease
 * keeps other attempts away meanwhile. No transaction, lock or pooled connection is held while the sender
 * works. The result is recorded in a transaction of its own.
 */
export async function offerLeased<
  R extends OutboxRow,
  C extends Pick<OutgoingMessage, "subject" | "text" | "html" | "replyTo">,
>(
  sender: MessageSender | null,
  now: Date,
  outbox: {
    lock: (tx: Tx) => Promise<R[]>;
    write: (tx: Tx, change: OutboxChange) => Promise<unknown>;
    check: (tx: Tx, row: R) => Promise<Stop | C>;
    /** Who the sender is told the message is for. */
    recipient: (claim: { row: R; composed: C }) => OutgoingMessage["recipient"];
    /** What is thrown when the message's row is not there. */
    notFound: string;
    /** The outbox's own start of its messages' idempotency keys. */
    keyPrefix: string;
  },
): Promise<string> {
  /** The provider idempotency key of a message: the same on every attempt, and naming nothing about it. */
  const providerKey = (id: string) => `${outbox.keyPrefix}${sha256(id)}`;
  const claim = await db.transaction(async (tx) => {
    const [row] = await outbox.lock(tx);
    if (!row) throw Error(outbox.notFound);
    if (["accepted", "failed", "cancelled"].includes(row.status)) return row.status;
    if (
      row.status === "sending" ? (row.leaseUntil ?? now) > now : row.nextAttemptAt && row.nextAttemptAt > now
    )
      return row.status;
    const stop = async (to: Stop) => {
      await outbox.write(tx, {
        status: to.status,
        reason: to.reason,
        ...unleased,
        nextAttemptAt: to.status === "held" ? (to.retryAt ?? new Date(+now + MESSAGE_HOLD_MS.paused)) : null,
        updatedAt: now,
      });
      return to.status;
    };
    const composed = await outbox.check(tx, row);
    if ("status" in composed) return stop(composed);
    if (!sender)
      return stop({
        status: "held",
        reason: "SENDER_NOT_CONFIGURED",
        retryAt: new Date(+now + MESSAGE_HOLD_MS.noSender),
      });
    const fail = async (reason: string) => {
      await outbox.write(tx, { status: "failed", reason, ...unleased, nextAttemptAt: null, updatedAt: now });
      return "failed";
    };
    // The last attempt's process stopped before it recorded a result.
    if (row.attempts >= MESSAGE_ATTEMPT_LIMIT) return fail("ATTEMPT_LIMIT_REACHED");
    // A sender deduplicates retries only for so long. Past that, an earlier attempt it may have taken is
    // never made again, since the message could arrive twice; it fails, for staff to see.
    if (
      sender.replayWindowMs &&
      row.attempts > 0 &&
      (!row.firstAttemptAt || +now - +row.firstAttemptAt >= sender.replayWindowMs)
    )
      return fail("REPLAY_WINDOW_PASSED");
    const token = randomUUID(),
      attempt = row.attempts + 1;
    await outbox.write(tx, {
      status: "sending",
      reason: null,
      attempts: attempt,
      firstAttemptAt: row.firstAttemptAt ?? now,
      lastAttemptAt: now,
      leaseToken: token,
      leaseUntil: new Date(+now + MESSAGE_LEASE_MS),
      nextAttemptAt: null,
      updatedAt: now,
    });
    return { token, attempt, row, composed };
  });
  if (typeof claim === "string") return claim;
  // Unreachable: without a sender the claim above holds the message instead.
  if (!sender) throw Error("MESSAGE_SENDER_MISSING");
  // A refusal, a timeout or no answer: the sender may still have taken the message, so a retry offers it
  // with the same idempotency key, and it is never called taken without the sender's reference.
  const providerMessageId = await offerToSender(sender, {
    messageId: claim.row.id,
    idempotencyKey: providerKey(claim.row.id),
    kind: claim.row.kind,
    recipient: outbox.recipient(claim),
    subject: claim.composed.subject,
    text: claim.composed.text,
    ...(claim.composed.html ? { html: claim.composed.html } : {}),
    ...(claim.composed.replyTo ? { replyTo: claim.composed.replyTo } : {}),
  });
  return db.transaction(async (tx) => {
    const [row] = await outbox.lock(tx);
    if (!row) throw Error(outbox.notFound);
    if (row.status === "accepted") return "accepted";
    if (providerMessageId) {
      // A message the sender took is recorded as taken even if it was held or cancelled during the call:
      // it has gone. A later attempt that took over an expired lease records its own result.
      if (row.leaseToken !== null && row.leaseToken !== claim.token) return row.status;
      await outbox.write(tx, {
        status: "accepted",
        reason: null,
        sender: sender.name,
        providerMessageId,
        acceptedAt: now,
        ...unleased,
        nextAttemptAt: null,
        updatedAt: now,
      });
      return "accepted";
    }
    // An attempt not taken is recorded only if nothing changed the message since the claim. A retry checks
    // everything again before it calls the sender.
    if (row.leaseToken !== claim.token || row.status !== "sending") return row.status;
    const retryAt = messageRetryAt(claim.attempt, now);
    await outbox.write(
      tx,
      retryAt
        ? {
            status: "queued",
            reason: "SENDER_DID_NOT_TAKE",
            ...unleased,
            nextAttemptAt: retryAt,
            updatedAt: now,
          }
        : {
            status: "failed",
            reason: "ATTEMPT_LIMIT_REACHED",
            ...unleased,
            nextAttemptAt: null,
            updatedAt: now,
          },
    );
    return retryAt ? "queued" : "failed";
  });
}
