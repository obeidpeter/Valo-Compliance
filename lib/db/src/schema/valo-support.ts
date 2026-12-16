import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  uniqueIndex,
  integer,
  index,
  check,
  foreignKey,
  date,
} from "drizzle-orm/pg-core";
import { supportCaseRowPolicy, workspaceRowPolicy, serviceRowPolicy } from "./valo-workspace-scope";
import { sql } from "drizzle-orm";
import { createInsertSchema } from "drizzle-zod";
import { valoWorkspaces } from "./valo-workspaces";
import { valoAccessSupport } from "./valo-customer-access";
import { valoManualHolds } from "./valo-manual-library";

export const valoSupportTickets = pgTable(
  "valo_support_tickets",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => valoWorkspaces.id),
    category: text("category").notNull(),
    scope: text("scope").notNull(),
    contactEmail: text("contact_email").notNull(),
    sharingConsent: boolean("sharing_consent").notNull(),
    consentVersion: text("consent_version").notNull(),
    dispatchStatus: text("dispatch_status", { enum: ["awaiting_staff"] })
      .notNull()
      .default("awaiting_staff"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valo_support_ticket_workspace").on(t.id, t.workspaceId),
    workspaceRowPolicy(t.workspaceId),
    serviceRowPolicy(),
  ],
);
export const insertValoTicketSchema = createInsertSchema(valoSupportTickets);
export type ValoTicket = typeof valoSupportTickets.$inferSelect;

export const valoSupportCases = pgTable(
  "valo_support_cases",
  {
    id: uuid("id").primaryKey(),
    sourceKind: text("source_kind", { enum: ["workspace", "access"] }).notNull(),
    ticketId: uuid("ticket_id")
      .references(() => valoSupportTickets.id, { onDelete: "cascade" })
      .unique(),
    accessId: uuid("access_id")
      .references(() => valoAccessSupport.id, { onDelete: "cascade" })
      .unique(),
    workspaceId: uuid("workspace_id").references(() => valoWorkspaces.id),
    status: text("status", { enum: ["open", "in_progress", "awaiting_customer", "resolved"] })
      .notNull()
      .default("open"),
    assignedTo: text("assigned_to"),
    version: integer("version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("valo_support_case_queue").on(t.status, t.updatedAt),
    index("valo_support_case_workspace_updated_idx").on(t.workspaceId, t.updatedAt),
    foreignKey({
      name: "valo_support_case_workspace",
      columns: [t.ticketId, t.workspaceId],
      foreignColumns: [valoSupportTickets.id, valoSupportTickets.workspaceId],
    }).onDelete("cascade"),
    check("valo_support_cases_source_kind_check", sql`${t.sourceKind} IN ('workspace','access')`),
    check(
      "valo_support_cases_status_check",
      sql`${t.status} IN ('open','in_progress','awaiting_customer','resolved')`,
    ),
    check("valo_support_cases_version_check", sql`${t.version} > 0`),
    check(
      "valo_support_case_source",
      sql`(${t.sourceKind}='workspace' AND ${t.ticketId} IS NOT NULL AND ${t.accessId} IS NULL AND ${t.workspaceId} IS NOT NULL)
    OR (${t.sourceKind}='access' AND ${t.accessId} IS NOT NULL AND ${t.ticketId} IS NULL AND ${t.workspaceId} IS NULL)`,
    ),
    workspaceRowPolicy(t.workspaceId),
    serviceRowPolicy(),
  ],
);
export const valoSupportMessages = pgTable(
  "valo_support_messages",
  {
    id: uuid("id").primaryKey(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => valoSupportCases.id, { onDelete: "cascade" }),
    workspaceId: uuid("workspace_id").references(() => valoWorkspaces.id),
    authorId: text("author_id").notNull(),
    authorKind: text("author_kind", { enum: ["customer", "staff"] }).notNull(),
    visibility: text("visibility", { enum: ["customer", "internal"] }).notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("valo_support_message_case").on(t.caseId, t.createdAt),
    index("valo_support_message_workspace_visibility_idx").on(t.workspaceId, t.visibility, t.id),
    check("valo_support_message_body", sql`char_length(${t.body}) BETWEEN 8 AND 4000`),
    check("valo_support_messages_author_kind_check", sql`${t.authorKind} IN ('customer','staff')`),
    check("valo_support_messages_visibility_check", sql`${t.visibility} IN ('customer','internal')`),
    workspaceRowPolicy(t.workspaceId),
    serviceRowPolicy(),
  ],
);
export const valoSupportActions = pgTable(
  "valo_support_actions",
  {
    id: uuid("id").primaryKey(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => valoSupportCases.id, { onDelete: "cascade" }),
    idempotencyKey: uuid("idempotency_key").notNull(),
    actorId: text("actor_id").notNull(),
    payloadHash: text("payload_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valo_support_action_request").on(t.caseId, t.actorId, t.idempotencyKey),
    supportCaseRowPolicy(t.caseId),
    serviceRowPolicy(),
  ],
);
export const valoSupportEvents = pgTable(
  "valo_support_events",
  {
    id: uuid("id").primaryKey(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => valoSupportCases.id, { onDelete: "cascade" }),
    actorId: text("actor_id").notNull(),
    action: text("action").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [supportCaseRowPolicy(t.caseId), serviceRowPolicy()],
);
export const valoSupportEscalations = pgTable(
  "valo_support_escalations",
  {
    id: uuid("id").primaryKey(),
    caseId: uuid("case_id")
      .notNull()
      .references(() => valoSupportCases.id, { onDelete: "cascade" }),
    // A reviewed content version, a rule release, or a staff-library edition
    // (docs/architecture/library-holds.md, slice 3).
    targetKind: text("target_kind", { enum: ["content", "rule", "library"] }).notNull(),
    targetId: uuid("target_id").notNull(),
    targetHash: text("target_hash").notNull(),
    targetVersion: integer("target_version").notNull(),
    reason: text("reason").notNull(),
    status: text("status", { enum: ["queued", "acknowledged", "resolved"] })
      .notNull()
      .default("queued"),
    sourceImpactId: uuid("source_impact_id"),
    /** The staff-library hold that "Hold and reassess" placed, or found already placed, for a library
     * edition's escalation. Set once, to a hold on that edition. */
    libraryHoldId: uuid("library_hold_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("valo_support_escalation_queue").on(t.status, t.createdAt),
    check("valo_support_escalations_target_kind_check", sql`${t.targetKind} IN ('content','rule','library')`),
    check("valo_support_escalations_target_version_check", sql`${t.targetVersion} > 0`),
    check("valo_support_escalations_reason_check", sql`char_length(${t.reason}) BETWEEN 8 AND 4000`),
    check("valo_support_escalations_status_check", sql`${t.status} IN ('queued','acknowledged','resolved')`),
    // A library edition is held in the staff library; a reviewed version or a rule release through the
    // source controls.
    check(
      "valo_support_escalation_hold_kind",
      sql`(${t.libraryHoldId} IS NULL OR ${t.targetKind} = 'library') AND (${t.sourceImpactId} IS NULL OR ${t.targetKind} <> 'library')`,
    ),
    foreignKey({
      name: "valo_support_escalation_library_hold_fk",
      columns: [t.libraryHoldId],
      foreignColumns: [valoManualHolds.id],
    }),
    supportCaseRowPolicy(t.caseId),
    serviceRowPolicy(),
  ],
);
/**
 * The emails support sends that belong to no workspace (docs/architecture/messages.md, part 6). Each row is
 * one email of one kind:
 * - `access_reply`: a reply by email to someone who could not sign in, to the address they typed, which
 *   nobody has verified. It names its case and the staff message whose words it carries (`case_id`,
 *   `support_message_id`), and keeps none of the words and no address: the dispatcher reads the address
 *   from the request as it sends.
 * - `support_digest`: the daily message to one member of support staff (`recipient_identity_id`) for one
 *   Lagos day (`day`), counting the enquiries waiting. It names no case and keeps no count: the dispatcher
 *   counts as it sends.
 *
 * The table is made for both kinds at once, so that no later migration has to drop one of its checks.
 *
 * - `status`: `queued`, then `sending` while one attempt holds its lease, then `accepted` once a sender took
 *   it. `held` waits for something that stops it now, such as the pause; `failed` and `cancelled` end it.
 *   An accepted email is never called delivered.
 * - `delivery`: what the email service last reported about an accepted email, with its detail and when it
 *   happened.
 *
 * Customer requests never read it: a request from someone who cannot sign in belongs to no workspace.
 */
export const valoSupportEmails = pgTable(
  "valo_support_emails",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind").notNull(),
    caseId: uuid("case_id").references(() => valoSupportCases.id, { onDelete: "cascade" }),
    supportMessageId: uuid("support_message_id")
      .unique()
      .references(() => valoSupportMessages.id, { onDelete: "cascade" }),
    recipientIdentityId: text("recipient_identity_id"),
    day: date("day", { mode: "string" }),
    status: text("status").notNull().default("queued"),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    sender: text("sender"),
    providerMessageId: text("provider_message_id"),
    leaseToken: uuid("lease_token"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    delivery: text("delivery"),
    deliveryDetail: text("delivery_detail"),
    deliveryReportedAt: timestamp("delivery_reported_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("valo_support_email_dispatch_idx").on(t.status, t.nextAttemptAt),
    index("valo_support_email_case_idx").on(t.caseId, t.createdAt),
    // A delivery report names an email by the provider's reference alone.
    index("valo_support_email_provider_idx").on(t.providerMessageId),
    // One daily message to each member of support staff for a day, however many workers owe it.
    uniqueIndex("valo_support_email_digest_day")
      .on(t.recipientIdentityId, t.day)
      .where(sql`${t.kind} = 'support_digest'`),
    check(
      "valo_support_email_shape",
      sql`(
          (${t.kind} = 'access_reply' AND ${t.caseId} IS NOT NULL AND ${t.supportMessageId} IS NOT NULL
            AND ${t.recipientIdentityId} IS NULL AND ${t.day} IS NULL)
          OR (${t.kind} = 'support_digest' AND ${t.caseId} IS NULL AND ${t.supportMessageId} IS NULL
            AND ${t.recipientIdentityId} IS NOT NULL
            AND length(${t.recipientIdentityId}) BETWEEN 1 AND 200 AND ${t.day} IS NOT NULL)
        )
        AND ${t.status} IN ('queued', 'sending', 'held', 'accepted', 'failed', 'cancelled')
        AND (${t.reason} IS NULL OR ${t.reason} ~ '^[A-Z][A-Z0-9_]{2,63}$')
        AND ${t.attempts} BETWEEN 0 AND 5
        AND (${t.sender} IS NULL OR ${t.sender} ~ '^[a-z][a-z0-9-]{1,39}$')
        AND (${t.providerMessageId} IS NULL OR length(${t.providerMessageId}) BETWEEN 1 AND 200)
        AND (${t.delivery} IS NULL OR ${t.delivery} IN ('delivered', 'delayed', 'bounced', 'complained', 'undelivered'))
        AND (${t.deliveryDetail} IS NULL OR ${t.deliveryDetail} ~ '^[A-Z][A-Z0-9_]{2,63}$')`,
    ),
    check(
      "valo_support_email_state",
      sql`(${t.status} = 'sending') = (${t.leaseToken} IS NOT NULL AND ${t.leaseUntil} IS NOT NULL)
        AND (${t.status} <> 'sending' OR ${t.attempts} >= 1)
        AND (${t.status} <> 'accepted' OR (${t.sender} IS NOT NULL AND ${t.providerMessageId} IS NOT NULL
          AND ${t.acceptedAt} IS NOT NULL))
        AND (${t.acceptedAt} IS NULL OR ${t.status} = 'accepted')
        AND (${t.attempts} = 0) = (${t.firstAttemptAt} IS NULL)
        AND (${t.attempts} = 0) = (${t.lastAttemptAt} IS NULL)
        AND (${t.delivery} IS NULL) = (${t.deliveryReportedAt} IS NULL)
        AND (${t.delivery} IS NULL OR ${t.status} = 'accepted')
        AND (${t.deliveryDetail} IS NULL OR ${t.delivery} IS NOT NULL)`,
    ),
    supportCaseRowPolicy(t.caseId),
    serviceRowPolicy(),
  ],
);
export type ValoSupportEmail = typeof valoSupportEmails.$inferSelect;
