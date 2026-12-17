import { randomUUID, createHash } from "node:crypto";
import { createPrivacyCase } from "./valo-privacy";
import { and, eq, desc, gt, like, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { setImmediate as yieldPreparation } from "node:timers/promises";
import { abortable } from "./valo-abort";
import {
  db,
  valoAccessSupport,
  valoSupportTickets,
  valoProfileVersions,
  valoDocuments,
  valoDocumentRevisions,
  valoAssessments,
  valoTasks,
  valoReminderPreferences,
  valoReminderOutbox,
  valoAIDrafts,
  valoExportJobs,
  valoWorkspaceExports,
  valoFileAssets,
  valoEvents,
  valoSavedTemplates,
  valoBusinessRecords,
  valoSupportCases,
  valoSupportMessages,
  valoConsentChanges,
  valoCorrectionNotices,
} from "@workspace/db";
import { RequestAccessSupportBody } from "@workspace/api-zod";
import { consumeQuotas, quotaLimit, quotaSubjectHash } from "../../lib/valo-quota";
import { authorizeWorkspaceRead, type WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import {
  valoOrders,
  valoEntitlements,
  valoPurchaseOutbox,
  valoMessages,
  valoMessageDeliveries,
  valoNoticeDigests,
  valoRefundRequests,
  valoPaymentReconciliations,
  valoPrivacyMessages,
  valoPrivacyCases,
  valoRefundTransitions,
  valoPaymentDisputes,
  valoDisputeTransitions,
  valoPaymentEvents,
} from "@workspace/db";
import { valoDisputeInformation, valoDisputeActions } from "@workspace/db";
import { ownedPaymentEvent } from "./valo-private-copy-inventory";
import { valoPaymentConcerns, valoConcernMessages, valoPaymentConcernEvents } from "@workspace/db";
import { setting } from "../../platform/settings";
import {
  accessRepliesAllowed,
  emailEventsReady,
  messagesReady,
  noticeDigestsReady,
  senderSendsEmail,
} from "../messages";
export const accessMessage =
  "Request received and saved. No account details have been confirmed. Replies are not yet dispatched from this development build.";
/** The acknowledgement's words while a member of staff may reply by email (docs/architecture/messages.md, part 6). */
export const accessMessageWithReplies =
  "Request received and saved. No account details have been confirmed. A member of staff may reply by email to the address you gave.";
/**
 * The acknowledgement of a request from someone who cannot sign in. It says whether a reply may come by email:
 * only while the owner's switch allows replies by email and a sender that sends real email is set up. The
 * acknowledgement itself is never emailed.
 */
const ack = (id: string) => {
  const replyByEmail = accessRepliesAllowed() && senderSendsEmail();
  return {
    reference: `VALO-ACCESS-${id}`,
    message: replyByEmail ? accessMessageWithReplies : accessMessage,
    delivery: "not_dispatched" as const,
    replyByEmail,
  };
};
export async function saveAccessSupport(raw: unknown, remoteAddress: string) {
  const input = RequestAccessSupportBody.strict().parse(raw);
  const data = { email: input.email.trim().toLowerCase(), topic: input.topic, message: input.message.trim() };
  if (data.message.length < 20)
    throw new ValoProblem(422, "Please include at least 20 characters describing the problem.");
  const payloadHash = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  // Socket address only: hostile Forwarded/X-Forwarded-For cannot choose a quota identity.
  // Enforce socket and global ceilings before checking idempotency keys so replays and
  // key-collision probes cannot bypass intake rate limiting even when 409 rolls back tx.
  const socketAndGlobalChecks = (
    [
      ["ip", `access-socket:${remoteAddress}`, "public-support-socket", "public-support-socket-day"],
      ["user", "access-intake-global", "public-support-all", "public-support-all-day"],
    ] as const
  ).flatMap(([kind, value, minute, day]) => {
    const subjectHash = quotaSubjectHash(setting("SESSION_SECRET"), kind, value);
    return [
      { bucket: minute, subjectHash, limit: quotaLimit(minute), window: "minute" as const },
      { bucket: day, subjectHash, limit: quotaLimit(day), window: "day" as const },
    ];
  });
  const { decision: intakeQuota } = await consumeQuotas(socketAndGlobalChecks);
  if (!intakeQuota.allowed)
    throw new ValoProblem(
      429,
      `Please retry in ${intakeQuota.retryAfter} seconds. No new request was saved.`,
      undefined,
      intakeQuota.retryAfter,
    );
  return db.transaction(async (tx) => {
    const id = randomUUID();
    const inserted = await tx
      .insert(valoAccessSupport)
      .values({
        id,
        idempotencyKey: input.idempotencyKey,
        payloadHash,
        contactEmail: data.email,
        topic: data.topic,
        message: data.message,
        noticeVersion: "development-access-support-1",
      })
      .onConflictDoNothing({ target: valoAccessSupport.idempotencyKey })
      .returning();
    if (!inserted.length) {
      const [old] = await tx
        .select()
        .from(valoAccessSupport)
        .where(eq(valoAccessSupport.idempotencyKey, input.idempotencyKey));
      if (!old || old.payloadHash !== payloadHash)
        throw new ValoProblem(409, "This request key was already used. Start a new request.");
      return ack(old.id);
    }
    const contactHash = quotaSubjectHash(setting("SESSION_SECRET"), "user", `access-contact:${data.email}`);
    const { decision: q } = await consumeQuotas(
      [
        {
          bucket: "public-support",
          subjectHash: contactHash,
          limit: quotaLimit("public-support"),
          window: "minute" as const,
        },
        {
          bucket: "public-support-day",
          subjectHash: contactHash,
          limit: quotaLimit("public-support-day"),
          window: "day" as const,
        },
      ],
      tx,
    );
    if (!q.allowed)
      throw new ValoProblem(
        429,
        `Please retry in ${q.retryAfter} seconds. No new request was saved.`,
        undefined,
        q.retryAfter,
      );
    const { openSupportCase } = await import("../support");
    await openSupportCase(tx, "access", id, null);
    return ack(id);
  });
}
export async function customerAccount(actor: WorkspaceActor) {
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const rows = await tx
      .select()
      .from(valoSupportTickets)
      .where(
        and(
          eq(valoSupportTickets.workspaceId, actor.workspaceId),
          like(valoSupportTickets.scope, "Privacy request (%"),
        ),
      )
      .orderBy(desc(valoSupportTickets.createdAt))
      .limit(100);
    return {
      workspaceId: actor.workspaceId,
      privacyRequests: rows.map((r) => ({
        reference: `VALO-${r.id}`,
        request: r.scope,
        status: r.dispatchStatus,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  });
}
export async function requestPrivacy(actor: WorkspaceActor, email: string, raw: unknown) {
  return createPrivacyCase(actor, email, raw);
}
/**
 * An export pins a snapshot transaction for its whole run, and checks access on separate
 * short transactions so a revocation is seen at once. It therefore needs two pooled
 * connections at a time. Capping concurrent exports in each process keeps them from
 * taking the connections every other request needs. The worker runs one at a time.
 */
export const MAX_CONCURRENT_WORKSPACE_EXPORTS = 2;
let activeWorkspaceExports = 0;
export async function workspaceDataExport(
  actor: WorkspaceActor,
  sink?: (chunk: string) => Promise<void>,
  signal?: AbortSignal,
  onPage?: (section: string, rows: number) => Promise<void>,
) {
  signal?.throwIfAborted();
  if (activeWorkspaceExports >= MAX_CONCURRENT_WORKSPACE_EXPORTS)
    throw new ValoProblem(
      503,
      "Workspace data exports are busy. Nothing was changed; try again in a minute.",
      undefined,
      30,
    );
  activeWorkspaceExports++;
  try {
    return await snapshotExport(actor, sink, signal, onPage);
  } finally {
    activeWorkspaceExports--;
  }
}
async function snapshotExport(
  actor: WorkspaceActor,
  sink?: (chunk: string) => Promise<void>,
  signal?: AbortSignal,
  onPage?: (section: string, rows: number) => Promise<void>,
) {
  const currentAccess = () =>
    abortable(signal, () => db.transaction((tx) => authorizeWorkspaceRead(tx, actor)));
  await currentAccess();
  return db.transaction(
    async (tx) => {
      // Pin only source data, not authorization. Revocation is checked through
      // separate READ COMMITTED reads and never waits for this snapshot to end.
      await tx.execute(sql`set local statement_timeout='2000ms'`);
      await tx.execute(sql`set local idle_in_transaction_session_timeout='15000ms'`);
      await tx.execute(sql`select pg_current_snapshot()`);
      signal?.throwIfAborted();
      const header = {
        schemaVersion: 2,
        exportedAt: new Date().toISOString(),
        workspaceId: actor.workspaceId,
        scope:
          "Only the named application sections under data are included; this is not complete privacy fulfilment. Includes all historical application rows, linked financial event metadata, privacy case/result metadata and your own activity, but not private file bytes/storage locators. Previously prepared full workspace snapshots are deliberately not nested in new exports; their source records are exported directly. Private finance evidence/intent payloads, memberships, other people's activity, shared safety/usage/staff audits, managed identity, external processor copies and unlinked public contact intake are excluded. No ownership is inferred from a matching email.",
      };
      if (sink) await sink(JSON.stringify(header).slice(0, -1) + ',"data":{');
      const tables = {
        savedTemplates: valoSavedTemplates,
        businessRecords: valoBusinessRecords,
        profileVersions: valoProfileVersions,
        documents: valoDocuments,
        documentRevisions: valoDocumentRevisions,
        assessments: valoAssessments,
        tasks: valoTasks,
        reminderPreferences: valoReminderPreferences,
        reminderDeliveries: valoReminderOutbox,
        supportRequests: valoSupportTickets,
        aiDrafts: valoAIDrafts,
        orders: valoOrders,
        entitlements: valoEntitlements,
        purchaseMessages: valoPurchaseOutbox,
        refundRequests: valoRefundRequests,
        paymentReconciliations: valoPaymentReconciliations,
        privacyInformation: valoPrivacyMessages,
        disputeInformation: valoDisputeInformation,
        refundHistory: valoRefundTransitions,
        disputes: valoPaymentDisputes,
        disputeHistory: valoDisputeTransitions,
        consentChanges: valoConsentChanges,
        correctionNotices: valoCorrectionNotices,
      };
      const data: Record<string, unknown> = {};
      let bytes = 0;
      let sections = 0;
      const counts: Record<string, number> = {};
      // With a sink, each section is read a page at a time. Without one, it is read at once, one row past
      // what a download may hold, so that a section too large is refused rather than cut short.
      const pageSize = sink ? 500 : 5001;
      // The rows of a section that are this workspace's, past the cursor when there is one. A section's
      // further conditions come after the workspace's and before the cursor's.
      const ownRows = (
        table: { workspaceId: AnyPgColumn; id: AnyPgColumn },
        cursor: string | null,
        ...also: SQL[]
      ) => and(eq(table.workspaceId, actor.workspaceId), ...also, ...(cursor ? [gt(table.id, cursor)] : []));
      const collect = async <T extends Record<string, unknown>>(
        name: string,
        query: (cursor: string | null) => PromiseLike<T[]>,
        cursorOf: (row: T) => string | null = (row) => (typeof row.id === "string" ? row.id : null),
        format: (row: T) => Record<string, unknown> = (row) => row,
      ) => {
        signal?.throwIfAborted();
        if (!sink) {
          append(name, (await query(null)).map(format));
          return;
        }
        await sink((sections++ ? "," : "") + JSON.stringify(name) + ":[");
        let cursor: string | null = null,
          first = true;
        for (;;) {
          signal?.throwIfAborted();
          await currentAccess();
          const rows = await query(cursor);
          signal?.throwIfAborted();
          let produced = 0;
          for (let start = 0; start < rows.length; start += 25) {
            signal?.throwIfAborted();
            const batch = rows.slice(start, start + 25);
            const serialized = batch.map((row) => JSON.stringify(format(row))).join(",");
            await sink((first ? "" : ",") + serialized);
            first = false;
            produced += batch.length;
            if (produced % 25 === 0) await yieldPreparation(undefined, { signal });
          }
          counts[name] = (counts[name] ?? 0) + rows.length;
          await abortable(signal, async () => {
            await onPage?.(name, counts[name]!);
          });
          if (rows.length < pageSize) break;
          const nextCursor = cursorOf(rows[rows.length - 1]!);
          if (nextCursor === null || nextCursor === cursor) break;
          cursor = nextCursor;
        }
        await sink("]");
      };
      const append = (name: string, rows: unknown[]) => {
        if (rows.length > 5000)
          throw new ValoProblem(
            409,
            "This workspace needs an assisted full export. Submit a privacy export request; no partial file was returned.",
          );
        bytes += Buffer.byteLength(JSON.stringify(rows));
        if (bytes > 8_000_000)
          throw new ValoProblem(
            409,
            "This workspace needs an assisted full export. Submit a privacy export request; no partial file was returned.",
          );
        data[name] = rows;
      };
      for (const [name, table] of Object.entries(tables)) {
        const hasId = "id" in table;
        await collect(name, (cursor) =>
          tx
            .select()
            .from(table)
            .where(
              hasId && cursor
                ? and(eq(table.workspaceId, actor.workspaceId), gt(table.id, cursor))
                : eq(table.workspaceId, actor.workspaceId),
            )
            .orderBy(hasId ? table.id : table.workspaceId)
            .limit(pageSize),
        );
      }
      // Each message Valo owed the workspace and what became of it (docs/architecture/messages.md). Whom it
      // was for, the sender's own reference and the dispatcher's bookkeeping stay out: a message holds no
      // words of its own, and the record it is about is exported above.
      // A database the messages migration has not reached has none to list.
      const messagesListed = await messagesReady(tx);
      await collect("messages", async (cursor) =>
        !messagesListed
          ? []
          : tx
              .select({
                id: valoMessages.id,
                kind: valoMessages.kind,
                class: valoMessages.class,
                subjectId: valoMessages.subjectId,
                status: valoMessages.status,
                reason: valoMessages.reason,
                attempts: valoMessages.attempts,
                sender: valoMessages.sender,
                acceptedAt: valoMessages.acceptedAt,
                createdAt: valoMessages.createdAt,
                updatedAt: valoMessages.updatedAt,
              })
              .from(valoMessages)
              .where(ownRows(valoMessages, cursor))
              .orderBy(valoMessages.id)
              .limit(pageSize),
      );
      // What the email service last reported about each message or reminder it took (part 3 of that
      // design): the record's id is a message's above, or a reminder delivery's. A database the delivery
      // migration has not reached has none to list.
      const deliveriesListed = await emailEventsReady(tx);
      await collect(
        "messageDeliveries",
        async (cursor) =>
          !deliveriesListed
            ? []
            : tx
                .select({
                  id: valoMessageDeliveries.id,
                  source: valoMessageDeliveries.source,
                  recordId: valoMessageDeliveries.recordId,
                  delivery: valoMessageDeliveries.delivery,
                  detail: valoMessageDeliveries.detail,
                  reportedAt: valoMessageDeliveries.reportedAt,
                  updatedAt: valoMessageDeliveries.updatedAt,
                })
                .from(valoMessageDeliveries)
                .where(ownRows(valoMessageDeliveries, cursor))
                .orderBy(valoMessageDeliveries.id)
                .limit(pageSize),
        (row) => row.id,
        ({ id: _id, ...rest }) => rest,
      );
      // The days whose notices of changes owed the workspace a message (part 7 of that design): a message of
      // the kind `notices_digest` above is about one, by its id. The notices themselves are shown on the
      // workspace's home screen, and this file does not list them. A database the notice digests migration
      // has not reached has none to list.
      const noticeDaysListed = await noticeDigestsReady(tx);
      await collect("noticeDays", async (cursor) =>
        !noticeDaysListed
          ? []
          : tx
              .select({
                id: valoNoticeDigests.id,
                day: valoNoticeDigests.day,
                createdAt: valoNoticeDigests.createdAt,
              })
              .from(valoNoticeDigests)
              .where(ownRows(valoNoticeDigests, cursor))
              .orderBy(valoNoticeDigests.id)
              .limit(pageSize),
      );
      // Payment concern text and public status/history only. Provider evidence,
      // private staff audit, receipt bytes, intent payloads and authority stay private.
      await collect("paymentConcerns", (cursor) =>
        tx
          .select({
            id: valoPaymentConcerns.id,
            orderId: valoPaymentConcerns.orderId,
            message: valoPaymentConcerns.message,
            latestReply: valoPaymentConcerns.latestReply,
            status: valoPaymentConcerns.status,
            version: valoPaymentConcerns.version,
            createdAt: valoPaymentConcerns.createdAt,
            updatedAt: valoPaymentConcerns.updatedAt,
          })
          .from(valoPaymentConcerns)
          .where(ownRows(valoPaymentConcerns, cursor))
          .orderBy(valoPaymentConcerns.id)
          .limit(pageSize),
      );
      await collect("paymentConcernMessages", (cursor) =>
        tx
          .select({
            id: valoConcernMessages.id,
            concernId: valoConcernMessages.concernId,
            body: valoConcernMessages.body,
            createdAt: valoConcernMessages.createdAt,
          })
          .from(valoConcernMessages)
          .where(ownRows(valoConcernMessages, cursor))
          .orderBy(valoConcernMessages.id)
          .limit(pageSize),
      );
      await collect("paymentConcernHistory", (cursor) =>
        tx
          .select({
            id: valoPaymentConcernEvents.id,
            orderId: valoPaymentConcernEvents.orderId,
            concernId: valoPaymentConcernEvents.concernId,
            action: valoPaymentConcernEvents.action,
            reason: valoPaymentConcernEvents.reason,
            actorType: valoPaymentConcernEvents.actorType,
            createdAt: valoPaymentConcernEvents.createdAt,
          })
          .from(valoPaymentConcernEvents)
          .where(
            ownRows(valoPaymentConcernEvents, cursor, eq(valoPaymentConcernEvents.customerVisible, true)),
          )
          .orderBy(valoPaymentConcernEvents.id)
          .limit(pageSize),
      );
      await collect("disputeIntents", (cursor) =>
        tx
          .select({
            id: valoDisputeActions.id,
            orderId: valoDisputeActions.orderId,
            disputeId: valoDisputeActions.disputeId,
            kind: valoDisputeActions.kind,
            status: valoDisputeActions.status,
            createdAt: valoDisputeActions.createdAt,
            updatedAt: valoDisputeActions.updatedAt,
          })
          .from(valoDisputeActions)
          .where(ownRows(valoDisputeActions, cursor))
          .orderBy(valoDisputeActions.id)
          .limit(pageSize),
      );
      await collect("paymentEvents", (cursor) =>
        tx
          .select()
          .from(valoPaymentEvents)
          .where(
            cursor
              ? and(ownedPaymentEvent(actor.workspaceId), gt(valoPaymentEvents.id, cursor))
              : ownedPaymentEvent(actor.workspaceId),
          )
          .orderBy(valoPaymentEvents.id)
          .limit(pageSize),
      );
      await collect("privacyRequests", (cursor) =>
        tx
          .select({
            id: valoPrivacyCases.id,
            workspaceId: valoPrivacyCases.workspaceId,
            kind: valoPrivacyCases.kind,
            message: valoPrivacyCases.message,
            status: valoPrivacyCases.status,
            steps: valoPrivacyCases.steps,
            resultScope: valoPrivacyCases.resultScope,
            preparedResultAvailable: sql<boolean>`${valoPrivacyCases.resultJson} IS NOT NULL`,
            preparedResultKind: sql<string | null>`${valoPrivacyCases.resultJson}->>'kind'`,
            correctedProfileVersionId: sql<
              string | null
            >`CASE WHEN ${valoPrivacyCases.resultJson}->>'kind'='business_profile_correction'
        THEN ${valoPrivacyCases.resultJson}->>'profileVersionId' ELSE NULL END`,
            createdAt: valoPrivacyCases.createdAt,
            updatedAt: valoPrivacyCases.updatedAt,
          })
          .from(valoPrivacyCases)
          .where(ownRows(valoPrivacyCases, cursor))
          .orderBy(valoPrivacyCases.id)
          .limit(pageSize),
      );
      // Explicit projections: never include storage locators, queue identifiers or leases.
      await collect("workspaceDataExports", (cursor) =>
        tx
          .select({
            id: valoWorkspaceExports.id,
            status: valoWorkspaceExports.status,
            version: valoWorkspaceExports.version,
            attempts: valoWorkspaceExports.attempts,
            createdAt: valoWorkspaceExports.createdAt,
            expiresAt: valoWorkspaceExports.expiresAt,
            snapshotAt: valoWorkspaceExports.snapshotAt,
            size: valoWorkspaceExports.size,
            counts: valoWorkspaceExports.counts,
            scope: valoWorkspaceExports.scope,
            errorCode: valoWorkspaceExports.errorCode,
          })
          .from(valoWorkspaceExports)
          .where(
            ownRows(valoWorkspaceExports, cursor, eq(valoWorkspaceExports.requesterId, actor.identityId)),
          )
          .orderBy(valoWorkspaceExports.id)
          .limit(pageSize),
      );
      await collect("supportCases", (cursor) =>
        tx
          .select({
            id: valoSupportCases.id,
            workspaceId: valoSupportCases.workspaceId,
            ticketId: valoSupportCases.ticketId,
            status: valoSupportCases.status,
            version: valoSupportCases.version,
            createdAt: valoSupportCases.createdAt,
            updatedAt: valoSupportCases.updatedAt,
          })
          .from(valoSupportCases)
          .where(ownRows(valoSupportCases, cursor))
          .orderBy(valoSupportCases.id)
          .limit(pageSize),
      );
      await collect("supportReplies", (cursor) =>
        tx
          .select({
            id: valoSupportMessages.id,
            workspaceId: valoSupportMessages.workspaceId,
            caseId: valoSupportMessages.caseId,
            authorKind: valoSupportMessages.authorKind,
            body: valoSupportMessages.body,
            createdAt: valoSupportMessages.createdAt,
          })
          .from(valoSupportMessages)
          .where(ownRows(valoSupportMessages, cursor, eq(valoSupportMessages.visibility, "customer")))
          .orderBy(valoSupportMessages.id)
          .limit(pageSize),
      );
      await collect("exportJobs", (cursor) =>
        tx
          .select({
            id: valoExportJobs.id,
            workspaceId: valoExportJobs.workspaceId,
            documentId: valoExportJobs.documentId,
            revisionId: valoExportJobs.revisionId,
            revision: valoExportJobs.revision,
            format: valoExportJobs.format,
            renderVersion: valoExportJobs.renderVersion,
            sourceHash: valoExportJobs.sourceHash,
            status: valoExportJobs.status,
            attempts: valoExportJobs.attempts,
            errorCode: valoExportJobs.errorCode,
            createdAt: valoExportJobs.createdAt,
            updatedAt: valoExportJobs.updatedAt,
          })
          .from(valoExportJobs)
          .where(ownRows(valoExportJobs, cursor))
          .orderBy(valoExportJobs.id)
          .limit(pageSize),
      );
      await collect("fileMetadata", (cursor) =>
        tx
          .select({
            id: valoFileAssets.id,
            workspaceId: valoFileAssets.workspaceId,
            jobId: valoFileAssets.jobId,
            checksum: valoFileAssets.checksum,
            mime: valoFileAssets.mime,
            size: valoFileAssets.size,
            retentionAt: valoFileAssets.retentionAt,
            createdAt: valoFileAssets.createdAt,
          })
          .from(valoFileAssets)
          .where(ownRows(valoFileAssets, cursor))
          .orderBy(valoFileAssets.id)
          .limit(pageSize),
      );
      await collect("yourActivity", (cursor) =>
        tx
          .select()
          .from(valoEvents)
          .where(ownRows(valoEvents, cursor, eq(valoEvents.actorId, actor.identityId)))
          .orderBy(valoEvents.id)
          .limit(pageSize),
      );
      signal?.throwIfAborted();
      await currentAccess();
      if (sink) await sink('},"counts":' + JSON.stringify(counts) + ',"complete":true}');
      return { ...header, data, counts };
    },
    { isolationLevel: "repeatable read" },
  );
}
