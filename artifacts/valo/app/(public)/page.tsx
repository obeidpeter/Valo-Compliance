import { headers } from "next/headers";
import type {
  BuildStatus,
  CataloguePage,
  PublicCoverage,
  ReleasedTemplate,
} from "@workspace/api-client-react";
import {
  GetBuildStatusResponse,
  GetPublicCoverageResponse,
  GetReleasedTemplateResponse,
  ListPublicCatalogueResponse,
} from "@workspace/api-zod";
import { SignedInRedirect } from "@/islands/signed-in-redirect";
import type { FeaturedTemplate } from "@/islands/home-featured-templates";
import { StructuredData, websiteStructuredData } from "@/components/structured-data";
import { catalogueQuery } from "@/lib/catalogue-requests";
import { industryLabel } from "@/lib/library-filters";
import { metadataOrigin } from "@/lib/public-metadata";
import { Home } from "@/public-screens/home";
import {
  HomeChecker,
  HomeFeatured,
  HomeIndustries,
  HomePricing,
  HomeTopics,
} from "@/public-screens/home-sections";
import { checkerAvailability, readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";
import { segment } from "@/server/public-api";

export const generateMetadata = () => fixedPageMetadata("/");

const featuredNumbers = ["TPL-01", "TPL-02", "TPL-16", "TPL-29", "TPL-25", "TPL-40"];

async function featuredTemplates() {
  const query = catalogueQuery({
    type: "template",
    templateIds: featuredNumbers.join(","),
    sort: "recently_checked",
  });
  const catalogue = await readForPage<CataloguePage>(
    `/public/catalogue?${query}`,
    ListPublicCatalogueResponse,
  );
  if (!catalogue.ok) return [];
  // A registered number can name several released editions. Feature at most one for each number.
  const cards = await Promise.all(
    featuredNumbers.map(async (number): Promise<FeaturedTemplate | null> => {
      const item = catalogue.data.items.find(
        (entry) => entry.type === "template" && entry.templateNumber === number,
      );
      if (!item) return null;
      const detail = await readForPage<ReleasedTemplate>(
        `/public/templates/${segment(item.slug)}`,
        GetReleasedTemplateResponse,
      );
      if (!detail.ok) return detail.reason === "not-found" ? null : { item };
      // Content may have been replaced between the two public reads. Never attach another edition's
      // preview or licence to the edition whose price and download link the catalogue returned.
      if (detail.data.id !== item.id) return null;
      const text = detail.data.preview.filter(Boolean).join(" ").trim();
      const preview =
        text.length > 150
          ? text
              .slice(0, 147)
              .replace(/\s+\S*$/, "")
              .trimEnd() + "…"
          : text;
      const licenceVersion =
        detail.data.offer?.id === item.priceId ? detail.data.offer?.licenceVersion : undefined;
      return { item, preview, licenceVersion };
    }),
  );
  return cards.filter((card): card is FeaturedTemplate => card !== null);
}

/** The anonymous page and its public data sections render on the server. Signed-in visitors resume
 * their workspace after the identity provider is ready. Each section has its own browse fallback. */
export default async function HomePage() {
  const [status, coverage, topicsBundle, freeTemplates, featured, rules] = await Promise.all([
    readForPage<BuildStatus>("/public/status", GetBuildStatusResponse),
    readForPage<PublicCoverage>("/public/coverage", GetPublicCoverageResponse),
    // Read page 1 and immediately chain page 2 concurrently with featuredTemplates() so the page
    // never adds a 3rd sequential hop when >20 regulatory editions are published.
    readForPage<CataloguePage>(
      "/public/catalogue?type=guidance&category=Regulatory+guidance&page=1",
      ListPublicCatalogueResponse,
    ).then(async (first) => {
      const next =
        first.ok && first.data.total > first.data.items.length
          ? await readForPage<CataloguePage>(
              "/public/catalogue?type=guidance&category=Regulatory+guidance&page=2",
              ListPublicCatalogueResponse,
            )
          : ({ ok: false, reason: "not-found" } as const);
      return { first, next };
    }),
    readForPage<CataloguePage>("/public/catalogue?type=template&access=free", ListPublicCatalogueResponse),
    featuredTemplates(),
    checkerAvailability(),
  ]);
  const { first: firstTopics, next: nextTopics } = topicsBundle;
  const industries = new Map(coverage.ok ? coverage.data.industries.map((i) => [i.slug, i.title]) : []);
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && <StructuredData data={websiteStructuredData(origin)} {...(nonce ? { nonce } : {})} />}
      <SignedInRedirect />
      <Home
        rules={rules}
        templates={status.ok ? status.data.publishedTemplates : undefined}
        industriesCount={coverage.ok ? coverage.data.industries.length : undefined}
        livePayments={status.ok ? status.data.livePaymentsEnabled : null}
        paused={status.ok ? status.data.backgroundJobsPaused : true}
        sections={{
          industries: <HomeIndustries coverage={coverage.ok ? coverage.data : undefined} />,
          checker: <HomeChecker rules={rules} />,
          featured: (
            <HomeFeatured
              status={status.ok ? status.data : undefined}
              items={featured.map((card) => ({
                ...card,
                industryLabel: industryLabel(card.item.industry, industries),
              }))}
            />
          ),
          topics: (
            <HomeTopics
              items={[
                ...(firstTopics.ok ? firstTopics.data.items : []),
                ...(nextTopics.ok ? nextTopics.data.items : []),
              ]}
            />
          ),
          pricing: (
            <HomePricing
              freeTemplates={freeTemplates.ok ? freeTemplates.data.total : undefined}
              status={status.ok ? status.data : undefined}
            />
          ),
        }}
      />
    </>
  );
}
