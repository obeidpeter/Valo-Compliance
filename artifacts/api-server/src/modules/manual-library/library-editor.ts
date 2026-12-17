import { and, desc, eq, ilike, inArray, isNull, sql } from "drizzle-orm";
import { HoldManualLibraryEntryBody, RecordManualLibraryReviewBody } from "@workspace/api-zod";
import type { SourceStaffActor } from "../sources";
import { ValoProblem } from "../../platform/valo-problem";
import { assertCapability, type Capability } from "../../platform/profile-capabilities";
import { postgresError } from "../../platform/postgres-errors";
import {
  type Revision,
  type RevisionMeta,
  type Tx,
  conflict,
  escapeLikePattern,
  isManualTemplate,
  metadataColumns,
  missing,
  sectors,
} from "./library-rows";
import { formTextFit } from "./entry-checks";
import { previousRelease, reviewDates } from "./library-currency";
import { holdRecord, holdsReady, openHold } from "./library-holds";

function summary(row: RevisionMeta) {
  return {
    itemId: row.itemId,
    title: row.title,
    version: row.version,
    kind: row.kind,
    state: row.state,
    industry: row.industry,
  };
}
/**
 * Whom a withdrawal of a template's published edition would tell: the workspaces that bought the template
 * and those that made documents from the edition, from the rows its notices are written from
 * (docs/architecture/library-holds.md, slice 1). Null on a database the manual reach migration has not
 * reached, where the screen shows no counts.
 */
async function editionReach(tx: Tx, edition: string) {
  const [found] = (
    await tx.execute<{ present: boolean }>(
      sql`select to_regprocedure('public.valo_manual_edition_reach(uuid)') is not null as present`,
    )
  ).rows;
  if (!found?.present) return null;
  const [reach] = (
    await tx.execute<{ workspaces: number; bought: number; documentWorkspaces: number; documents: number }>(
      sql`select count(*)::int as workspaces, (count(*) filter (where r.held))::int as bought,
                 (count(*) filter (where r.documents > 0))::int as "documentWorkspaces",
                 coalesce(sum(r.documents), 0)::int as documents
            from public.valo_manual_edition_reach(${edition}::uuid) r`,
    )
  ).rows;
  return reach ?? null;
}
/** How many workspaces a template edition's withdrawal told: its notices, which are the record of it. */
async function withdrawalTold(tx: Tx, edition: string) {
  const { valoEditionNotices: n } = await import("@workspace/db");
  const [told] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(n)
    .where(and(eq(n.route, "library"), eq(n.edition, edition), eq(n.kind, "withdrawn")));
  return told?.count ?? 0;
}
export async function detail(tx: Tx, row: RevisionMeta) {
  const { valoManualLibrary: t } = await import("@workspace/db");
  const [live] = await tx
    .select({ id: t.id, version: t.version, digest: t.digest })
    .from(t)
    .where(and(eq(t.itemId, row.itemId), eq(t.state, "published")));
  const reach =
    live && isManualTemplate(row.kind)
      ? await editionReach(tx, live.id).then((counts) => counts && { version: live.version, ...counts })
      : null;
  // The related guides by name, for the editor: each item's latest version, and whether a version of
  // it is live now.
  const related = row.relatedItems?.length
    ? await tx
        .selectDistinctOn([t.itemId], { itemId: t.itemId, title: t.title, kind: t.kind })
        .from(t)
        .where(inArray(t.itemId, row.relatedItems))
        .orderBy(t.itemId, desc(t.version))
    : [];
  const liveRelated = new Set(
    row.relatedItems?.length
      ? (
          await tx
            .select({ itemId: t.itemId })
            .from(t)
            .where(and(inArray(t.itemId, row.relatedItems), eq(t.state, "published")))
        ).map((entry) => entry.itemId)
      : [],
  );
  return {
    ...summary(row),
    id: row.id,
    body: row.body,
    digest: row.digest,
    fileFormat: row.fileFormat,
    formText: row.formText,
    formFit: formTextFit(row),
    purpose: row.purpose,
    needs: row.needs,
    limits: row.limits,
    relatedItems: row.relatedItems ?? [],
    relatedGuides: (row.relatedItems ?? []).map((itemId) => {
      const found = related.find((entry) => entry.itemId === itemId);
      return {
        itemId,
        title: found?.title ?? null,
        kind: found?.kind ?? null,
        live: liveRelated.has(itemId),
      };
    }),
    aiDrafted: row.aiDrafted,
    appliesTo: row.appliesTo,
    actionEvidence: row.actionEvidence,
    relatedTemplates: row.relatedTemplates ?? [],
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    publishedBy: row.publishedBy,
    live: live ? { version: live.version, digest: live.digest } : null,
    previousRelease: await previousRelease(tx, row.itemId, row.version),
    reach,
    told: row.state === "withdrawn" && isManualTemplate(row.kind) ? await withdrawalTold(tx, row.id) : null,
    hold: live && (await holdsReady(tx)) ? holdRecord(await openHold(tx, live.id)) : null,
  };
}
export async function withEditor<T>(
  actor: SourceStaffActor,
  work: (tx: Tx, assignmentId: string) => Promise<T>,
  itemId?: string,
  capability: Capability = "content-tools",
) {
  assertCapability(capability);
  const [{ db }, { requireSourceStaff }] = await Promise.all([import("@workspace/db"), import("../sources")]);
  try {
    return await db.transaction(async (tx) => {
      if (itemId) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${itemId}::text,811))`);
      const assignmentId = await requireSourceStaff(tx, actor, "content");
      return work(tx, assignmentId);
    });
  } catch (error) {
    const e = postgresError(error);
    if (e.code === "42P01" || e.code === "42703")
      throw new ValoProblem(503, "Apply the editorial library migration before using the publisher.");
    if (e.code === "23505")
      throw new ValoProblem(
        409,
        e.constraint === "valo_manual_one_intro"
          ? "This industry already has an introduction. Edit its existing entry or withdraw it first."
          : e.constraint === "valo_manual_one_pack"
            ? "This industry already has an industry pack. Edit its existing entry or withdraw it first."
            : "This revision already exists. Reopen the item.",
      );
    throw error;
  }
}
export const authorizeManualEditor = (actor: SourceStaffActor) => withEditor(actor, async () => undefined);
export type ManualLibraryListFilters = {
  page: number;
  q?: string | undefined;
  kind?: Revision["kind"] | undefined;
  state?: Revision["state"] | undefined;
  industry?: string | undefined;
  /** "due": only entries whose published version is due for review within 14 days, or overdue. */
  review?: "due" | undefined;
};
export async function listManualLibrary(
  actor: SourceStaffActor,
  pageOrFilters: number | ManualLibraryListFilters,
) {
  const filters: ManualLibraryListFilters =
    typeof pageOrFilters === "number" ? { page: pageOrFilters } : pageOrFilters;
  if (!Number.isInteger(filters.page) || filters.page < 1 || filters.page > 10000)
    throw new ValoProblem(422, "Choose a page between 1 and 10,000.");
  const q = filters.q?.trim();
  const industry = filters.industry?.trim();
  if (industry && industry !== "__general__" && !sectors.has(industry))
    throw new ValoProblem(422, "Choose a listed industry filter.");
  return withEditor(
    actor,
    async (tx, assignmentId) => {
      await tx.execute(
        sql`insert into valo_staff_access_audit(id,assignment_id,actor_id,area,object,reason) values(gen_random_uuid(),${assignmentId}::uuid,${actor.identityId},'content','manual_library:list','Read staff library list with active content role and recent MFA')`,
      );
      const { valoManualLibrary: t } = await import("@workspace/db");
      const latest = tx
        .selectDistinctOn([t.itemId], {
          itemId: t.itemId,
          version: t.version,
          title: t.title,
          kind: t.kind,
          state: t.state,
          industry: t.industry,
          createdAt: t.createdAt,
        })
        .from(t)
        .orderBy(t.itemId, desc(t.version))
        .as("latest");
      const conditions = [
        q ? ilike(latest.title, `%${escapeLikePattern(q)}%`) : undefined,
        filters.kind ? eq(latest.kind, filters.kind) : undefined,
        filters.state ? eq(latest.state, filters.state) : undefined,
        industry === "__general__"
          ? isNull(latest.industry)
          : industry
            ? eq(latest.industry, industry)
            : undefined,
        filters.review === "due"
          ? sql`exists (select from valo_manual_library released where released.item_id = ${latest.itemId}
              and released.state = 'published' and released.kind <> 'regulatory_article'
              and public.valo_manual_review_due(released.id) <= clock_timestamp() + interval '14 days')`
          : undefined,
      ];
      // A held entry is listed first (docs/architecture/library-holds.md, slice 2); a database the holds
      // migration has not reached has none. The latest version's item is named in full: in a select list
      // Drizzle names a subquery's column without its alias, which inside this nested query would mean the
      // released row's own item, and every row would read as held.
      const latestItem = sql`${sql.identifier("latest")}.${sql.identifier("item_id")}`;
      const held = (await holdsReady(tx))
        ? sql<boolean>`exists (select from valo_manual_library released
            join valo_manual_holds h on h.edition = released.id
            where released.item_id = ${latestItem} and released.state = 'published'
              and not exists (select from valo_manual_hold_lifts l where l.hold = h.id))`
        : sql<boolean>`false`;
      const items = await tx
        .select({
          itemId: latest.itemId,
          version: latest.version,
          title: latest.title,
          kind: latest.kind,
          state: latest.state,
          industry: latest.industry,
          createdAt: latest.createdAt,
          held: held.mapWith(Boolean),
        })
        .from(latest)
        .where(and(...conditions))
        .orderBy(desc(held), desc(latest.createdAt), latest.itemId)
        .offset((filters.page - 1) * 50)
        .limit(51);
      const page = items.slice(0, 50);
      const dates = await reviewDates(
        tx,
        page.map((item) => item.itemId),
      );
      return {
        items: page.map((item) => {
          const review = dates.get(item.itemId);
          return review ? { ...item, review } : item;
        }),
        hasMore: items.length > 50,
      };
    },
    undefined,
    "customer-features",
  );
}
/**
 * A Content editor records that they re-read the published version of an entry other than a regulatory
 * guide and it needs no change (docs/architecture/guidance-currency.md, slice 2). Its next review is due
 * 90 days later. The database refuses a review of any other version, or from anyone but an active Content
 * editor, and never changes one.
 */
export async function recordManualReview(actor: SourceStaffActor, itemId: string, value: unknown) {
  const input = RecordManualLibraryReviewBody.strict().parse(value);
  const note = input.note.trim();
  if (note.length < 20 || note.length > 1000)
    throw new ValoProblem(422, "Say what you re-read and why it needs no change, in 20 to 1,000 characters.");
  return withEditor(
    actor,
    async (tx) => {
      const { valoManualLibrary: t, valoManualReviews } = await import("@workspace/db");
      const [published] = await tx
        .select({ id: t.id, version: t.version, digest: t.digest, kind: t.kind })
        .from(t)
        .where(and(eq(t.itemId, itemId), eq(t.state, "published")));
      if (!published) throw new ValoProblem(404, "This entry has no published version to review.");
      if (published.kind === "regulatory_article")
        throw new ValoProblem(
          409,
          "A regulatory guide is kept current by its daily source check and the owner's sign-off, not by a review here.",
        );
      if (published.version !== input.version || published.digest !== input.digest) throw conflict();
      await tx
        .insert(valoManualReviews)
        .values({ edition: published.id, reviewedBy: actor.identityId, note });
      const review = (await reviewDates(tx, [itemId])).get(itemId);
      if (!review) throw new ValoProblem(503, "Apply the reviews migration before recording a review.");
      return review;
    },
    itemId,
  );
}
/**
 * A Content editor holds the published version of an entry short of a withdrawal, or lifts its hold, with
 * why (docs/architecture/library-holds.md, slice 2). A held version leaves new use as an overdue one does,
 * while what customers have stays, and they are not told. The database refuses a hold of any other
 * version, a second hold, and a hold or lifting from anyone but an active Content editor, and never
 * changes either record. Only the development owner lifts a regulatory guide's hold, from the owner's
 * panel.
 */
export async function holdManualEntry(actor: SourceStaffActor, itemId: string, value: unknown) {
  const input = HoldManualLibraryEntryBody.strict().parse(value);
  const reason = input.reason.trim();
  if (reason.length < 20 || reason.length > 1000)
    throw new ValoProblem(
      422,
      input.action === "hold"
        ? "Say why this version is held, in 20 to 1,000 characters. Staff see it; customers are not told."
        : "Say why the hold is lifted, in 20 to 1,000 characters.",
    );
  return withEditor(
    actor,
    async (tx) => {
      if (!(await holdsReady(tx)))
        throw new ValoProblem(503, "Apply the holds migration before holding a library entry.");
      const { valoManualLibrary: t, valoManualHolds, valoManualHoldLifts } = await import("@workspace/db");
      const [published] = await tx
        .select({ id: t.id, version: t.version, digest: t.digest, kind: t.kind })
        .from(t)
        .where(and(eq(t.itemId, itemId), eq(t.state, "published")));
      if (!published) throw new ValoProblem(404, "This entry has no published version to hold.");
      if (published.version !== input.version || published.digest !== input.digest) throw conflict();
      const hold = await openHold(tx, published.id);
      if (input.action === "hold") {
        if (hold) throw new ValoProblem(409, "This version is already held.");
        await tx
          .insert(valoManualHolds)
          .values({ edition: published.id, reason, placedBy: actor.identityId });
      } else {
        if (!hold) throw new ValoProblem(409, "This version is not held.");
        if (published.kind === "regulatory_article")
          throw new ValoProblem(
            403,
            "Only the owner lifts a regulatory guide's hold, from the owner's panel.",
          );
        await tx.insert(valoManualHoldLifts).values({ hold: hold.id, reason, liftedBy: actor.identityId });
      }
      return detail(tx, (await latestRevision(tx, itemId))!);
    },
    itemId,
    input.action === "hold" ? "customer-features" : "content-tools",
  );
}
export async function latestRevision(tx: Tx, itemId: string) {
  const { valoManualLibrary: t } = await import("@workspace/db");
  return (
    await tx.select(metadataColumns(t)).from(t).where(eq(t.itemId, itemId)).orderBy(desc(t.version)).limit(1)
  )[0];
}
export async function getManualRevision(actor: SourceStaffActor, itemId: string) {
  return withEditor(
    actor,
    async (tx, assignmentId) => {
      await tx.execute(
        sql`insert into valo_staff_access_audit(id,assignment_id,actor_id,area,object,reason) values(gen_random_uuid(),${assignmentId}::uuid,${actor.identityId},'content',${`manual_library:${itemId}`},'Read staff library item with active content role and recent MFA')`,
      );
      const row = await latestRevision(tx, itemId);
      if (!row) throw missing();
      return detail(tx, row);
    },
    itemId,
    "customer-features",
  );
}
