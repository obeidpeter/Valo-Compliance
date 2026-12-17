import { and, desc, eq, getTableColumns, inArray, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { allows } from "../../platform/profile-capabilities";
import { postgresError } from "../../platform/postgres-errors";
import type { Tx } from "./library-rows";
import { type InUse, notHeld, notOverdue, underRules } from "./library-currency";

/**
 * The staff library's released templates, as a workspace saves them and is suggested them
 * (docs/architecture/library-entries.md, slice 2). A customer request cannot read the editorial table,
 * so this reads them through its owner's function: what the library lists of each, and no more.
 */
export async function liveLibraryTemplates(tx: Pick<Tx, "execute">) {
  const { rows } = await tx.execute<{
    id: string;
    item_id: string;
    slug: string;
    kind: "template" | "premium_template";
    title: string;
    version: number;
    industry: string | null;
    purpose: string | null;
    summary: string;
    published_at: Date | string;
  }>(sql`select * from public.valo_live_manual_templates()`);
  return rows.map((row) => ({
    id: row.id,
    itemId: row.item_id,
    slug: row.slug,
    kind: row.kind,
    title: row.title,
    version: row.version,
    industry: row.industry,
    purpose: row.purpose,
    body: row.summary,
    publishedAt: new Date(row.published_at),
    sourceCheckedAt: null,
  }));
}
/** A released free template's text, for a workspace's copy of it (slice 3). A premium template has none
 * here: its text is in its file alone. */
export async function freeLibraryEdition(tx: Pick<Tx, "execute">, id: string) {
  const { rows } = await tx.execute<{ edition: string; version: number; title: string; body: string }>(
    sql`select edition, version, title, body from public.valo_free_library_edition(${id}::uuid)`,
  );
  return rows[0] ?? null;
}
/**
 * The published entries the public library shows, each with the change note of its published version when
 * that version followed an earlier release (docs/architecture/guidance-currency.md, slice 3). A summary
 * reads no notes.
 */
export async function releasedManualEntries(
  slugOrOptions?:
    | string
    | {
        slug?: string | undefined;
        summaryOnly?: boolean | undefined;
        includeChanges?: boolean | undefined;
        fullIntroIndustry?: string | undefined;
      },
) {
  const rows = await releasedManualRows(slugOrOptions);
  const skipChanges =
    typeof slugOrOptions === "object" &&
    slugOrOptions.summaryOnly === true &&
    slugOrOptions.includeChanges !== true;
  if (skipChanges || !rows.length) return rows.map((row) => ({ ...row, change: null as string | null }));
  const { db, valoManualChanges: c } = await import("@workspace/db");
  let notes = new Map<string, string>();
  try {
    const found = await db
      .select({ edition: c.edition, note: c.note })
      .from(c)
      .where(
        inArray(
          c.edition,
          rows.map((row) => row.id),
        ),
      );
    notes = new Map(found.map((row) => [row.edition, row.note]));
  } catch (error) {
    // A database the change notes migration has not reached keeps none.
    if (postgresError(error).code !== "42P01") throw error;
  }
  return rows.map((row) => ({ ...row, change: notes.get(row.id) ?? null }));
}
/** Existing readers may still run against the schema preceding the additive migration. */
async function releasedManualRows(
  slugOrOptions?:
    | string
    | {
        slug?: string | undefined;
        summaryOnly?: boolean | undefined;
        includeChanges?: boolean | undefined;
        fullIntroIndustry?: string | undefined;
      },
) {
  if (!allows("customer-features")) return [];
  const options = typeof slugOrOptions === "string" ? { slug: slugOrOptions } : (slugOrOptions ?? {});
  const { guidancePolicy } = await import("../publication");
  const { policy } = await guidancePolicy();
  const regulatoryEnabled =
    policy.ownerApproved &&
    policy.allowedClasses.includes("sourced_guidance") &&
    policy.jurisdictions.includes("NG");
  const { db, valoManualLibrary: t, valoManualRegulatoryChecks: c } = await import("@workspace/db");
  const {
    fileBytes: _bytes,
    createdBy: _creator,
    closedBy: _closer,
    publishedBy: _editor,
    regulatoryCheckId: _privateCheck,
    // Form text is read only by staff and, through the forms, by the customers it is for (DOC-004).
    formText: _formText,
    body: fullBody,
    ...restFields
  } = getTableColumns(t);
  const fields = {
    ...restFields,
    body: options.summaryOnly
      ? options.fullIntroIndustry
        ? sql<string>`case when ${t.kind} = 'industry_introduction' and ${t.industry} = ${options.fullIntroIndustry} then ${fullBody} else left(${fullBody}, 600) end`
        : sql<string>`left(${fullBody}, 600)`
      : fullBody,
  };
  // A regulatory guide's record, which its page shows (docs/architecture/guidance-record.md, slice 2). A
  // database the guidance record migration has not reached has none of its columns, and reads the rest.
  const {
    appliesTo: _appliesTo,
    actionEvidence: _actionEvidence,
    relatedTemplates: _relatedTemplates,
    ...withoutRecord
  } = fields;
  const released = and(eq(t.state, "published"), options.slug ? eq(t.slug, options.slug) : undefined);
  // Keep the references the owner signed. Show the date of the very same check that admits the
  // guide below. Pick the newest check before testing it so a later failure still hides the guide.
  const newest = alias(c, "newest");
  try {
    // An entry other than a regulatory guide is shown while its review is not overdue: 90 days after it
    // was published or last reviewed (docs/architecture/guidance-currency.md, slice 2). No entry is shown
    // while staff hold it (docs/architecture/library-holds.md, slice 2). A database the reviews or holds
    // migration has not reached shows entries as before.
    const current =
      <Columns extends typeof withoutRecord>(columns: Columns) =>
      (rules: InUse) =>
        db
          .select({ ...columns, regulatorySources: c.sources, sourceCheckedAt: newest.checkedAt })
          .from(t)
          .leftJoin(c, eq(c.id, t.regulatoryCheckId))
          .leftJoin(
            newest,
            eq(
              newest.id,
              sql`(select r.id from valo_manual_regulatory_checks r
              where r.candidate_id = ${c.candidateId} order by r.checked_at desc, r.id desc limit 1)`,
            ),
          )
          .where(
            and(
              released,
              notHeld(rules, t.id),
              or(
                and(ne(t.kind, "regulatory_article"), notOverdue(rules, t.id)),
                // The newest check has the evidence the guide was signed on, with each source's bytes or with
                // each web page's words in their place (docs/architecture/guidance-currency.md). The words are
                // read through each row's JSON, so a database the words migration has not reached yet keeps
                // comparing bytes alone.
                sql`${regulatoryEnabled} and (
          (newest.evidence_sha256 = ${c.evidenceSha256}
            or to_jsonb(newest)->>'words_sha256' = to_jsonb(${c})->>'words_sha256')
          and cardinality(newest.holds) = 0
          and newest.checked_at between clock_timestamp() - interval '30 days' and clock_timestamp()
          and not exists (select from jsonb_array_elements(newest.sources) ref where coalesce((ref->>'validThrough')::timestamptz,'-infinity') <= clock_timestamp())
        ) is true`,
              ),
            ),
          )
          .orderBy(desc(t.publishedAt), t.itemId);
    try {
      return await underRules(current(fields));
    } catch (error) {
      if (postgresError(error).code !== "42703") throw error;
      const rows = await underRules(current(withoutRecord));
      return rows.map((row) => ({ ...row, appliesTo: null, actionEvidence: null, relatedTemplates: null }));
    }
  } catch (error) {
    if (!["42P01", "42703"].includes(postgresError(error).code ?? "")) throw error;
    try {
      // Before the entry-details migration (docs/architecture/library-entries.md) the table has none of
      // their columns; read the rest, and no details.
      const {
        purpose: _purpose,
        needs: _needs,
        limits: _limits,
        relatedItems: _related,
        aiDrafted: _aiDrafted,
        ...older
      } = withoutRecord;
      const prior = await db
        .select(older)
        .from(t)
        .where(and(released, ne(t.kind, "regulatory_article")))
        .orderBy(desc(t.publishedAt), t.itemId);
      return prior.map((row) => ({
        ...row,
        purpose: null,
        needs: null,
        limits: null,
        relatedItems: null,
        aiDrafted: null,
        appliesTo: null,
        actionEvidence: null,
        relatedTemplates: null,
        regulatorySources: null,
        sourceCheckedAt: null,
      }));
    } catch (priorError) {
      if (postgresError(priorError).code === "42P01") return [];
      throw priorError;
    }
  }
}
