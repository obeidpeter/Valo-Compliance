import { and, asc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db, valoBundles, valoManualLibrary, valoPrices, type DbTransaction as Tx } from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";
import { allows } from "../../platform/profile-capabilities";
import type { PremiumEdition } from "./premium-editions";
import { enrichPublicBundleOffers, type PublicBundleOffer } from "./bundles";

export { enrichPublicBundleOffers, type PublicBundleOffer } from "./bundles";

type Reader = Pick<Tx, "execute" | "select">;

/**
 * Buying a bundle (docs/architecture/commercial-settings.md, slice 4c; ADM-006). Checkout offers a bundle's
 * version in effect while each of its templates has a released edition that is neither held nor overdue for
 * its review. A bundle's order copies the bundle's terms and, for each template, the edition it grants.
 */

/** A bundle on sale now, with the edition each of its templates grants. */
export type BundleOffer = {
  id: string;
  bundle: string;
  title: string;
  amountKobo: number;
  currency: string;
  licenceVersion: string;
  licenceText: string;
  taxTreatment: string;
  /** Each template's released edition, by title. */
  templates: { edition: string; title: string }[];
};

/** Public bundles currently on sale, enriched with component template links and individual savings. */
export async function publicBundleOffers(reader: Reader = db): Promise<PublicBundleOffer[]> {
  const offers = await bundleOffers(reader);
  if (!offers.length) return [];
  const editionIds = [...new Set(offers.flatMap((offer) => offer.templates.map((t) => t.edition)))];
  const [libraryRows, priceRows] = await Promise.all([
    reader
      .select({ id: valoManualLibrary.id, slug: valoManualLibrary.slug })
      .from(valoManualLibrary)
      .where(inArray(valoManualLibrary.id, editionIds)),
    reader
      .select({
        contentVersionId: valoPrices.contentVersionId,
        amountKobo: valoPrices.amountKobo,
      })
      .from(valoPrices)
      .where(
        and(
          inArray(valoPrices.contentVersionId, editionIds),
          lte(valoPrices.effectiveFrom, sql`now()`),
          or(isNull(valoPrices.effectiveTo), gt(valoPrices.effectiveTo, sql`now()`)),
        ),
      ),
  ]);
  const slugByEdition = new Map(libraryRows.map((row) => [row.id, row.slug]));
  const priceByEdition = new Map<string, number>();
  for (const row of priceRows) {
    if (!priceByEdition.has(row.contentVersionId)) {
      priceByEdition.set(row.contentVersionId, row.amountKobo);
    }
  }
  return enrichPublicBundleOffers(offers, slugByEdition, priceByEdition);
}

/** Why a bundle cannot be ordered now. */
export const BUNDLE_UNAVAILABLE = "This bundle is not on sale now. No order was created.";
export const BUNDLE_TEMPLATE_UNAVAILABLE =
  "A template in this bundle is not available for purchase now. No order was created.";

/** Each of a bundle version's templates with its released edition, if any, and whether that is held. */
async function bundleEditions(tx: Pick<Tx, "execute">, bundleId: string) {
  const { rows } = await tx.execute<{
    item: string;
    edition: string | null;
    title: string | null;
    held: boolean | null;
  }>(sql`select item, edition, title, held from public.valo_bundle_editions(${bundleId}::uuid)`);
  return rows;
}

/**
 * A bundle version's templates, each with its released edition, by title and then edition: none when the
 * version has no template, or one of them has no released edition, or an edition that is held or whose hold
 * is not known.
 */
function saleable(rows: { edition: string | null; title: string | null; held: boolean | null }[]) {
  if (!rows.length || rows.some((row) => !row.edition || row.held !== false)) return null;
  return rows
    .map((row) => ({ edition: row.edition!, title: row.title! }))
    .sort((a, b) => a.title.localeCompare(b.title) || a.edition.localeCompare(b.edition));
}

/** The templates of a bundle's version, each with its released edition, or none if one cannot be sold. */
async function saleableTemplates(tx: Pick<Tx, "execute">, bundleId: string) {
  return saleable(await bundleEditions(tx, bundleId));
}

/**
 * The bundles on sale now: each version in effect whose templates all have an edition on sale. The staff
 * library, whose premium templates bundles hold, runs only in development, and so do bundles.
 */
export async function bundleOffers(reader: Reader = db): Promise<BundleOffer[]> {
  if (!allows("customer-features")) return [];
  const b = valoBundles;
  const versions = (
    await reader
      .select()
      .from(b)
      .where(and(lte(b.effectiveFrom, sql`now()`), or(isNull(b.effectiveTo), gt(b.effectiveTo, sql`now()`))))
      .orderBy(asc(b.title), asc(b.id))
  ).filter((version) => Boolean(version.approvalReference));
  if (!versions.length) return [];
  const bundleIds = versions.map((version) => version.id);
  const { rows: editionRows } = await reader.execute<{
    bundle_id: string;
    item: string;
    edition: string | null;
    title: string | null;
    held: boolean | null;
  }>(sql`
    select v.id as bundle_id, e.item, e.edition, e.title, e.held
    from valo_bundles v
    cross join lateral public.valo_bundle_editions(v.id) e
    where v.id in ${bundleIds}
  `);
  const byBundle = new Map<
    string,
    { edition: string | null; title: string | null; held: boolean | null }[]
  >();
  for (const row of editionRows) {
    const list = byBundle.get(row.bundle_id) ?? [];
    list.push({ edition: row.edition, title: row.title, held: row.held });
    byBundle.set(row.bundle_id, list);
  }
  const offers: BundleOffer[] = [];
  for (const version of versions) {
    const templates = saleable(byBundle.get(version.id) ?? []);
    if (!templates) continue;
    offers.push({
      id: version.id,
      bundle: version.bundleKey,
      title: version.title,
      amountKobo: version.amountKobo,
      currency: version.currency,
      licenceVersion: version.licenceVersion,
      licenceText: version.licenceText,
      taxTreatment: version.taxTreatment,
      templates,
    });
  }
  return offers;
}

/**
 * The bundle's version a new order is for, read in the caller's transaction and held to its end, as a price
 * is, with each template's edition checked again under its own lock: it may have been withdrawn, fallen due
 * for its review or been held by staff since the offer was read. Refused unless the version is in effect
 * now, with the owner's approval, and every template can be sold.
 */
export async function bundleForOrder(tx: Tx, bundleId: string) {
  const [version] = await tx.select().from(valoBundles).where(eq(valoBundles.id, bundleId)).for("share");
  if (
    !version ||
    !version.approvalReference ||
    +version.effectiveFrom > Date.now() ||
    (version.effectiveTo && +version.effectiveTo <= Date.now()) ||
    !allows("customer-features")
  )
    throw new ValoProblem(409, BUNDLE_UNAVAILABLE);
  const templates = await saleableTemplates(tx, version.id);
  if (!templates) throw new ValoProblem(409, BUNDLE_TEMPLATE_UNAVAILABLE);
  // Lock and verify every edition in one query instead of N sequential round-trips.
  const editionList = sql.join(
    templates.map((template) => sql`${template.edition}::uuid`),
    sql`, `,
  );
  const { rows: verifiedEditions } = await tx.execute<PremiumEdition>(
    sql`select v.edition, coalesce((to_jsonb(v) ->> 'held')::boolean, false) as held
        from unnest(array[${editionList}]) as wanted(id)
        cross join lateral public.valo_live_manual_premium_versions(wanted.id) v`,
  );
  const verifiedById = new Map(verifiedEditions.map((row) => [row.edition, row]));
  for (const template of templates) {
    const edition = verifiedById.get(template.edition);
    if (!edition || edition.held) throw new ValoProblem(409, BUNDLE_TEMPLATE_UNAVAILABLE);
  }
  return { version, templates };
}
