import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import {
  db,
  valoAccessSupport,
  valoStaffAssignments,
  valoSupportCases,
  valoSupportEmails,
  valoSupportMessages,
  type ValoSupportEmail,
} from "@workspace/db";
import { sha256 } from "@workspace/valo-core";
import { trustedSiteOrigin } from "../../lib/valo-site-origin";
import { environment } from "../../platform/settings";
import { ENQUIRY_WAIT_HOURS } from "../operations";
import { activeStaffAssignment } from "../staff";
import {
  configuredMessageSender,
  offerToSender,
  STAND_IN_SENDER,
  type MessageSender,
} from "./message-sender";
import { accessReplyMessage, supportDigestMessage, type ComposedMessage } from "./message-text";
import {
  accessRepliesAllowed,
  lagosDay,
  MESSAGE_ATTEMPT_LIMIT,
  MESSAGE_HOLD_MS,
  MESSAGE_LEASE_MS,
  messageRetryAt,
  supportDigestDay,
} from "./message-policy";
import { messagesPaused } from "./valo-messages";
import { isDelivery, type Delivery } from "./email-events";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The emails support sends that belong to no workspace (docs/architecture/messages.md, part 6): a reply by
 * email to someone who could not sign in, and the daily message to each member of support staff counting
 * the enquiries waiting. They wait in `valo_support_emails`, not with a workspace's messages: such a request
 * has no workspace and no verified identity, and support staff belong to no workspace. The dispatcher here
 * offers each to the same sender as the workspaces' messages, the same number of times, and records its
 * result the same way.
 */

/**
 * Whether the support emails migration has reached this database. The Replit development database is given each
 * migration by hand, so this code can run before the table exists. Until it does, no reply is emailed, and a
 * reply is still saved on its case.
 */
export async function supportEmailsReady(tx: Pick<Tx, "execute">) {
  const [table] = (
    await tx.execute<{ present: boolean }>(
      sql`select to_regclass('valo_support_emails') is not null as present`,
    )
  ).rows;
  return table?.present === true;
}

/**
 * Records that a reply is owed by email, in the transaction of the staff message that holds its words, so the
 * email exists exactly when the message does. Nothing is sent here.
 */
export async function queueAccessReply(
  tx: Pick<Tx, "insert">,
  reply: { caseId: string; supportMessageId: string },
) {
  await tx.insert(valoSupportEmails).values({ id: randomUUID(), kind: "access_reply", ...reply });
}

type Stop = { status: "held" | "cancelled"; reason: string; retryAt?: Date };
type Composed = ComposedMessage & { recipient: { address: string } | { identityId: string } };

/**
 * How many enquiries wait for Valo's support staff, as the staff alerts' two readings count them
 * (docs/architecture/messages.md, part 6): those nobody has taken, their case open, and those waiting on Valo,
 * open or in progress, that nobody there has touched for longer than Valo's aim. An enquiry waiting on its
 * customer, and a resolved one, wait on no one at Valo.
 */
export async function waitingEnquiries(tx: Pick<Tx, "select">) {
  const [counts] = await tx
    .select({
      untaken: sql<number>`count(*) filter (where ${valoSupportCases.status} = 'open')::int`,
      overdue: sql<number>`count(*) filter (where ${valoSupportCases.updatedAt}
        < now() - make_interval(hours => ${ENQUIRY_WAIT_HOURS}::int))::int`,
    })
    .from(valoSupportCases)
    .where(inArray(valoSupportCases.status, ["open", "in_progress"]));
  return { untaken: Number(counts?.untaken ?? 0), overdue: Number(counts?.overdue ?? 0) };
}

/** A member of support staff now: an active, unexpired assignment to the support role. */
const supportStaff = () => and(eq(valoStaffAssignments.role, "support"), activeStaffAssignment());

/**
 * Records that the day's message is owed to each member of support staff who has none for the day
 * (docs/architecture/messages.md, part 6): from 08:00 on a Lagos clock, and only while an enquiry waits. A
 * member has one for a day, so a second run, or a second worker, adds none, and a day on which nothing waits
 * owes none. Nothing is sent here. Support staff belong to no workspace, so this runs outside any workspace's
 * scope. `waiting` lets a test say what waits.
 */
export async function oweSupportDigests(now = new Date(), waiting = waitingEnquiries) {
  const day = supportDigestDay(now);
  if (!day || !(await supportEmailsReady(db))) return { owed: 0 };
  return db.transaction(async (tx) => {
    const members = await tx
      .selectDistinct({ identityId: valoStaffAssignments.identityId })
      .from(valoStaffAssignments)
      .where(
        and(
          supportStaff(),
          sql`not exists (select 1 from valo_support_emails e where e.kind = 'support_digest'
            and e.recipient_identity_id = ${valoStaffAssignments.identityId} and e.day = ${day}::date)`,
        ),
      );
    if (!members.length) return { owed: 0 };
    const counts = await waiting(tx);
    if (!counts.untaken && !counts.overdue) return { owed: 0 };
    const made = await tx
      .insert(valoSupportEmails)
      .values(
        members.map(({ identityId }) => ({
          id: randomUUID(),
          kind: "support_digest",
          recipientIdentityId: identityId,
          day,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: valoSupportEmails.id });
    return { owed: made.length };
  });
}

/**
 * Everything that could stop the day's message to a member of support staff now, read just before it is sent:
 * a day that has ended, since the next day has its own; a recipient who is no longer support staff; and a
 * moment when nothing waits. A message that may go counts what waits now, and goes to that member's identity.
 */
async function digestCheck(
  tx: Tx,
  row: ValoSupportEmail,
  now: Date,
  origin: string | null,
  waiting: typeof waitingEnquiries,
): Promise<Stop | Composed> {
  if (!row.recipientIdentityId || !row.day) return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
  if (lagosDay(now) !== row.day) return { status: "cancelled", reason: "DAY_PASSED" };
  const [member] = await tx
    .select({ id: valoStaffAssignments.id })
    .from(valoStaffAssignments)
    .where(and(eq(valoStaffAssignments.identityId, row.recipientIdentityId), supportStaff()))
    .limit(1);
  if (!member) return { status: "cancelled", reason: "RECIPIENT_NOT_SUPPORT_STAFF" };
  const counts = await waiting(tx);
  if (!counts.untaken && !counts.overdue) return { status: "cancelled", reason: "NOTHING_WAITS" };
  return {
    ...supportDigestMessage({ day: row.day, ...counts, overdueHours: ENQUIRY_WAIT_HOURS }, origin),
    recipient: { identityId: row.recipientIdentityId },
  };
}

/** The provider idempotency key of a support email: the same on every attempt, and naming nothing about it. */
const providerKey = (id: string) => `valo-support-email-v1-${sha256(id)}`;

/**
 * Everything that could stop a support email now, read in the transaction that claims it, just before it is
 * sent: the messages' pause, and then what stops its kind. For the daily message to support staff, that is
 * what `digestCheck` reads. For a reply, it is the owner's switch for replies by email, and a request or a
 * message that is no longer there; a reply that may go is composed from its staff message, to the address its
 * request gave.
 */
async function check(
  tx: Tx,
  row: ValoSupportEmail,
  origin: string | null,
  env: NodeJS.ProcessEnv,
  now: Date,
  waiting: typeof waitingEnquiries,
): Promise<Stop | Composed> {
  if (await messagesPaused(tx)) return { status: "held", reason: "MESSAGES_PAUSED" };
  if (row.kind === "support_digest") return digestCheck(tx, row, now, origin, waiting);
  // A reply names its case and the staff message it carries. A row of any other kind is not sent here.
  if (row.kind !== "access_reply" || !row.caseId || !row.supportMessageId)
    return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
  if (!accessRepliesAllowed(env)) return { status: "cancelled", reason: "ACCESS_REPLIES_OFF" };
  const [found] = await tx
    .select({
      sourceKind: valoSupportCases.sourceKind,
      accessId: valoAccessSupport.id,
      address: valoAccessSupport.contactEmail,
      body: valoSupportMessages.body,
    })
    .from(valoSupportCases)
    .innerJoin(valoAccessSupport, eq(valoAccessSupport.id, valoSupportCases.accessId))
    .innerJoin(valoSupportMessages, eq(valoSupportMessages.caseId, valoSupportCases.id))
    .where(and(eq(valoSupportCases.id, row.caseId), eq(valoSupportMessages.id, row.supportMessageId)));
  if (!found || found.sourceKind !== "access") return { status: "cancelled", reason: "RECORD_NOT_FOUND" };
  return {
    ...accessReplyMessage({ reference: `VALO-ACCESS-${found.accessId}`, body: found.body }, origin),
    recipient: { address: found.address },
  };
}

const unleased = { leaseToken: null, leaseUntil: null } as const;

/**
 * Offers one due support email to `sender`, as the workspaces' messages are offered (valo-message-dispatcher.ts):
 * the attempt is committed before the sender is called, so a process that dies cannot lose it, and its lease
 * keeps other attempts away meanwhile. No transaction, lock or pooled connection is held while the sender
 * works, and the result is recorded in a transaction of its own. A support email belongs to no workspace, so
 * this runs outside any workspace's scope. `waiting` lets a test say what waits for the daily message to
 * support staff.
 */
export async function dispatchSupportEmail(
  id: string,
  sender: MessageSender | null,
  now = new Date(),
  env: NodeJS.ProcessEnv = environment(),
  waiting = waitingEnquiries,
): Promise<string> {
  const origin = trustedSiteOrigin(env) ?? null;
  const mine = eq(valoSupportEmails.id, id);
  const claim = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(valoSupportEmails).where(mine).for("update");
    if (!row) throw Error("SUPPORT_EMAIL_NOT_FOUND");
    if (["accepted", "failed", "cancelled"].includes(row.status)) return row.status;
    if (
      row.status === "sending" ? (row.leaseUntil ?? now) > now : row.nextAttemptAt && row.nextAttemptAt > now
    )
      return row.status;
    const stop = async (to: Stop) => {
      await tx
        .update(valoSupportEmails)
        .set({
          status: to.status,
          reason: to.reason,
          ...unleased,
          nextAttemptAt:
            to.status === "held" ? (to.retryAt ?? new Date(+now + MESSAGE_HOLD_MS.paused)) : null,
          updatedAt: now,
        })
        .where(mine);
      return to.status;
    };
    const composed = await check(tx, row, origin, env, now, waiting);
    if ("status" in composed) return stop(composed);
    if (!sender)
      return stop({
        status: "held",
        reason: "SENDER_NOT_CONFIGURED",
        retryAt: new Date(+now + MESSAGE_HOLD_MS.noSender),
      });
    const fail = async (reason: string) => {
      await tx
        .update(valoSupportEmails)
        .set({ status: "failed", reason, ...unleased, nextAttemptAt: null, updatedAt: now })
        .where(mine);
      return "failed";
    };
    // The last attempt's process stopped before it recorded a result.
    if (row.attempts >= MESSAGE_ATTEMPT_LIMIT) return fail("ATTEMPT_LIMIT_REACHED");
    // Past the sender's window for telling a retry from a second email, an attempt it may have taken is never
    // made again; the reply fails, for staff to see.
    if (
      sender.replayWindowMs &&
      row.attempts > 0 &&
      (!row.firstAttemptAt || +now - +row.firstAttemptAt >= sender.replayWindowMs)
    )
      return fail("REPLAY_WINDOW_PASSED");
    const token = randomUUID(),
      attempt = row.attempts + 1;
    await tx
      .update(valoSupportEmails)
      .set({
        status: "sending",
        reason: null,
        attempts: attempt,
        firstAttemptAt: row.firstAttemptAt ?? now,
        lastAttemptAt: now,
        leaseToken: token,
        leaseUntil: new Date(+now + MESSAGE_LEASE_MS),
        nextAttemptAt: null,
        updatedAt: now,
      })
      .where(mine);
    return { token, attempt, row, composed };
  });
  if (typeof claim === "string") return claim;
  // Unreachable: without a sender the claim above holds the email instead.
  if (!sender) throw Error("MESSAGE_SENDER_MISSING");
  const providerMessageId = await offerToSender(sender, {
    messageId: claim.row.id,
    idempotencyKey: providerKey(claim.row.id),
    kind: claim.row.kind,
    recipient: claim.composed.recipient,
    subject: claim.composed.subject,
    text: claim.composed.text,
  });
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(valoSupportEmails).where(mine).for("update");
    if (!row) throw Error("SUPPORT_EMAIL_NOT_FOUND");
    if (row.status === "accepted") return "accepted";
    if (providerMessageId) {
      // An email the sender took is recorded as taken even if it was held or cancelled during the call: it
      // has gone. A later attempt that took over an expired lease records its own result.
      if (row.leaseToken !== null && row.leaseToken !== claim.token) return row.status;
      await tx
        .update(valoSupportEmails)
        .set({
          status: "accepted",
          reason: null,
          sender: sender.name,
          providerMessageId,
          acceptedAt: now,
          ...unleased,
          nextAttemptAt: null,
          updatedAt: now,
        })
        .where(mine);
      return "accepted";
    }
    // An attempt not taken is recorded only if nothing changed the email since the claim.
    if (row.leaseToken !== claim.token || row.status !== "sending") return row.status;
    const retryAt = messageRetryAt(claim.attempt, now);
    await tx
      .update(valoSupportEmails)
      .set(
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
      )
      .where(mine);
    return retryAt ? "queued" : "failed";
  });
}

/**
 * The worker's part in support emails, each minute with the messages: offers each due one to the configured
 * sender, one at a time. `scope` keeps a test's run to one case.
 */
export async function dispatchDueSupportEmails(
  sender: MessageSender | null = configuredMessageSender(),
  now = new Date(),
  scope?: { caseId: string },
  env: NodeJS.ProcessEnv = environment(),
) {
  // A database the support emails migration has not reached owes none.
  if (!(await supportEmailsReady(db))) return { checked: 0, offered: 0 };
  const due = await db
    .select({ id: valoSupportEmails.id })
    .from(valoSupportEmails)
    .where(
      and(
        ...(scope ? [eq(valoSupportEmails.caseId, scope.caseId)] : []),
        or(
          and(
            inArray(valoSupportEmails.status, ["queued", "held"]),
            or(isNull(valoSupportEmails.nextAttemptAt), lte(valoSupportEmails.nextAttemptAt, now)),
          ),
          and(eq(valoSupportEmails.status, "sending"), lte(valoSupportEmails.leaseUntil, now)),
        ),
      ),
    )
    .orderBy(
      sql`${valoSupportEmails.nextAttemptAt} asc nulls first`,
      asc(valoSupportEmails.createdAt),
      asc(valoSupportEmails.id),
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
      await dispatchSupportEmail(row.id, counted, now, env);
    } catch {
      failures++;
    }
  if (failures) throw Error(`SUPPORT_EMAIL_BATCH_PARTIALLY_FAILED_${failures}`);
  return { checked: due.length, offered };
}

/**
 * A support email's state as staff read it on its case. `recorded` is an email the stand-in took: nothing left
 * Valo, so it is never called accepted. What the email service reported comes with it.
 */
export type SupportEmailState = {
  status: "queued" | "sending" | "held" | "accepted" | "recorded" | "failed" | "cancelled";
  reason: string | null;
  delivery: Delivery | null;
  deliveryAt: string | null;
  updatedAt: string;
};

/** Each email of a case, by the staff message it carries. A database without the migration has none. */
export async function supportEmailsOf(tx: Pick<Tx, "execute" | "select">, caseId: string) {
  const states = new Map<string, SupportEmailState>();
  if (!(await supportEmailsReady(tx))) return states;
  const rows = await tx.select().from(valoSupportEmails).where(eq(valoSupportEmails.caseId, caseId));
  for (const row of rows) {
    // Every email on a case is a reply, which the table holds to its staff message.
    if (!row.supportMessageId) continue;
    states.set(row.supportMessageId, {
      status:
        row.status === "accepted" && row.sender === STAND_IN_SENDER
          ? "recorded"
          : (row.status as Exclude<SupportEmailState["status"], "recorded">),
      reason: row.reason,
      delivery: row.delivery && isDelivery(row.delivery) ? row.delivery : null,
      deliveryAt: row.deliveryReportedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    });
  }
  return states;
}
