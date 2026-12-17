import { sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";
import { oneLine } from "../commercial-settings";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The checks that the owner's prices, bundles and refund policy share (docs/architecture/commercial-settings.md,
 * slices 1 and 4b; docs/architecture/live-payments.md, slice 2c): a version is recorded only with the owner's
 * approval of exactly its terms, and never starts in the past. A setting's value is checked the same way in
 * `commercial-settings`, which cannot import commerce. Internal to commerce: its index does not re-export this
 * file, and the file loads no database client.
 */

/** A licence version: letters, digits, dots, dashes or underscores, such as the caller's example. */
export function licenceVersionOf(given: string | undefined, example: string) {
  const licenceVersion = given ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(licenceVersion))
    throw new ValoProblem(
      422,
      `Give a licence version of letters, digits, dots, dashes or underscores, such as ${example}.`,
    );
  return licenceVersion;
}

/** A tax treatment, trimmed, on one line in 3 to 300 characters. */
export function taxTreatmentOf(given: string | undefined) {
  const taxTreatment = (given ?? "").trim();
  if (!oneLine(taxTreatment, 3, 300))
    throw new ValoProblem(422, "Give the tax treatment on one line, in 3 to 300 characters.");
  return taxTreatment;
}

/**
 * The owner's approval of exactly these terms, checked before anything is read or written: its confirmation
 * is the terms' checksum, and who approved them and where the approval is written are each on one line.
 * `unnamed` is the caller's refusal when no one is named. Returns the approval's reference as a recording
 * keeps it.
 */
export function approvedTermsReference(
  approval: { approvedBy: string; reference: string; confirm: string },
  checksum: string,
  unnamed: string,
) {
  if (approval.confirm !== checksum)
    throw new ValoProblem(
      409,
      "The confirmation is not the checksum of these terms. Preview them again and confirm that.",
    );
  const approvedBy = approval.approvedBy.trim(),
    reference = approval.reference.trim();
  if (!oneLine(approvedBy, 2, 120)) throw new ValoProblem(422, unnamed);
  if (!oneLine(reference, 3, 160))
    throw new ValoProblem(422, "Say where the approval is written, on one line.");
  return `${reference} (approved by ${approvedBy})`;
}

/**
 * When a version starts, in the caller's transaction: `from` is the time it starts, the transaction's own
 * now() for a start of "now", and `start` is what it is recorded with. A start in the past is refused with
 * the caller's `past`.
 */
export async function startIn(tx: Pick<Tx, "execute">, from: string, past: string) {
  const { rows } = await tx.execute<{ now: Date | string }>(sql`select now() as now`);
  const now = new Date(rows[0]!.now);
  const at = from === "now" ? now : new Date(from);
  if (+at < +now) throw new ValoProblem(409, past);
  // A version that starts now starts at the transaction's own time, as the database holds it: a copy read
  // back keeps only milliseconds, and closing a version a fraction before now() is refused.
  return { from: at, start: from === "now" ? sql`now()` : at };
}
