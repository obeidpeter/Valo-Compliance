import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  valoStaffAssignments,
  valoSupportCases,
  valoSupportEmails,
  valoSupportMessages,
} from "@workspace/db";
import { sha256 } from "@workspace/valo-core";
import { messagesFixture } from "../../test-support/messages-fixture";
import { guardNestedConnections } from "../../test-support/nested-connection-guard";
import { readinessQueries } from "../operations/valo-operations";
import { saveAccessSupport } from "../privacy/valo-customer-access";
import { createTicket } from "../support";
import * as support from "../support/valo-support-lifecycle";
import { resolveWorkspace } from "../workspaces";
import { standInSender, type MessageSender } from "./message-sender";
import { runMessagesJob } from "./messages-job";
import { recordDeliveryReports, recordEmailEvent } from "./valo-email-events";
import {
  dispatchDueSupportEmails,
  dispatchSupportEmail,
  oweSupportDigests,
  waitingEnquiries,
} from "./valo-support-emails";

/**
 * A reply by email to someone who could not sign in (docs/architecture/messages.md, slice 4b), against the real
 * database: synthetic requests, a synthetic member of support staff, the stand-in and senders of the test's
 * own, and no real message to anyone. The addresses are the test's own, on a domain that cannot receive mail.
 */
test(
  "a reply by email to someone who could not sign in is saved on the case, sent to the address they typed and to no one else, limited for each address, and shows how it stands (SRV-002, IAM-001)",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only", timeout: 120000 },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.ok(!process.env.REPLIT_DEPLOYMENT);
    const { setPause, restorePause } = await messagesFixture();
    const prefix = `synthetic-support-emails-${randomUUID()}`;
    const switchBefore = process.env.VALO_ACCESS_REPLIES;
    const replies = (allowed: boolean) => {
      if (allowed) process.env.VALO_ACCESS_REPLIES = "allowed";
      else delete process.env.VALO_ACCESS_REPLIES;
    };
    const staffId = `${prefix}-support`;
    await db.insert(valoStaffAssignments).values({
      id: randomUUID(),
      identityId: staffId,
      role: "support",
      grantedBy: "synthetic-ci",
      reason: "Isolated support emails test",
    });
    const staff = () => ({ identityId: staffId, recentMfa: true, verifiedAt: Date.now() });
    /** An address of the test's own, on a domain that cannot receive mail. */
    const newAddress = () => `synthetic-reply-${randomUUID().slice(0, 12)}@example.invalid`;
    /** A request from someone who could not sign in, and its case, from an address of its own. */
    async function request(address = newAddress()) {
      const ack = await saveAccessSupport(
        {
          idempotencyKey: randomUUID(),
          email: address,
          topic: "account_access",
          message: "Synthetic request from someone who cannot sign in.",
        },
        `socket-${randomUUID()}`,
      );
      const [found] = await db
        .select()
        .from(valoSupportCases)
        .where(eq(valoSupportCases.accessId, ack.reference.replace("VALO-ACCESS-", "")));
      return { ack, address, caseId: found!.id };
    }
    const act = async (caseId: string, action: string, body: string) => {
      const { case: row } = await support.staffSupportCase(staff(), caseId);
      return support.actOnSupportCase(staff(), caseId, {
        idempotencyKey: randomUUID(),
        expectedVersion: row.version,
        action,
        body,
      });
    };
    const emailsOf = (caseId: string) =>
      db.select().from(valoSupportEmails).where(eq(valoSupportEmails.caseId, caseId));
    const messagesOf = (caseId: string) =>
      db.select().from(valoSupportMessages).where(eq(valoSupportMessages.caseId, caseId));
    const stateOf = async (caseId: string, body: string) =>
      (await support.staffSupportCase(staff(), caseId)).messages.find((m) => m.body === body)?.email;
    const refusedWith = (status: number) => (error: unknown) =>
      (error as { status?: number }).status === status;
    // Inside a transaction, the dispatcher and the staff action use only that transaction's connection.
    const guard = guardNestedConnections({ db, pool });
    try {
      await setPause(false);
      await t.test(
        "while the owner's switch is off no reply is emailed, and a workspace request's reply never is, with nothing written",
        async () => {
          replies(false);
          const { caseId, ack } = await request();
          assert.equal(ack.replyByEmail, false);
          const before = await support.staffSupportCase(staff(), caseId);
          assert.equal(before.replyByEmail, false);
          await assert.rejects(act(caseId, "email_reply", "A synthetic reply to email."), refusedWith(409));
          replies(true);
          const workspace = await resolveWorkspace(`${prefix}-workspace`);
          await createTicket(workspace, {
            category: "support",
            scope: "Synthetic workspace request that is answered in the workspace.",
            contactEmail: `${prefix}-workspace@example.invalid`,
            sharingConsent: false,
          });
          const ticketCase = (await support.customerSupportCases(workspace)).cases[0]!.id;
          assert.equal((await support.staffSupportCase(staff(), ticketCase)).replyByEmail, false);
          const ticketMessages = (await messagesOf(ticketCase)).length;
          await assert.rejects(
            act(ticketCase, "email_reply", "A synthetic reply to a workspace request."),
            refusedWith(422),
          );
          assert.equal((await messagesOf(ticketCase)).length, ticketMessages);
          assert.deepEqual(await messagesOf(caseId), []);
          for (const id of [caseId, ticketCase]) {
            assert.deepEqual(await emailsOf(id), []);
            assert.equal((await support.staffSupportCase(staff(), id)).case.version, 1);
          }
          // With the switch on but no sender that sends real email, the person is still told no reply comes by
          // email.
          assert.equal((await request()).ack.replyByEmail, false);
        },
      );

      const typed = newAddress();
      const first = await request(typed);
      await t.test(
        "a reply is saved on the case and queued in one step, handed to the stand-in once, as written, to the address typed, and read as not emailed",
        async () => {
          replies(true);
          assert.equal((await support.staffSupportCase(staff(), first.caseId)).replyByEmail, true);
          const body = "Synthetic reply: please try the sign-in page again.";
          const detail = await act(first.caseId, "email_reply", body);
          assert.equal(detail.case.status, "in_progress");
          const [saved] = await messagesOf(first.caseId);
          assert.equal(saved!.body, body);
          assert.equal(saved!.visibility, "internal");
          const [email] = await emailsOf(first.caseId);
          assert.deepEqual(
            {
              status: email!.status,
              kind: email!.kind,
              message: email!.supportMessageId,
              attempts: email!.attempts,
            },
            { status: "queued", kind: "access_reply", message: saved!.id, attempts: 0 },
          );
          assert.equal((await stateOf(first.caseId, body))?.status, "queued");
          const sender = standInSender({ keep: true });
          const ran = await dispatchDueSupportEmails(sender, new Date(), { caseId: first.caseId });
          assert.deepEqual(ran, { checked: 1, offered: 1 });
          assert.equal(sender.kept.length, 1);
          const kept = sender.kept[0]!;
          // The provider's key for an attempt is the email's own, the same on every retry of it.
          assert.equal(kept.messageId, email!.id);
          assert.equal(kept.idempotencyKey, `valo-support-email-v1-${sha256(email!.id)}`);
          assert.deepEqual(kept.recipient, { address: typed });
          assert.equal(kept.kind, "access_reply");
          assert.equal(kept.subject, `A reply from Valo support (${first.ack.reference})`);
          assert.ok(kept.text.startsWith(`${body}\n`), kept.text);
          assert.match(
            kept.text,
            /Valo has not checked that this email address belongs to you or to any account/,
          );
          assert.ok(!kept.text.includes(staffId), "the email names no member of staff");
          // The stand-in sent it to no one: the case says it was not emailed, never that it was accepted.
          assert.equal((await stateOf(first.caseId, body))?.status, "recorded");
          // Run again, nothing more is offered.
          assert.deepEqual(await dispatchDueSupportEmails(sender, new Date(), { caseId: first.caseId }), {
            checked: 0,
            offered: 0,
          });
          assert.equal(sender.kept.length, 1);
        },
      );

      await t.test(
        "an address is sent at most three replies by email a day: the fourth is refused with nothing written, and a reply saved on the case is still taken",
        async () => {
          replies(true);
          // A second request from the same address shares its limit.
          const again = await request(typed);
          await act(first.caseId, "email_reply", "Synthetic second reply by email.");
          await act(again.caseId, "email_reply", "Synthetic third reply by email.");
          const versionBefore = (await support.staffSupportCase(staff(), again.caseId)).case.version;
          await assert.rejects(
            act(again.caseId, "email_reply", "Synthetic fourth reply by email."),
            refusedWith(429),
          );
          assert.equal((await emailsOf(first.caseId)).length + (await emailsOf(again.caseId)).length, 3);
          assert.equal((await support.staffSupportCase(staff(), again.caseId)).case.version, versionBefore);
          assert.equal((await messagesOf(again.caseId)).length, 1);
          await act(again.caseId, "reply", "Synthetic reply saved on the case only.");
          assert.equal((await messagesOf(again.caseId)).length, 2);
          assert.equal((await emailsOf(again.caseId)).length, 1);
        },
      );

      await t.test(
        "the pause holds a reply, switching replies off before it goes cancels it, and one a sender never takes fails after five attempts and is counted for the alerts",
        async () => {
          replies(true);
          const held = await request();
          await act(held.caseId, "email_reply", "Synthetic reply that waits for the pause.");
          const [waiting] = await emailsOf(held.caseId);
          await setPause(true);
          const sender = standInSender({ keep: true });
          assert.equal(await dispatchSupportEmail(waiting!.id, sender), "held");
          assert.deepEqual(
            (await emailsOf(held.caseId)).map((row) => [row.status, row.reason, row.attempts]),
            [["held", "MESSAGES_PAUSED", 0]],
          );
          await setPause(false);
          replies(false);
          const later = new Date(Date.now() + 10 * 60_000);
          assert.equal(await dispatchSupportEmail(waiting!.id, sender, later), "cancelled");
          assert.deepEqual(
            (await emailsOf(held.caseId)).map((row) => [row.status, row.reason]),
            [["cancelled", "ACCESS_REPLIES_OFF"]],
          );
          assert.equal(sender.kept.length, 0);
          assert.equal(
            (await stateOf(held.caseId, "Synthetic reply that waits for the pause."))?.reason,
            "ACCESS_REPLIES_OFF",
          );

          replies(true);
          const refused = await request();
          const body = "Synthetic reply that no sender takes.";
          await act(refused.caseId, "email_reply", body);
          const [email] = await emailsOf(refused.caseId);
          const refusing: MessageSender = standInSender({ refuse: () => true });
          let at = new Date();
          for (let attempt = 1; attempt <= 5; attempt++) {
            const outcome = await dispatchSupportEmail(email!.id, refusing, at);
            assert.equal(outcome, attempt < 5 ? "queued" : "failed");
            const [row] = await emailsOf(refused.caseId);
            if (attempt < 5) at = row!.nextAttemptAt!;
          }
          const [failed] = await emailsOf(refused.caseId);
          assert.deepEqual(
            [failed!.status, failed!.reason, failed!.attempts],
            ["failed", "ATTEMPT_LIMIT_REACHED", 5],
          );
          assert.equal((await stateOf(refused.caseId, body))?.status, "failed");
          // SRV-002: a failed dispatch is visible to staff, on the case and in the alerts' reading.
          const [{ value }] = (await pool.query<{ value: number }>(readinessQueries.failedMessages)).rows as [
            { value: number },
          ];
          assert.ok(value >= 1, `failed messages counted: ${value}`);
        },
      );

      await t.test(
        "what the email service reports about an emailed reply is recorded on it, and a report that says less changes nothing",
        async () => {
          replies(true);
          const reported = await request();
          const body = "Synthetic reply the email service reports on.";
          await act(reported.caseId, "email_reply", body);
          const reference = `synthetic-reference-${randomUUID()}`;
          const mail: MessageSender = {
            name: "synthetic-mail",
            send: async () => ({ providerMessageId: reference }),
          };
          assert.deepEqual(await dispatchDueSupportEmails(mail, new Date(), { caseId: reported.caseId }), {
            checked: 1,
            offered: 1,
          });
          assert.equal((await stateOf(reported.caseId, body))?.status, "accepted");
          const report = async (delivery: "delivered" | "delayed" | "bounced", at: number) => {
            await recordEmailEvent("synthetic-mail", `${reference}-${delivery}`, {
              delivery,
              detail: delivery === "bounced" ? "PERMANENT" : null,
              providerMessageId: reference,
              occurredAt: new Date(at),
            });
            await recordDeliveryReports(new Date());
          };
          const now = Date.now();
          await report("delivered", now - 3000);
          assert.deepEqual(
            (({ status, delivery }) => ({ status, delivery }))((await stateOf(reported.caseId, body))!),
            { status: "accepted", delivery: "delivered" },
          );
          await report("delayed", now - 2000);
          assert.equal((await stateOf(reported.caseId, body))?.delivery, "delivered");
          await report("bounced", now - 1000);
          const [row] = await emailsOf(reported.caseId);
          assert.deepEqual([row!.delivery, row!.deliveryDetail], ["bounced", "PERMANENT"]);
          assert.equal(
            (
              await db
                .select()
                .from(valoSupportEmails)
                .where(
                  and(
                    eq(valoSupportEmails.caseId, reported.caseId),
                    eq(valoSupportEmails.status, "accepted"),
                  ),
                )
            ).length,
            1,
          );
        },
      );
    } finally {
      guard.restore();
      await restorePause();
      if (switchBefore === undefined) delete process.env.VALO_ACCESS_REPLIES;
      else process.env.VALO_ACCESS_REPLIES = switchBefore;
    }
  },
);

/**
 * The daily message to support staff (docs/architecture/messages.md, slice 4c), against the real database:
 * synthetic staff assignments and requests, the stand-in, and no real message to anyone. Other tests leave
 * enquiries and members of support staff in the database, so it reads only its own staff's rows, on days of
 * its own far from today, says what waits itself where the words must be exact, and removes those days' rows
 * when it ends.
 */
test(
  "the daily message to support staff is owed from 08:00 Lagos time to each member of support staff while an enquiry waits, once a day, counts what the alerts count, and names no customer (SRV-002)",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only", timeout: 120000 },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.ok(!process.env.REPLIT_DEPLOYMENT);
    const { setPause, restorePause } = await messagesFixture();
    const prefix = `synthetic-support-digest-${randomUUID()}`;
    /** A member of staff of the test's own, in one role, as the table allows. */
    const assign = async (
      name: string,
      role: "support" | "content",
      set: Partial<typeof valoStaffAssignments.$inferInsert> = {},
    ) => {
      const identityId = `${prefix}-${name}`;
      await db.insert(valoStaffAssignments).values({
        id: randomUUID(),
        identityId,
        role,
        grantedBy: "synthetic-ci",
        reason: "Isolated support digest test",
        ...set,
      });
      return identityId;
    };
    const first = await assign("first", "support");
    const second = await assign("second", "support");
    const ended = await assign("ended", "support", { active: false });
    const expired = await assign("expired", "support", {
      grantMode: "break_glass",
      grantedAt: new Date(Date.now() - 2 * 60 * 60_000),
      expiresAt: new Date(Date.now() - 60 * 60_000),
    });
    const content = await assign("content", "content");
    const ours = [first, second, ended, expired, content];
    // Days of the test's own; the owe step and the dispatcher are handed the time on a Lagos clock.
    const days = ["2031-03-10", "2031-03-11", "2031-03-12", "2031-03-14"];
    const at = (day: string, time: string) => new Date(`${day}T${time}+01:00`);
    const rowsOf = (day: string) =>
      db
        .select()
        .from(valoSupportEmails)
        .where(and(eq(valoSupportEmails.day, day), inArray(valoSupportEmails.recipientIdentityId, ours)));
    /** Whom of the test's own staff a day's messages are owed to, in order. */
    const owedTo = async (day: string) =>
      (await rowsOf(day)).flatMap((row) => (row.recipientIdentityId ? [row.recipientIdentityId] : [])).sort();
    const rowFor = async (day: string, identityId: string) =>
      (await rowsOf(day)).find((row) => row.recipientIdentityId === identityId)!;
    const nothing = async () => ({ untaken: 0, overdue: 0 });
    // Something waits whatever other tests left: a request nobody has taken yet, from an address of its own.
    const address = `synthetic-digest-${randomUUID().slice(0, 12)}@example.invalid`;
    await saveAccessSupport(
      {
        idempotencyKey: randomUUID(),
        email: address,
        topic: "account_access",
        message: "Synthetic request that waits for support staff.",
      },
      `socket-${randomUUID()}`,
    );
    const guard = guardNestedConnections({ db, pool });
    try {
      await setPause(false);
      await t.test(
        "nothing is owed before 08:00; from 08:00 the day's message is owed once to each member of support staff, and to no one else",
        async () => {
          const [day] = days as [string];
          assert.deepEqual(await oweSupportDigests(at(day, "07:59:59")), { owed: 0 });
          assert.deepEqual(await owedTo(day), []);
          const owed = await oweSupportDigests(at(day, "08:00:00"));
          // Other tests' support staff are owed theirs too.
          assert.ok(owed.owed >= 2, JSON.stringify(owed));
          assert.deepEqual(await owedTo(day), [first, second].sort());
          for (const row of await rowsOf(day))
            assert.deepEqual(
              [row.kind, row.status, row.caseId, row.supportMessageId, row.attempts],
              ["support_digest", "queued", null, null, 0],
            );
          // A second run, later that day, adds none; a member who joins later that day is owed theirs.
          await oweSupportDigests(at(day, "08:05:00"));
          assert.deepEqual(await owedTo(day), [first, second].sort());
          const late = await assign("late", "support");
          ours.push(late);
          await oweSupportDigests(at(day, "12:00:00"));
          assert.deepEqual(await owedTo(day), [first, late, second].sort());
        },
      );
      await t.test("a day on which nothing waits owes no one, until something waits that day", async () => {
        const day = days[1]!;
        await oweSupportDigests(at(day, "09:00:00"), nothing);
        assert.deepEqual(await owedTo(day), []);
        await oweSupportDigests(at(day, "15:00:00"));
        assert.deepEqual(await owedTo(day), [first, `${prefix}-late`, second].sort());
      });
      await t.test(
        "the day's message counts what waits as it is sent, as the alerts' readings do, goes to the member's identity alone, and names no customer",
        async () => {
          const [day] = days as [string];
          const sender = standInSender({ keep: true });
          const stated = async () => ({ untaken: 2, overdue: 1 });
          const row = await rowFor(day, first);
          assert.equal(
            await dispatchSupportEmail(row.id, sender, at(day, "08:01:00"), process.env, stated),
            "accepted",
          );
          assert.equal(sender.kept.length, 1);
          const kept = sender.kept[0]!;
          assert.equal(kept.messageId, row.id);
          assert.equal(kept.idempotencyKey, `valo-support-email-v1-${sha256(row.id)}`);
          assert.deepEqual(kept.recipient, { identityId: first });
          assert.equal(kept.kind, "support_digest");
          assert.equal(kept.subject, "Enquiries waiting for Valo support on 10 Mar 2031");
          assert.ok(
            kept.text.startsWith(
              "On 10 Mar 2031, enquiries are waiting for Valo's support staff:\n- not yet taken by anyone: 2\n- waiting on Valo for more than 48 hours: 1\n",
            ),
          );
          assert.ok(!kept.text.includes(address) && !kept.text.includes("synthetic-"));
          assert.deepEqual(
            [(await rowFor(day, first)).status, (await rowFor(day, first)).sender],
            ["accepted", "stand-in"],
          );
          // Counted as it is sent: the same counts as the alerts' two readings at that moment.
          const real = standInSender({ keep: true });
          assert.equal(
            await dispatchSupportEmail((await rowFor(day, second)).id, real, at(day, "08:02:00")),
            "accepted",
          );
          const counts = await waitingEnquiries(db);
          const reading = async (query: string) => (await pool.query(query)).rows[0]!.value as number;
          assert.deepEqual(counts, {
            untaken: await reading(readinessQueries.newEnquiries),
            overdue: await reading(readinessQueries.waitingEnquiries),
          });
          assert.ok(counts.untaken >= 1);
          assert.match(real.kept[0]!.text, new RegExp(`- not yet taken by anyone: ${counts.untaken}\\n`));
          assert.match(
            real.kept[0]!.text,
            new RegExp(`- waiting on Valo for more than 48 hours: ${counts.overdue}\\n`),
          );
        },
      );
      await t.test(
        "the pause holds it; a recipient no longer in support, a day that has ended and a moment when nothing waits cancel it, with nothing sent",
        async () => {
          const [day] = days as [string];
          const sender = standInSender({ keep: true });
          const late = `${prefix}-late`;
          await setPause(true);
          assert.equal(
            await dispatchSupportEmail((await rowFor(day, late)).id, sender, at(day, "08:03:00")),
            "held",
          );
          assert.equal((await rowFor(day, late)).reason, "MESSAGES_PAUSED");
          await setPause(false);
          await db
            .update(valoStaffAssignments)
            .set({ active: false })
            .where(eq(valoStaffAssignments.identityId, late));
          assert.equal(
            await dispatchSupportEmail((await rowFor(day, late)).id, sender, at(day, "08:20:00")),
            "cancelled",
          );
          assert.equal((await rowFor(day, late)).reason, "RECIPIENT_NOT_SUPPORT_STAFF");
          const next = days[2]!;
          await oweSupportDigests(at(next, "08:00:00"));
          assert.deepEqual(await owedTo(next), [first, second].sort());
          assert.equal(
            await dispatchSupportEmail((await rowFor(next, first)).id, sender, at("2031-03-13", "08:00:00")),
            "cancelled",
          );
          assert.equal((await rowFor(next, first)).reason, "DAY_PASSED");
          assert.equal(
            await dispatchSupportEmail(
              (await rowFor(next, second)).id,
              sender,
              at(next, "08:01:00"),
              process.env,
              nothing,
            ),
            "cancelled",
          );
          assert.equal((await rowFor(next, second)).reason, "NOTHING_WAITS");
          assert.equal(sender.kept.length, 0);
        },
      );
      await t.test("the worker's messages task owes the day's message with its other parts", async () => {
        const day = days[3]!;
        const ran = await runMessagesJob(standInSender(), at(day, "08:30:00"), undefined, {
          owe: async () => ({ owed: 0 }),
          offer: async () => ({ checked: 0, offered: 0, senderConfigured: true }),
          support: async () => ({ checked: 0, offered: 0 }),
          record: async () => ({
            applied: 0,
            waiting: 0,
            unmatched: 0,
            removed: 0,
            suppressed: 0,
            lifted: 0,
          }),
        });
        assert.ok(ran.digests && ran.digests.owed >= 2, JSON.stringify(ran.digests));
        assert.deepEqual(await owedTo(day), [first, second].sort());
      });
    } finally {
      guard.restore();
      await restorePause();
      // The days are the test's own, and so is every row on them.
      await db.delete(valoSupportEmails).where(inArray(valoSupportEmails.day, days));
      await db
        .update(valoStaffAssignments)
        .set({ active: false })
        .where(inArray(valoStaffAssignments.identityId, ours));
    }
  },
);
