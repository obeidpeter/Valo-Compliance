import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { CataloguePage, PublicCoverage, ResourceSummary } from "@workspace/api-client-react";
import {
  GetPublicCoverageResponse,
  ListPublicCatalogueResponse,
  ListResourceSummariesResponse,
} from "@workspace/api-zod";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { catalogueQuery, industryTemplatesParams } from "@/lib/catalogue-requests";
import { industryName } from "@/lib/library-filters";
import { metadataOrigin } from "@/lib/public-metadata";
import { IndustryDetail } from "@/public-screens/industries";
import { readForPage } from "@/server/page-api";
import { detailPageMetadata } from "@/server/page-metadata";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params) {
  return detailPageMetadata(`/industries/${encodeURIComponent((await params).slug)}`);
}

export default async function IndustryPage({ params }: Params) {
  const { slug } = await params;
  const [coverage, resources, templates] = await Promise.all([
    readForPage<PublicCoverage>("/public/coverage", GetPublicCoverageResponse),
    readForPage<ResourceSummary[]>(
      `/public/resource-summaries?industry=${encodeURIComponent(slug)}`,
      ListResourceSummariesResponse,
    ),
    readForPage<CataloguePage>(
      `/public/catalogue?${catalogueQuery(industryTemplatesParams(slug))}`,
      ListPublicCatalogueResponse,
    ),
  ]);
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  const industry = coverage.ok ? coverage.data.industries.find((item) => item.slug === slug) : undefined;
  if (coverage.ok && !industry) notFound();
  return (
    <>
      {origin && industry && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [
            { name: "Home", path: "/" },
            { name: "Industries", path: "/industries" },
            { name: industryName(industry.title) },
          ])}
          {...(nonce ? { nonce } : {})}
        />
      )}
      <IndustryDetail
        slug={slug}
        initial={{
          coverage: coverage.ok ? coverage.data : undefined,
          resources: resources.ok ? resources.data : undefined,
          templates: templates.ok ? templates.data : undefined,
        }}
      />
    </>
  );
}
