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
import { trustedSiteOrigin } from "../../platform/site-origin";
import { environment } from "../../platform/settings";
import { ENQUIRY_WAIT_HOURS } from "../operations";
import { activeStaffAssignment } from "../staff";
import { configuredMessageSender, logStatus, type MessageSender } from "./message-sender";
import { accessReplyMessage, supportDigestMessage, type ComposedMessage } from "./message-text";
import { accessRepliesAllowed, lagosDay, supportDigestDay } from "./message-policy";
import { offerLeased, type Stop } from "./leased-offer";
import { messagesPaused, tablesPresent } from "./valo-messages";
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
  return tablesPresent(tx, sql`select to_regclass('valo_support_emails') is not null as present`);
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

/**
 * Offers one due support email to `sender` through the routine that offers the workspaces' messages
 * (leased-offer.ts), on the email's own row: the attempt is committed before the sender is called, so a
 * process that dies cannot lose it, and its lease keeps other attempts away meanwhile. No transaction, lock
 * or pooled connection is held while the sender works, and the result is recorded in a transaction of its
 * own. A support email belongs to no workspace, so this runs outside any workspace's scope, and it goes to
 * the recipient its check composed. `waiting` lets a test say what waits for the daily message to support
 * staff.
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
  return offerLeased(sender, now, {
    lock: (tx) => tx.select().from(valoSupportEmails).where(mine).for("update"),
    write: (tx, change) => tx.update(valoSupportEmails).set(change).where(mine),
    check: (tx, row) => check(tx, row, origin, env, now, waiting),
    recipient: ({ composed }) => composed.recipient,
    notFound: "SUPPORT_EMAIL_NOT_FOUND",
    keyPrefix: "valo-support-email-v1-",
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
      status: logStatus(row) as SupportEmailState["status"],
      reason: row.reason,
      delivery: row.delivery && isDelivery(row.delivery) ? row.delivery : null,
      deliveryAt: row.deliveryReportedAt?.toISOString() ?? null,
      updatedAt: row.updatedAt.toISOString(),
    });
  }
  return states;
}
