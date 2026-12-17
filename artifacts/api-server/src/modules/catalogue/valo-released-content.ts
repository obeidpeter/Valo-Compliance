import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { publicSummary } from "./summary";
import type { db, valoContentVersions } from "@workspace/db";
import {
  baselineTemplates,
  evaluatePublication,
  publicationSchema,
  coveragePlan,
} from "@workspace/valo-core";
import {
  developmentPublicationOnly,
  operationalPolicy,
  practicalGuideReleasePolicy,
  getPublicationArtifact,
  type ArtifactRef,
  currentOperationalPermission,
  guidancePolicy,
  guidePageText,
  guideReferences,
  releasePolicyKind,
  templateLawPolicy,
} from "../publication";
import { createDocumentInTransaction, getDocument } from "../documents";
import { authorizeWorkspaceWrite, type WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import { documentInput } from "../../lib/valo-validation";
import {
  paginateReleasedItems,
  TEMPLATE_NUMBER,
  templateCategory,
  templateSummary,
  type CatalogueQuery,
  type ReleasedLibraryItem,
} from "./valo-catalogue";
import * as sourcesModule from "../sources";
import { freeLibraryEdition, isManualTemplate, releasedManualEntries } from "../manual-library";
import { libraryCopy } from "./library-copy";
import { isReplaced, latestReleased, releasedStates, REPLACED_VERSION } from "./replaced-versions";
import { manualCatalogue, manualResource, manualResourceKind, manualTemplate } from "./manual-presentation";
import { releasedDocumentText, sampleFieldsPreview, templatePreview } from "./template-preview";
import {
  approvedPricesForEditions,
  isFreeBaselineTemplate,
  offerForReleasedEdition,
} from "./template-prices";
import { allows, assertCapability } from "../../platform/profile-capabilities";
const { lockSourceState, sourceTargetAllowed } = sourcesModule;

async function allowedContentSourceIds(
  tx: Parameters<typeof sourceTargetAllowed>[0],
  items: ReadonlyArray<{ id: string; raw: unknown }>,
): Promise<Set<string>> {
  if (typeof sourcesModule.sourceTargetsAllowed === "function") {
    return sourcesModule.sourceTargetsAllowed(tx, "content", items);
  }
  const matched = await Promise.all(
    items.map(async (item) =>
      (await sourceTargetAllowed(tx, "content", item.id, item.raw)) ? item.id : null,
    ),
  );
  return new Set(matched.filter((id): id is string => id !== null));
}

const parsedBundles = new WeakMap<
  typeof valoContentVersions.$inferSelect,
  ReturnType<typeof publicationSchema.parse>
>();
function parsedBundleOf(row: typeof valoContentVersions.$inferSelect) {
  let cached = parsedBundles.get(row);
  if (!cached) {
    cached = publicationSchema.parse(row.bundle);
    parsedBundles.set(row, cached);
  }
  return cached;
}

function parseVisibleBundle(
  row: typeof valoContentVersions.$inferSelect,
  policyHash: string,
  now = new Date(),
) {
  if (row.status !== "published" || +row.reviewBy <= +now) return null;
  const parsed = publicationSchema.safeParse(row.bundle);
  if (
    !parsed.success ||
    parsed.data.candidate.hash !== row.candidateHash ||
    parsed.data.policy.hash !== policyHash ||
    evaluatePublication(parsed.data, now).decision !== "eligible"
  )
    return null;
  parsedBundles.set(row, parsed.data);
  return parsed.data;
}
export function releaseVisible(
  row: typeof valoContentVersions.$inferSelect,
  policyHash: string,
  now = new Date(),
) {
  return parseVisibleBundle(row, policyHash, now) !== null;
}
/**
 * Whether a published guide's policy still stands: the policy it was released under must be the
 * guidance policy as it is today, with the owner's approval of it. An edit to the policy file ends
 * that approval, and a suspension in the owner's restriction file changes the policy, so either
 * takes every guide off the site until it is released again under the policy then approved.
 */
export function guidePolicyStands(
  releasedUnderHash: string,
  current: { hash: string; ownerApproved: boolean },
) {
  return current.ownerApproved && releasedUnderHash === current.hash;
}
let liveReleasedInFlight: Promise<(typeof valoContentVersions.$inferSelect)[]> | null = null;
export async function liveReleasedVersions() {
  if (liveReleasedInFlight) return liveReleasedInFlight;
  const pending = loadLiveReleasedVersions().finally(() => {
    if (liveReleasedInFlight === pending) liveReleasedInFlight = null;
  });
  liveReleasedInFlight = pending;
  return pending;
}
async function loadLiveReleasedVersions() {
  const { db, valoContentVersions, valoPublicationPolicies } = await import("@workspace/db");
  if (!allows("customer-features")) return [];
  const [currentPolicy, rows, released] = await Promise.all([
    operationalPolicy(),
    db
      .select({ content: valoContentVersions, policy: valoPublicationPolicies })
      .from(valoContentVersions)
      .innerJoin(valoPublicationPolicies, eq(valoContentVersions.policyId, valoPublicationPolicies.id))
      .where(eq(valoContentVersions.status, "published")),
    // Every version ever released, by its number alone: a replaced version is never live again, even
    // once the version that replaced it is withdrawn (docs/architecture/reviewed-route.md, part 1).
    db
      .select({
        templateId: valoContentVersions.templateId,
        version: valoContentVersions.version,
        status: valoContentVersions.status,
      })
      .from(valoContentVersions)
      .where(inArray(valoContentVersions.status, [...releasedStates])),
  ]);
  const latest = latestReleased(released);
  const visible = rows.flatMap((r) => {
    if (isReplaced(r.content, latest)) return [];
    const bundle = parseVisibleBundle(r.content, r.policy.hash);
    return bundle ? [{ row: r, bundle }] : [];
  });
  const needsGuidancePolicy = visible.some(
    ({ bundle }) => bundle.candidate.contentClass === "sourced_guidance",
  );
  const needsTemplateLawPolicy = visible.some(
    ({ bundle }) => releasePolicyKind(bundle.candidate) === "template_law",
  );
  const [currentGuidance, currentTemplateLaw, allowedSources] = await Promise.all([
    needsGuidancePolicy ? guidancePolicy().then((res) => res.policy) : Promise.resolve(undefined),
    needsTemplateLawPolicy ? templateLawPolicy().then((res) => res.policy) : Promise.resolve(undefined),
    allowedContentSourceIds(
      db,
      visible.map(({ row: r }) => ({ id: r.content.id, raw: r.content.bundle })),
    ),
  ]);
  const checked = await Promise.all(
    visible.map(async ({ row: r, bundle }) => {
      if (!allowedSources.has(r.content.id)) return null;
      const candidate = bundle.candidate;
      if (candidate.evidenceMode === "original_operational") {
        const policy =
          candidate.contentClass === "practical_guide"
            ? (await practicalGuideReleasePolicy(candidate))?.policy
            : currentPolicy.policy;
        if (
          !policy?.ownerApproved ||
          r.policy.hash !== policy.hash ||
          !(await currentOperationalPermission(r.content))
        )
          return null;
      }
      // A guide answers to the guidance policy, as a template answers to the templates' one, and its
      // wording rests on the same kind of provider permission, which must still be current.
      if (candidate.contentClass === "sourced_guidance") {
        if (
          !currentGuidance ||
          !guidePolicyStands(r.policy.hash, currentGuidance) ||
          !(await currentOperationalPermission(r.content))
        )
          return null;
      }
      // So does a template that states the law, to the policy for such templates, as it stands now
      // (docs/architecture/reviewed-route.md, part 4).
      if (releasePolicyKind(candidate) === "template_law") {
        if (
          !currentTemplateLaw ||
          !guidePolicyStands(r.policy.hash, currentTemplateLaw) ||
          !(await currentOperationalPermission(r.content))
        )
          return null;
      }
      return r.content;
    }),
  );
  const allowed = checked.filter((item): item is typeof valoContentVersions.$inferSelect => item !== null);
  return allowed
    .sort((a, b) => b.version - a.version)
    .filter((r, i, all) => all.findIndex((v) => v.templateId === r.templateId) === i);
}
export async function liveOperationalVersions() {
  return (await liveReleasedVersions()).filter(
    (r) => parsedBundleOf(r).candidate.contentClass === "general_template",
  );
}
export function projectReleasedResource(row: typeof valoContentVersions.$inferSelect) {
  const b = parsedBundleOf(row),
    c = b.candidate;
  if (c.contentClass === "general_template") throw new Error("Not a released resource class");
  // A guide prepared through the publisher carries its document; the page shows the guide's own
  // words out of it. Any other body is shown as the text it is.
  const guide = guidePageText(c.body);
  const first = c.body
    .split("\n")
    .find((l) => l.trim())
    ?.replace(/^#{1,6}\s+/, "")
    .trim();
  const title = guide?.title ?? (first && first.length <= 140 ? first : row.slug.replace(/-/g, " "));
  const body = guide?.body ?? c.body;
  const kind = c.coverage?.kind ?? "guidance";
  if (kind === "template") throw new Error("Resource classification mismatch");
  return {
    id: row.id,
    slug: row.slug,
    title,
    kind,
    version: row.version,
    industrySlugs: c.coverage?.industrySlugs ?? [],
    summary: publicSummary(body),
    body,
    reviewedAt: c.sourceCheckDate,
    disclosure: c.disclosure,
    scope: c.scope,
    limitations: c.limitations,
    sources: guideReferences(b),
  };
}
/** The released resources: the reviewed route's guides and guidance, then the staff library's entries
 * other than its templates. */
function resourceList(
  existing: Awaited<ReturnType<typeof liveReleasedVersions>>,
  manual: Awaited<ReturnType<typeof releasedManualEntries>>,
) {
  return [
    ...existing
      .filter((r) => parsedBundleOf(r).candidate.contentClass !== "general_template")
      .map(projectReleasedResource),
    ...manual.filter((row) => !isManualTemplate(row.kind)).map((row) => manualResource(row, manual)),
  ];
}
export async function releasedResources() {
  const [existing, manual] = await Promise.all([liveReleasedVersions(), releasedManualEntries()]);
  return resourceList(existing, manual);
}
/** Lightweight resource list omitting full manual article/template bodies while keeping change notes
 * and the requested industry's full introduction text for summary endpoints. */
export async function releasedResourceSummaries(industry?: string) {
  const [existing, manual] = await Promise.all([
    liveReleasedVersions(),
    releasedManualEntries({ summaryOnly: true, includeChanges: true, fullIntroIndustry: industry }),
  ]);
  return resourceList(existing, manual);
}
export async function releasedResource(slug: string) {
  if (slug.startsWith("manual-")) {
    const [row] = await releasedManualEntries(slug);
    if (!row || isManualTemplate(row.kind)) return null;
    // Its related templates are shown only while they are released (docs/architecture/guidance-record.md).
    const released =
      row.relatedTemplates?.length || row.kind !== "regulatory_article"
        ? await releasedManualEntries({ summaryOnly: true })
        : [];
    return manualResource(row, released);
  }
  const row = (await liveReleasedVersions()).find(
    (r) => r.slug === slug && parsedBundleOf(r).candidate.contentClass !== "general_template",
  );
  return row ? projectReleasedResource(row) : null;
}
export async function publishedTemplateCount() {
  const [existing, manual] = await Promise.all([
    liveOperationalVersions(),
    releasedManualEntries({ summaryOnly: true }),
  ]);
  return existing.length + manual.filter((row) => isManualTemplate(row.kind)).length;
}
function operationalPresentation(templateId: string) {
  return { summary: templateSummary(templateId) };
}
function buildCoverage(
  existing: readonly (typeof valoContentVersions.$inferSelect)[],
  manual: Awaited<ReturnType<typeof releasedManualEntries>>,
) {
  return coveragePlan([
    ...existing.map((row) => {
      const c = parsedBundleOf(row).candidate;
      return {
        id: row.templateId,
        kind: c.contentClass === "general_template" ? "template" : (c.coverage?.kind ?? "guidance"),
        industrySlugs: c.coverage?.industrySlugs ?? [],
        locationIds: c.coverage?.locationIds ?? [],
        sourceCheckedAt: c.sourceCheckDate,
      };
    }),
    ...manual.map((row) => ({
      id: row.slug,
      kind: isManualTemplate(row.kind) ? ("template" as const) : manualResourceKind(row),
      industrySlugs: row.industry ? [row.industry] : [],
      locationIds: [],
      sourceCheckedAt: row.sourceCheckedAt?.toISOString() ?? null,
    })),
  ]);
}
export async function liveCoverage() {
  const [existing, manual] = await Promise.all([
    liveReleasedVersions(),
    releasedManualEntries({ summaryOnly: true }),
  ]);
  return buildCoverage(existing, manual);
}
export function projectReleasedCatalogue(
  rows: (typeof valoContentVersions.$inferSelect)[],
): ReleasedLibraryItem[] {
  return rows.map((r) => {
    const c = parsedBundleOf(r).candidate;
    if (c.contentClass !== "general_template") {
      const resource = projectReleasedResource(r);
      return {
        id: r.id,
        slug: r.slug,
        title: resource.title,
        type: resource.kind === "guide" ? "article" : "guidance",
        industry: resource.industrySlugs.join(",") || "All industries",
        // Search includes up to 260 opening characters even when the visible summary ends earlier.
        summary: resource.body.replace(/\s+/g, " ").slice(0, 260),
        category:
          resource.kind === "industry_pack"
            ? "Industry guidance"
            : resource.kind === "location_pack"
              ? "Location guidance"
              : c.contentClass === "practical_guide"
                ? "Practical business guides"
                : "Business guidance",
        access: "free" as const,
        reviewedAt: resource.reviewedAt,
        href: "/resources/" + encodeURIComponent(r.slug),
      };
    }
    const document = documentInput.parse(JSON.parse(c.body));
    const free = isFreeBaselineTemplate(r.templateId);
    const file = "/api/workspace/templates/" + r.id + "/files/docx";
    return {
      id: r.id,
      slug: r.slug,
      title: document.title,
      type: "template",
      industry: c.coverage?.industrySlugs.join(",") || "All industries",
      templateId: r.templateId,
      ...(TEMPLATE_NUMBER.test(r.templateId) && { templateNumber: r.templateId }),
      category: templateCategory(r.templateId),
      access: free ? ("free" as const) : ("premium" as const),
      downloadFormat: "docx" as const,
      ...(free ? { freeDownloadPath: file } : { premiumDownloadPath: file }),
      reviewedAt: c.sourceCheckDate,
      href: "/library/" + encodeURIComponent(r.slug),
      summary: operationalPresentation(r.templateId).summary,
    };
  });
}
let cachedDirectoryItems: readonly ReleasedLibraryItem[] | undefined;
/** These are existing public enquiry/directory pages, not publications, providers
 * or regulatory evidence. They contain no source documents or private records. */
export function directorySearchItems(): ReleasedLibraryItem[] {
  if (cachedDirectoryItems) return [...cachedDirectoryItems];
  const services: [slug: string, title: string][] = [
    ["registration", "Business registration"],
    ["tax", "Tax"],
    ["accounting", "Accounting and bookkeeping"],
    ["employment", "Employment and staff"],
    ["legal", "Legal documents"],
    ["privacy", "Data protection and privacy"],
    ["sector_approval", "Sector approvals and permits"],
  ];
  cachedDirectoryItems = [
    ...services.map(([slug, title]) => ({
      id: "service:" + slug,
      slug,
      title,
      type: "service" as const,
      industry: "All industries",
      category: "Service enquiries",
      summary:
        "Enquiry category only. No professional provider is listed and no appointment or referral is confirmed.",
      href: "/services?category=" + slug,
    })),
    ...coveragePlan().industries.map((i) => ({
      id: "industry:" + i.slug,
      slug: i.slug,
      title: i.title,
      type: "industry" as const,
      industry: i.slug,
      category: "Industry directory",
      summary:
        "Browse this industry’s coverage page. Only currently released guidance is shown; coverage gaps are not exemptions.",
      href: "/industries/" + encodeURIComponent(i.slug),
    })),
  ];
  return [...cachedDirectoryItems];
}
/** The listed items with the approved price of each premium template, and each item's public summary. */
async function withPremiumPrices<T extends ReleasedLibraryItem>(items: readonly T[]) {
  const prices = await approvedPricesForEditions(
    items.filter((item) => item.type === "template" && item.access === "premium").map((item) => item.id),
  );
  return items.map((item) => ({ ...item, ...prices.get(item.id), summary: publicSummary(item.summary) }));
}
export async function releasedCatalogue(query: CatalogueQuery = {}) {
  const [all, manual] = await Promise.all([
    liveReleasedVersions(),
    releasedManualEntries({ summaryOnly: true }),
  ]);
  const items = [...projectReleasedCatalogue(all), ...manual.map(manualCatalogue)];
  const reviewedIds = new Set(all.map((row) => row.templateId));
  const manualTitles = new Set(
    manual.filter((row) => isManualTemplate(row.kind)).map((row) => row.title.toLowerCase()),
  );
  const page = paginateReleasedItems([...items, ...directorySearchItems()], query);
  const priced = await withPremiumPrices(page.items);
  return {
    ...page,
    items: priced,
    heldTemplates: baselineTemplates.filter(
      (entry) => !reviewedIds.has(entry.id) && !manualTitles.has(entry.title.toLowerCase()),
    ).length,
  };
}
const FEATURED_HOME_NUMBERS = ["TPL-01", "TPL-02", "TPL-16", "TPL-29", "TPL-25", "TPL-40"] as const;

function clipHomePreview(parts: readonly string[]) {
  const text = parts.filter(Boolean).join(" ").trim();
  if (!text) return undefined;
  return text.length > 150
    ? text
        .slice(0, 147)
        .replace(/\s+\S*$/, "")
        .trimEnd() + "…"
    : text;
}

/**
 * Composite public home payload: reads released content and manual library summaries once instead of
 * forcing the web server to make 11-12 separate public API calls per homepage render.
 */
export async function publicHomeData() {
  const [all, manual] = await Promise.all([
    liveReleasedVersions(),
    releasedManualEntries({ summaryOnly: true }),
  ]);
  const projected = [...projectReleasedCatalogue(all), ...manual.map(manualCatalogue)];
  const searchable = [...projected, ...directorySearchItems()];
  const publishedTemplates =
    all.filter((row) => parsedBundleOf(row).candidate.contentClass === "general_template").length +
    manual.filter((row) => isManualTemplate(row.kind)).length;
  const coverage = buildCoverage(all, manual);
  const firstTopics = paginateReleasedItems(searchable, {
    type: "guidance",
    category: "Regulatory guidance",
    page: 1,
  });
  const secondTopics =
    firstTopics.total > firstTopics.items.length
      ? paginateReleasedItems(searchable, {
          type: "guidance",
          category: "Regulatory guidance",
          page: 2,
        }).items
      : [];
  const guidanceTopics = [...firstTopics.items, ...secondTopics].map((item) => ({
    ...item,
    summary: publicSummary(item.summary),
  }));
  const freeTemplatesTotal = paginateReleasedItems(searchable, {
    type: "template",
    access: "free",
  }).total;
  const featuredPage = paginateReleasedItems(searchable, {
    type: "template",
    templateIds: FEATURED_HOME_NUMBERS.join(","),
    sort: "recently_checked",
  });
  const featuredItems = await withPremiumPrices(featuredPage.items);
  const featuredTemplates = (
    await Promise.all(
      FEATURED_HOME_NUMBERS.map(async (number) => {
        const item = featuredItems.find(
          (entry) => entry.type === "template" && entry.templateNumber === number,
        );
        if (!item) return null;
        try {
          const detail = await releasedTemplate(item.slug);
          if (detail.id !== item.id) return null;
          const preview = clipHomePreview(detail.preview);
          const licenceVersion = detail.offer?.id === item.priceId ? detail.offer?.licenceVersion : undefined;
          return {
            item,
            ...(preview ? { preview } : {}),
            ...(licenceVersion ? { licenceVersion } : {}),
          };
        } catch (error) {
          if (error instanceof ValoProblem && error.status === 404) return null;
          return { item };
        }
      }),
    )
  ).filter((card): card is NonNullable<typeof card> => card !== null);
  return { publishedTemplates, coverage, guidanceTopics, freeTemplatesTotal, featuredTemplates };
}
export async function releasedTemplate(slug: string) {
  if (slug.startsWith("manual-")) {
    const [row] = await releasedManualEntries(slug);
    if (!row || !isManualTemplate(row.kind)) throw new ValoProblem(404, "This template is unavailable.");
    const [offer, released] = await Promise.all([
      row.kind === "premium_template" ? offerForReleasedEdition(row.id) : undefined,
      // Its related guides are shown only while they are released (docs/architecture/library-entries.md).
      row.relatedItems?.length ? releasedManualEntries({ summaryOnly: true }) : [],
    ]);
    return { ...manualTemplate(row, released), offer };
  }
  const row = (await liveOperationalVersions()).find((r) => r.slug === slug);
  if (!row)
    throw new ValoProblem(
      404,
      "This template is not available. It may have been withdrawn, or it may not be published yet.",
    );
  const bundle = parsedBundleOf(row),
    document = documentInput.parse(JSON.parse(bundle.candidate.body));
  const free = isFreeBaselineTemplate(row.templateId);
  const offer = free ? undefined : await offerForReleasedEdition(row.id);
  return {
    id: row.id,
    templateId: row.templateId,
    slug: row.slug,
    title: document.title,
    summary: operationalPresentation(row.templateId).summary,
    version: row.version,
    reviewedAt: bundle.candidate.sourceCheckDate,
    reviewBy: row.reviewBy.toISOString(),
    disclosure: bundle.candidate.disclosure,
    scope: bundle.candidate.scope,
    limitations: bundle.candidate.limitations,
    // A free template previews the opening of its own text; a premium one, only the sample fields its
    // text marks, since its wording is the buyer's alone (DOC-004). All of it is in its files.
    preview: free
      ? [templatePreview(releasedDocumentText(document.content))]
      : sampleFieldsPreview(releasedDocumentText(document.content)),
    developmentOnly: true,
    commercialLicenceAccepted: false,
    ...(free && { access: "free" as const }),
    ...(offer && { access: "premium" as const, offer }),
    formats: ["docx", "pdf"] as const,
  };
}
declare const releaseChecked: unique symbol;
/** Proof that a version's evidence was checked outside any transaction. Only
 * `checkReleaseEvidence` creates one, and `lockedLiveVersion` requires it. */
export type CheckedRelease = {
  readonly id: string;
  /** True only when the version was visible and its operational evidence passed. */
  readonly operationalEvidence: boolean;
  readonly [releaseChecked]: true;
};
const evidenceUnresolved = () =>
  new ValoProblem(404, "This template is not available while Valo confirms that it may be offered.");
/**
 * Checks the rights and policy evidence an original operational version needs. That
 * evidence lives in the policy files and publication storage, so this runs before the
 * caller's transaction: no source-state lock or pooled connection is held while storage
 * answers. A version's bundle and attestations never change (a database trigger allows
 * only its status to change), so evidence read here still applies under the lock.
 */
export async function checkReleaseEvidence(id: string): Promise<CheckedRelease> {
  const { db, valoContentVersions, valoPublicationPolicies } = await import("@workspace/db");
  let operationalEvidence = false;
  const [row] = await db.select().from(valoContentVersions).where(eq(valoContentVersions.id, id));
  if (row) {
    const [policy] = await db
      .select({ hash: valoPublicationPolicies.hash })
      .from(valoPublicationPolicies)
      .where(eq(valoPublicationPolicies.id, row.policyId));
    // A version that is not visible now is refused under the lock; skip its storage reads.
    if (policy && releaseVisible(row, policy.hash)) {
      const candidate = publicationSchema.parse(row.bundle).candidate;
      if (candidate.evidenceMode === "original_operational") {
        const current = await operationalPolicy();
        if (
          current.policy.ownerApproved === false ||
          policy.hash !== current.policy.hash ||
          !(await currentOperationalPermission(row))
        )
          throw evidenceUnresolved();
        operationalEvidence = true;
      } else if (releasePolicyKind(candidate) === "template_law") {
        const currentLaw = (await templateLawPolicy()).policy;
        if (!guidePolicyStands(policy.hash, currentLaw) || !(await currentOperationalPermission(row)))
          throw evidenceUnresolved();
        operationalEvidence = true;
      }
    }
  }
  return { id, operationalEvidence } as CheckedRelease;
}
/** The database checks for a released version, under the shared source-state lock so a
 * hold, withdrawal or later release committed first wins. Storage evidence comes from `release`. */
export async function lockedLiveVersion(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  release: CheckedRelease,
) {
  const { valoContentVersions, valoPublicationPolicies } = await import("@workspace/db");
  await lockSourceState(tx);
  const [row] = await tx
    .select()
    .from(valoContentVersions)
    .where(eq(valoContentVersions.id, release.id))
    .for("share");
  if (!row) throw new ValoProblem(404, "This template is not available.");
  // A replaced version's file closes to new downloads, and no new document starts from it
  // (docs/architecture/reviewed-route.md, part 1). The publisher releases and withdraws holding the
  // same lock alone.
  const [later] = await tx
    .select({ version: valoContentVersions.version })
    .from(valoContentVersions)
    .where(
      and(
        eq(valoContentVersions.templateId, row.templateId),
        gt(valoContentVersions.version, row.version),
        inArray(valoContentVersions.status, [...releasedStates]),
      ),
    )
    .limit(1);
  if (later) throw new ValoProblem(404, REPLACED_VERSION);
  const [policy] = await tx
    .select()
    .from(valoPublicationPolicies)
    .where(eq(valoPublicationPolicies.id, row.policyId));
  if (
    !policy ||
    !releaseVisible(row, policy.hash) ||
    !(await sourceTargetAllowed(tx, "content", row.id, row.bundle))
  )
    throw new ValoProblem(404, "This template has been withdrawn or has expired, or it is not available.");
  // If the version was published after its evidence check, the evidence was never read:
  // refuse instead of reading storage under the lock. The next request checks it.
  const candidate = publicationSchema.parse(row.bundle).candidate;
  if (
    (candidate.evidenceMode === "original_operational" || releasePolicyKind(candidate) === "template_law") &&
    !release.operationalEvidence
  )
    throw evidenceUnresolved();
  return row;
}
/** Exported for the entitlement isolation test. */
export async function requirePurchaseForPricedMaster(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  actor: WorkspaceActor,
  row: typeof valoContentVersions.$inferSelect,
) {
  const { valoContentVersions, valoEntitlements, valoOrders, valoPrices } = await import("@workspace/db");
  // Baseline TPL-01..12 are always free; a price record cannot silently change that contract.
  if (isFreeBaselineTemplate(row.templateId)) return;
  // A purchase of any version of the template carries to this one at no further charge
  // (docs/architecture/editions.md, slice 2; delegated decision 3), so a later version needs no price
  // of its own for its buyers, unless the purchase's order recorded that it covers only the version
  // bought (docs/architecture/commercial-settings.md, slice 3b).
  const [grant] = await tx
    .select({ id: valoEntitlements.id })
    .from(valoEntitlements)
    .innerJoin(valoContentVersions, eq(valoContentVersions.id, valoEntitlements.contentVersionId))
    .innerJoin(
      valoOrders,
      and(
        eq(valoOrders.id, valoEntitlements.orderId),
        eq(valoOrders.workspaceId, valoEntitlements.workspaceId),
      ),
    )
    .where(
      and(
        eq(valoEntitlements.workspaceId, actor.workspaceId),
        eq(valoContentVersions.templateId, row.templateId),
        eq(valoEntitlements.status, "active"),
        eq(valoOrders.status, "verified_success"),
        sql`length(coalesce(${valoOrders.providerTransactionId}, '')) > 0`,
        sql`public.valo_order_terms_hold(${valoOrders.id}, ${valoEntitlements.contentVersionId})`,
        sql`(${valoEntitlements.contentVersionId} = ${row.id} or ${valoOrders.carriesToLaterEditions} is not false)`,
      ),
    )
    .limit(1)
    .for("share", { of: valoEntitlements });
  if (grant) return;
  const [price] = await tx
    .select({ id: valoPrices.id })
    .from(valoPrices)
    .where(eq(valoPrices.contentVersionId, row.id))
    .limit(1);
  if (!price)
    throw new ValoProblem(
      403,
      "An approved licence and server-verified purchase are required for this premium document.",
    );
  throw new ValoProblem(403, "This workspace does not have an active purchase for this template version.");
}
export async function createReleasedTemplateDraft(actor: WorkspaceActor, id: string) {
  const { db, valoDocuments } = await import("@workspace/db");
  assertCapability("customer-features");
  // A free staff-library template is copied from its released text, and the document records the
  // release (docs/architecture/library-entries.md, slice 3). A premium one keeps its text in its file.
  const copied = await db.transaction(async (tx) => {
    const edition = await freeLibraryEdition(tx, id);
    if (!edition) return null;
    await authorizeWorkspaceWrite(tx, actor);
    const copy = libraryCopy(edition.title, edition.body);
    if (!copy)
      throw new ValoProblem(
        422,
        "This template is too long to copy into a document here. Download its Word file instead.",
      );
    return createDocumentInTransaction(tx, actor, copy, "manual", edition.edition);
  });
  if (copied) return getDocument(actor, copied);
  developmentPublicationOnly();
  const release = await checkReleaseEvidence(id);
  const documentId = await db.transaction(async (tx) => {
    const row = await lockedLiveVersion(tx, release);
    const candidate = publicationSchema.parse(row.bundle).candidate;
    if (candidate.contentClass && candidate.contentClass !== "general_template")
      throw new ValoProblem(404, "This template is not available.");
    await authorizeWorkspaceWrite(tx, actor);
    await requirePurchaseForPricedMaster(tx, actor, row);
    const document = documentInput.parse(JSON.parse(candidate.body));
    const documentId = await createDocumentInTransaction(tx, actor, document);
    await tx
      .update(valoDocuments)
      .set({ templateVersionId: id })
      .where(and(eq(valoDocuments.id, documentId), eq(valoDocuments.workspaceId, actor.workspaceId)));
    return documentId;
  });
  return getDocument(actor, documentId);
}
export async function readReleasedMaster(id: string, format: "docx" | "pdf", actor?: WorkspaceActor) {
  const { db } = await import("@workspace/db");
  developmentPublicationOnly();
  const release = await checkReleaseEvidence(id);
  const row = await db.transaction(async (tx) => {
    const row = await lockedLiveVersion(tx, release);
    const candidate = publicationSchema.parse(row.bundle).candidate;
    if (candidate.contentClass && candidate.contentClass !== "general_template")
      throw new ValoProblem(404, "This template is not available.");
    if (!actor) throw new ValoProblem(403, "Sign in to your workspace to get this template's file.");
    await authorizeWorkspaceWrite(tx, actor);
    await requirePurchaseForPricedMaster(tx, actor, row);
    return row;
  });
  // The download was admitted under the lock; a hold committed later cannot recall it.
  // The bytes are read after the transaction, so no lock or connection is held while
  // storage answers. Their reference and hash come from the immutable version row.
  const a = row.attestations as { exports: Record<"docx" | "pdf", ArtifactRef> };
  return {
    bytes: await getPublicationArtifact(a.exports[format]),
    templateId: row.templateId,
    version: row.version,
  };
}
