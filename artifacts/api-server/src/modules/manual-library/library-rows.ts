import { getTableColumns, sql } from "drizzle-orm";
import { baselineTemplates, coveragePlan } from "@workspace/valo-core";
import type { db, valoManualLibrary } from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";

export type Revision = typeof valoManualLibrary.$inferSelect;
export type RevisionMeta = Omit<Revision, "fileBytes">;
export const isManualTemplate = (kind: Revision["kind"]) =>
  kind === "template" || kind === "premium_template";
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export const sectors = new Set(coveragePlan().industries.map((i) => i.slug));
export const missing = () => new ValoProblem(404, "This library item is unavailable.");
export const conflict = () =>
  new ValoProblem(409, "This item changed. Reopen the latest version before continuing.");
export function metadataColumns(t: typeof valoManualLibrary) {
  const { fileBytes: _bytes, ...columns } = getTableColumns(t);
  return columns;
}
/**
 * Takes a library entry's own lock until the transaction ends: the advisory lock on its item, keyed 811,
 * that the library table's guard and its holds' guards also take.
 */
export function lockLibraryEntry(tx: Pick<Tx, "execute">, itemId: string) {
  return tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${itemId}::text,811))`);
}
/** Escapes SQL LIKE wildcards so staff title searches match literal characters safely. */
export function escapeLikePattern(value: string) {
  return value.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}
/** The registered template an entry is filed as, by its title, as the access check finds it. */
export const registeredTemplate = (title: string) =>
  baselineTemplates.find((entry) => entry.title.toLowerCase() === title.toLowerCase());
