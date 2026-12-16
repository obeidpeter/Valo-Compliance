import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Valo's refund policy (docs/architecture/live-payments.md, slice 2c; PAY-008): the words the owner approves, as
 * versions of a sale policy of its own (`valo_sale_policies`), each with its label, the SHA-256 of its words, the
 * approval's reference and when it starts and ends. A live order's refund is asked for under the version in
 * effect, and approved under a recorded one. The words are the owner's to write; nothing here writes them.
 */
export const REFUND_POLICY = "refunds";

/** The label of a version: 2 to 63 small letters, digits, dots or hyphens. The test policy's own starts with `test-`. */
const LABEL = /^[a-z0-9][a-z0-9.-]{1,62}$/;

/** Control characters other than a line break or a tab, which no policy's words hold. */
// oxlint-disable-next-line eslint/no-control-regex -- refuses control characters, other than a line break or a tab, in a policy's words
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

const policyLock = sql`hashtextextended(${"sale-policy:" + REFUND_POLICY}, 0)`;

const oneLine = (value: string, min: number, max: number) =>
  value.length >= min && value.length <= max && !/[\r\n\t]/.test(value);

export type RefundPolicyTerms = {
  /** The version's label, such as refunds-2026-12. */
  version: string;
  /** The policy's words, as the owner approves them. */
  words: string;
  /** "now", or an ISO 8601 time with its offset. */
  from: string;
};

/** Whether a label could name a version of Valo's refund policy: not the test policy's, nor a request's legacy one. */
export const refundPolicyLabel = (version: string) =>
  LABEL.test(version) && !version.startsWith("test-") && version !== "legacy-unconfirmed";

/** The terms as the owner gave them, checked. Nothing is read or written. */
export function refundPolicyTerms(input: {
  version?: string | undefined;
  words?: string | undefined;
  from?: string | undefined;
}): RefundPolicyTerms {
  const version = (input.version ?? "").trim();
  if (!refundPolicyLabel(version))
    throw new ValoProblem(
      422,
      "Give the version a label of 2 to 63 small letters, digits, dots or hyphens, such as refunds-2026-12. A label never starts with test-.",
    );
  const words = (input.words ?? "").trim();
  // Counted as the database counts them, by character rather than by UTF-16 unit.
  const length = Array.from(words).length;
  if (length < 20 || length > 20_000 || CONTROL.test(words))
    throw new ValoProblem(
      422,
      "Write the refund policy's words in 20 to 20,000 characters, with no control characters but line breaks and tabs.",
    );
  const from = input.from ?? "now";
  if (
    from !== "now" &&
    !(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(from) &&
      Number.isFinite(Date.parse(from))
    )
  )
    throw new ValoProblem(
      422,
      "Give the start as now, or as a time with its offset, such as 2026-12-01T00:00:00+01:00.",
    );
  return { version, words, from };
}

/** The SHA-256 of a version's words, as the database checks it. */
export const refundPolicyWordsSha256 = (words: string) =>
  createHash("sha256").update(words, "utf8").digest("hex");

/** The checksum of exactly these terms, which recording them confirms. */
export function refundPolicyTermsId(terms: RefundPolicyTerms) {
  return createHash("sha256")
    .update(JSON.stringify(["valo-refund-policy-v1", terms.version, terms.words, terms.from]))
    .digest("hex");
}

export type RefundPolicyApproval = { approvedBy: string; reference: string; confirm: string };

/**
 * Records a version of Valo's refund policy in the caller's transaction, and closes the open version when the new
 * one starts. Refused unless `confirm` is the checksum of exactly these terms, and when the label is a version's
 * already.
 */
export async function recordRefundPolicyIn(tx: Tx, terms: RefundPolicyTerms, approval: RefundPolicyApproval) {
  if (approval.confirm !== refundPolicyTermsId(terms))
    throw new ValoProblem(
      409,
      "The confirmation is not the checksum of these terms. Preview them again and confirm that.",
    );
  const approvedBy = approval.approvedBy.trim(),
    reference = approval.reference.trim();
  if (!oneLine(approvedBy, 2, 120)) throw new ValoProblem(422, "Name who approved the policy, on one line.");
  if (!oneLine(reference, 3, 160))
    throw new ValoProblem(422, "Say where the approval is written, on one line.");
  const { valoSalePolicies: p } = await import("@workspace/db");
  await tx.execute(sql`select pg_advisory_xact_lock(${policyLock})`);
  const { rows } = await tx.execute<{ now: Date | string }>(sql`select now() as now`);
  const now = new Date(rows[0]!.now);
  const from = terms.from === "now" ? now : new Date(terms.from);
  if (+from < +now)
    throw new ValoProblem(
      409,
      "This version would start in the past. Preview it again with now or a later start.",
    );
  const [named] = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.policy, REFUND_POLICY), eq(p.version, terms.version)));
  if (named)
    throw new ValoProblem(
      409,
      "A version of the refund policy has this label already. Give the new one a label of its own.",
    );
  // A version that starts now starts at the transaction's own time, as the database holds it: a copy read back
  // keeps only milliseconds, and closing a version a fraction before now() is refused.
  const start = terms.from === "now" ? sql`now()` : from;
  const open = await tx
    .select()
    .from(p)
    .where(and(eq(p.policy, REFUND_POLICY), or(isNull(p.effectiveTo), gt(p.effectiveTo, start))))
    .orderBy(asc(p.effectiveFrom), asc(p.id))
    .for("update");
  const scheduled = open.find((version) => +version.effectiveFrom >= +from);
  if (scheduled)
    throw new ValoProblem(
      409,
      `A version of the refund policy already starts at ${scheduled.effectiveFrom.toISOString()}. Start the new one after it.`,
    );
  const ending = open.find((version) => version.effectiveTo !== null);
  if (ending)
    throw new ValoProblem(
      409,
      `The refund policy's version already ends at ${ending.effectiveTo!.toISOString()}. Start the new one then or later.`,
    );
  for (const version of open) await tx.update(p).set({ effectiveTo: start }).where(eq(p.id, version.id));
  const policyId = randomUUID();
  const [recorded] = await tx
    .insert(p)
    .values({
      id: policyId,
      policy: REFUND_POLICY,
      version: terms.version,
      words: terms.words,
      wordsSha256: refundPolicyWordsSha256(terms.words),
      approvalReference: `${reference} (approved by ${approvedBy})`,
      effectiveFrom: start,
    })
    .returning({ effectiveFrom: p.effectiveFrom });
  return {
    policyId,
    version: terms.version,
    from: recorded!.effectiveFrom,
    closed: open.map((version) => ({ policyId: version.id, version: version.version })),
  };
}

/** The refund policy's versions, the newest first, for the owner's screen. */
export async function refundPolicyVersions() {
  const { db, valoSalePolicies: p } = await import("@workspace/db");
  const rows = await db
    .select()
    .from(p)
    .where(eq(p.policy, REFUND_POLICY))
    .orderBy(desc(p.effectiveFrom), desc(p.id))
    .limit(20);
  return rows.map((row) => ({
    policyId: row.id,
    version: row.version,
    words: row.words,
    wordsSha256: row.wordsSha256,
    approvalReference: row.approvalReference,
    from: row.effectiveFrom,
    to: row.effectiveTo,
  }));
}

/**
 * The version of Valo's refund policy in effect now, in the caller's transaction, or null when none is. A customer
 * request reads it through the database function `valo_sale_policy`, the only way its scope may. With `hold`, it
 * first takes the policy's lock shared, so that a version the owner is recording waits for the caller's
 * transaction to end, or the caller for it, and the version it read stays the one in effect to its end. A refund
 * request reads it this way: its customer accepted that version, and the request records it.
 */
export async function refundPolicyInEffect(
  tx: Pick<Tx, "execute">,
  { hold = false }: { hold?: boolean } = {},
) {
  if (hold) await tx.execute(sql`select pg_advisory_xact_lock_shared(${policyLock})`);
  const { rows } = await tx.execute<{ version: string; words: string; words_sha256: string }>(
    sql`select version, words, words_sha256 from public.valo_sale_policy(${REFUND_POLICY})`,
  );
  const row = rows[0];
  return row ? { version: row.version, words: row.words, wordsSha256: row.words_sha256 } : null;
}

/** The version in effect as a customer or finance reads it, its label and its words, or null while none is. */
export async function refundPolicyWordsInEffect(tx: Pick<Tx, "execute">) {
  const policy = await refundPolicyInEffect(tx);
  return policy ? { version: policy.version, words: policy.words } : null;
}

/** Whether a version of Valo's refund policy was recorded under this label, in the caller's transaction (finance's). */
export async function refundPolicyRecorded(tx: Tx, version: string) {
  if (!refundPolicyLabel(version)) return false;
  const { valoSalePolicies: p } = await import("@workspace/db");
  const [row] = await tx
    .select({ id: p.id })
    .from(p)
    .where(and(eq(p.policy, REFUND_POLICY), eq(p.version, version)));
  return Boolean(row);
}
