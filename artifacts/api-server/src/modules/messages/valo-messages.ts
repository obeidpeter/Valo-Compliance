import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { valoMessages, valoSafetySwitches, type db } from "@workspace/db";
import { MESSAGE_KINDS, type MessageKind } from "./message-policy";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Whether a migration's tables are there: `probe` answers one row whose `present` says so, from
 * `to_regclass`, which finds a table by the name a query would find it under. The module's readiness
 * checks each pass their own probe.
 */
export async function tablesPresent(tx: Pick<Tx, "execute">, probe: SQL) {
  const [row] = (await tx.execute<{ present: boolean }>(probe)).rows;
  return row?.present === true;
}

/**
 * Whether the messages migration has reached this database: whether `valo_messages` is there, by the name a
 * query would find it under. The Replit development database is given each migration by hand, so this code
 * can run before the table exists. Until it does, no message is owed, sent, listed or removed, and
 * everything else carries on.
 */
export async function messagesReady(tx: Pick<Tx, "execute">) {
  return tablesPresent(tx, sql`select to_regclass('valo_messages') is not null as present`);
}

/** Whether staff have paused every message (the safety switch `messages`): a paused message waits. */
export async function messagesPaused(tx: Pick<Tx, "select">) {
  const [pause] = await tx
    .select({ enabled: valoSafetySwitches.enabled })
    .from(valoSafetySwitches)
    .where(eq(valoSafetySwitches.key, "messages"));
  return pause !== undefined && !pause.enabled;
}

/**
 * Records that a message is owed, in the transaction of the event that owes it, so the message exists
 * exactly when the event does (docs/architecture/messages.md, part 1). A record owes one message of each
 * kind: a replayed event adds none. Nothing is sent here; the dispatcher sends it, and checks again then
 * whatever could stop it.
 *
 * Returns whether the message is recorded. In a database the messages migration has not reached it is not,
 * and the event goes on without it: a payment still settles, and its receipt is on the purchases screen.
 */
export async function queueMessage(
  tx: Pick<Tx, "insert" | "execute">,
  message: { workspaceId: string; kind: MessageKind; recipientIdentityId: string; subjectId: string },
) {
  if (!(await messagesReady(tx))) return false;
  await tx
    .insert(valoMessages)
    .values({ id: randomUUID(), ...message, class: MESSAGE_KINDS[message.kind] })
    .onConflictDoNothing();
  return true;
}
