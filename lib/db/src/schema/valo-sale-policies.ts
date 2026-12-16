import { pgTable, uuid, text, timestamp, uniqueIndex, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * PAY-008 (docs/architecture/live-payments.md, slice 2c): Valo's own sale policies, of which today there is one,
 * its refund policy. Each version is the words the owner approved, with their SHA-256, which the table checks
 * against the words, and the approval's reference, from a moment on. A version never changes in place: the next
 * one is its own row, and the open one closes when it starts, once (migration sale_policy_guards). A version is
 * never removed, and a label is never used twice. A label never starts with `test-`, as the test refund
 * policy's own does, so a refund request's version always says which policy it was asked under.
 */
export const valoSalePolicies = pgTable(
  "valo_sale_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    policy: text("policy").notNull(),
    version: text("version").notNull(),
    words: text("words").notNull(),
    wordsSha256: text("words_sha256").notNull(),
    approvalReference: text("approval_reference").notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).notNull(),
    effectiveTo: timestamp("effective_to", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // At most one version of a policy has no end: the one in effect, or the one scheduled last.
    uniqueIndex("valo_sale_policies_open_unique")
      .on(t.policy)
      .where(sql`${t.effectiveTo} IS NULL`),
    uniqueIndex("valo_sale_policies_version_unique").on(t.policy, t.version),
    check("valo_sale_policies_policy_check", sql`${t.policy} IN ('refunds', 'dispute')`),
    check(
      "valo_sale_policies_version_check",
      sql`${t.version} ~ '^[a-z0-9][a-z0-9.-]{1,62}$' AND ${t.version} !~ '^test-' AND ${t.version} <> 'legacy-unconfirmed'`,
    ),
    check("valo_sale_policies_words_check", sql`length(${t.words}) BETWEEN 20 AND 20000`),
    check(
      "valo_sale_policies_words_sha256_check",
      sql`${t.wordsSha256} = encode(sha256(convert_to(${t.words}, 'UTF8')), 'hex')`,
    ),
    check("valo_sale_policies_approval_reference_check", sql`length(${t.approvalReference}) > 0`),
    check("valo_sale_policies_check", sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} > ${t.effectiveFrom}`),
  ],
);
