import {
  pgTable,
  uuid,
  text,
  integer,
  smallint,
  bigint,
  date,
  timestamp,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * Decision 0021: the standing daily allowance for customers' drafting. One row for each time a customer's
 * own request asks the drafting assistant's model, with the most that attempt can cost and, once its
 * receipt arrives, what it cost, so that each UTC day's spending can be read whole. Only the functions
 * of migration drafting_allowance_functions write it; a customer request may call them and has no other
 * privilege on the table. A row names no workspace: its draft is an opaque identifier that the functions
 * check against the caller's workspace, so erasing a workspace leaves each day's spending as it was. Its
 * setting is the commercial setting the functions read when they reserved it, which is never removed; it
 * has no foreign key, which would let PostgreSQL refuse the settings table's truncation before its guard
 * could.
 */
export const valoDraftingAttempts = pgTable(
  "valo_drafting_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draftId: uuid("draft_id").notNull(),
    attempt: smallint("attempt").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    inputBound: integer("input_bound").notNull(),
    reservedNano: bigint("reserved_nano", { mode: "number" }).notNull(),
    chargedNano: bigint("charged_nano", { mode: "number" }),
    status: text("status").notNull(),
    settingId: uuid("setting_id").notNull(),
    responseId: text("response_id"),
    model: text("model"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("valo_drafting_attempts_draft_attempt_unique").on(t.draftId, t.attempt),
    uniqueIndex("valo_drafting_attempts_response_unique").on(t.responseId),
    index("valo_drafting_attempts_day_idx").on(t.day, t.status),
    check("valo_drafting_attempts_attempt_check", sql`${t.attempt} IN (1, 2)`),
    check(
      "valo_drafting_attempts_status_check",
      sql`${t.status} IN ('dispatched', 'settled', 'unknown', 'exceeded')`,
    ),
    // The input is counted as at least 4,096 tokens and never more than the model's whole context.
    check("valo_drafting_attempts_input_bound_check", sql`${t.inputBound} BETWEEN 4096 AND 400000`),
    check("valo_drafting_attempts_reserved_check", sql`${t.reservedNano} > 0`),
    // A settled or exceeded attempt has its receipt, and only they have one; a settled one cost no more
    // than it reserved.
    check(
      "valo_drafting_attempts_receipt_check",
      sql`(${t.status} IN ('settled', 'exceeded')) = (${t.chargedNano} IS NOT NULL AND ${t.responseId} IS NOT NULL AND ${t.inputTokens} IS NOT NULL AND ${t.outputTokens} IS NOT NULL AND ${t.model} IS NOT NULL)`,
    ),
    check(
      "valo_drafting_attempts_settled_check",
      sql`${t.status} <> 'settled' OR ${t.chargedNano} <= ${t.reservedNano}`,
    ),
    check(
      "valo_drafting_attempts_finished_check",
      sql`(${t.status} = 'dispatched') = (${t.finishedAt} IS NULL)`,
    ),
  ],
);
