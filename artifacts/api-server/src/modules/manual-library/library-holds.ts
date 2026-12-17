import { and, eq, ilike, inArray, sql } from "drizzle-orm";
import { ValoProblem } from "../../platform/valo-problem";
import { assertCapability } from "../../platform/profile-capabilities";
import type { Tx } from "./library-rows";

/**
 * Whether the holds migration has reached this database (docs/architecture/library-holds.md, slice 2).
 * Until it has, nothing is held, the screens show no holds, and placing one is refused.
 */
export async function holdsReady(tx: Pick<Tx, "execute">) {
  const [found] = (
    await tx.execute<{ present: boolean }>(
      sql`select to_regprocedure('public.valo_manual_edition_held(uuid)') is not null as present`,
    )
  ).rows;
  return found?.present === true;
}
/** The hold on a library edition while it is not lifted. */
export async function openHold(tx: Pick<Tx, "select">, edition: string) {
  const { valoManualHolds: h, valoManualHoldLifts: l } = await import("@workspace/db");
  const [hold] = await tx
    .select({
      id: h.id,
      reason: h.reason,
      placedBy: h.placedBy,
      placedAt: h.placedAt,
      workspaces: h.workspaces,
    })
    .from(h)
    .where(and(eq(h.edition, edition), sql`not exists (select from ${l} where ${l.hold} = ${h.id})`))
    .limit(1);
  return hold ?? null;
}
/** Batched open-hold lookup for multiple published library editions in a single query. */
export async function openHolds(tx: Pick<Tx, "select">, editions: readonly string[]) {
  const byEdition = new Map<string, Awaited<ReturnType<typeof openHold>>>();
  if (!editions.length) return byEdition;
  const { valoManualHolds: h, valoManualHoldLifts: l } = await import("@workspace/db");
  const rows = await tx
    .select({
      edition: h.edition,
      id: h.id,
      reason: h.reason,
      placedBy: h.placedBy,
      placedAt: h.placedAt,
      workspaces: h.workspaces,
    })
    .from(h)
    .where(
      and(inArray(h.edition, [...editions]), sql`not exists (select from ${l} where ${l.hold} = ${h.id})`),
    );
  for (const row of rows) {
    if (!byEdition.has(row.edition)) {
      byEdition.set(row.edition, {
        id: row.id,
        reason: row.reason,
        placedBy: row.placedBy,
        placedAt: row.placedAt,
        workspaces: row.workspaces,
      });
    }
  }
  return byEdition;
}
/**
 * The published library versions a support referral can point at, whose titles contain the words
 * (docs/architecture/library-holds.md, slice 3): up to 20, by title, each with only its title, kind and
 * version. Read in the caller's transaction, which has checked the support role.
 */
export async function referableLibraryEntries(tx: Pick<Tx, "select">, words: string) {
  const { valoManualLibrary: t } = await import("@workspace/db");
  const pattern = `%${words.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return tx
    .select({ editionId: t.id, title: t.title, kind: t.kind, version: t.version })
    .from(t)
    .where(and(eq(t.state, "published"), ilike(t.title, pattern)))
    .orderBy(t.title, t.id)
    .limit(20);
}
/** The library version a referral points at, kept from changing state until the caller's transaction
 * ends, or undefined when there is none. */
export async function referredLibraryEdition(tx: Pick<Tx, "select">, edition: string) {
  const { valoManualLibrary: t } = await import("@workspace/db");
  const [row] = await tx
    .select({ title: t.title, state: t.state, digest: t.digest, version: t.version })
    .from(t)
    .where(eq(t.id, edition))
    .for("share");
  return row;
}
/**
 * Holds the exact library version a support referral points at, in the caller's transaction, so that its
 * editors reassess it (docs/architecture/library-holds.md, slice 3). It is slice 2's hold, placed by the
 * Content editor who triages the referral, with a reason that names the support request and copies none
 * of its text. A version already held keeps that hold, which the referral then points at. Refused when the
 * version is not the one referred, or no longer published.
 */
export async function holdForReferral(
  tx: Tx,
  referral: { edition: string; digest: string; version: number; reason: string; placedBy: string },
) {
  assertCapability("customer-features");
  if (!(await holdsReady(tx)))
    throw new ValoProblem(503, "Apply the holds migration before holding a library entry.");
  const { valoManualLibrary: t, valoManualHolds } = await import("@workspace/db");
  const changed = () =>
    new ValoProblem(409, "The exact referred version changed. Prepare a fresh escalation.");
  const [entry] = await tx.select({ itemId: t.itemId }).from(t).where(eq(t.id, referral.edition));
  if (!entry) throw changed();
  // The entry's own lock, which its editors and its hold's guard take, before its state is read.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${entry.itemId}::text,811))`);
  const [now] = await tx
    .select({ state: t.state, digest: t.digest, version: t.version })
    .from(t)
    .where(eq(t.id, referral.edition));
  if (!now || now.digest !== referral.digest || now.version !== referral.version) throw changed();
  if (now.state !== "published")
    throw new ValoProblem(
      409,
      "The referred library version is no longer published, so it cannot be held. Refer its current version if the problem remains.",
    );
  const open = await openHold(tx, referral.edition);
  if (open) return { holdId: open.id, placed: false };
  const [placed] = await tx
    .insert(valoManualHolds)
    .values({ edition: referral.edition, reason: referral.reason, placedBy: referral.placedBy })
    .returning({ id: valoManualHolds.id });
  return { holdId: placed!.id, placed: true };
}
/** A hold as the staff screens show it. */
export const holdRecord = (hold: Awaited<ReturnType<typeof openHold>>) =>
  hold && {
    reason: hold.reason,
    placedBy: hold.placedBy,
    placedAt: hold.placedAt.toISOString(),
    workspaces: hold.workspaces,
  };
