import { type Column, and, desc, eq, isNotNull, lt, sql } from "drizzle-orm";
import { ValoProblem } from "../../platform/valo-problem";
import { postgresError } from "../../platform/postgres-errors";
import type { Tx } from "./library-rows";

/**
 * The latest earlier version of an entry that was released, or null. A release of a later version then
 * says what changed, and the database releases it only with that note
 * (docs/architecture/guidance-currency.md, slice 3, CMP-005).
 */
export async function previousRelease(tx: Pick<Tx, "select">, itemId: string, version: number) {
  const { valoManualLibrary: t } = await import("@workspace/db");
  const [row] = await tx
    .select({ version: t.version })
    .from(t)
    .where(and(eq(t.itemId, itemId), lt(t.version, version), isNotNull(t.publishedAt)))
    .orderBy(desc(t.version))
    .limit(1);
  return row?.version ?? null;
}
/**
 * Records what changed in a version about to be released, in the transaction that releases it, when the
 * version follows an earlier release. Such a release needs the note, and a first release takes none.
 */
export async function recordChange(
  tx: Tx,
  edition: { id: string; itemId: string; version: number },
  given: string | undefined,
  recordedBy: string,
) {
  const previous = await previousRelease(tx, edition.itemId, edition.version);
  if (previous === null) {
    if (given !== undefined)
      throw new ValoProblem(
        422,
        "This is the entry's first release, so nothing has changed from an earlier one. Leave out what changed to publish it.",
      );
    return;
  }
  const note = given?.trim() ?? "";
  if (note.length < 20 || note.length > 1000)
    throw new ValoProblem(
      422,
      `Say what changed since version ${previous}, in 20 to 1,000 characters. Readers see it on the entry's page, and customers who hold or used a template are told it.`,
    );
  const { valoManualChanges } = await import("@workspace/db");
  await tx.insert(valoManualChanges).values({ edition: edition.id, note, recordedBy });
}
/**
 * What keeps a published version from new use, as far as this database has the migrations for it: a hold
 * placed by staff (docs/architecture/library-holds.md, slice 2) and an overdue review
 * (docs/architecture/guidance-currency.md, slice 2); then the review alone; then neither. A read outside a
 * transaction tries each in turn, falling back only when a rule's function is missing.
 */
export type InUse = "held" | "reviewed" | "none";
export async function underRules<T>(read: (rules: InUse) => Promise<T>) {
  for (const rules of ["held", "reviewed"] as const) {
    try {
      return await read(rules);
    } catch (error) {
      if (postgresError(error).code !== "42883") throw error;
    }
  }
  return read("none");
}
export const notHeld = (rules: InUse, edition: Column) =>
  rules === "held" ? sql`not public.valo_manual_edition_held(${edition})` : undefined;
export const notOverdue = (rules: InUse, edition: Column) =>
  rules === "none" ? undefined : sql`public.valo_manual_review_due(${edition}) > clock_timestamp()`;
/** When each listed item's published version, other than a regulatory guide's, is next due for review
 * (docs/architecture/guidance-currency.md, slice 2). A database the reviews migration has not reached has
 * no review dates, and lists none. */
export async function reviewDates(tx: Tx, itemIds: string[]) {
  if (!itemIds.length) return new Map<string, { version: number; digest: string; due: string }>();
  try {
    const { rows } = await tx.execute<{
      item_id: string;
      version: number;
      digest: string;
      due: Date | string;
    }>(
      sql`select item_id, version, digest, public.valo_manual_review_due(id) as due from valo_manual_library
        where state = 'published' and kind <> 'regulatory_article' and item_id in ${itemIds}`,
    );
    return new Map(
      rows.map((row) => [
        row.item_id,
        { version: row.version, digest: row.digest, due: new Date(row.due).toISOString() },
      ]),
    );
  } catch (error) {
    if (postgresError(error).code !== "42883") throw error;
    return new Map<string, { version: number; digest: string; due: string }>();
  }
}
