import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { CataloguePage, ReleasedResource } from "@workspace/api-client-react";
import { GetReleasedResourceResponse, ListPublicCatalogueResponse } from "@workspace/api-zod";
import { KIND_LABEL } from "@/lib/resource-kind";
import {
  articleStructuredData,
  breadcrumbStructuredData,
  StructuredData,
} from "@/components/structured-data";
import { catalogueQuery } from "@/lib/catalogue-requests";
import { practicalGuideJourney, guideFileParams } from "@/lib/practical-guide-journey";
import { metadataOrigin } from "@/lib/public-metadata";
import { ResourceDetail } from "@/public-screens/resources";
import { readForPage } from "@/server/page-api";
import { detailPageMetadata } from "@/server/page-metadata";
import { segment } from "@/server/public-api";
type Params = { params: Promise<{ slug: string }> };
export async function generateMetadata({ params }: Params) {
  return detailPageMetadata(`/resources/${encodeURIComponent((await params).slug)}`);
}
export default async function ResourcePage({ params }: Params) {
  const { slug } = await params;
  const journey = practicalGuideJourney(slug);
  const [read, templates] = await Promise.all([
    readForPage<ReleasedResource>(`/public/resources/${segment(slug)}`, GetReleasedResourceResponse),
    journey
      ? readForPage<CataloguePage>(
          `/public/catalogue?${catalogueQuery(guideFileParams(journey))}`,
          ListPublicCatalogueResponse,
        )
      : undefined,
  ]);
  if (!read.ok && read.reason === "not-found") notFound();
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  const path = `/resources/${encodeURIComponent(slug)}`;
  return (
    <>
      {origin && read.ok && (
        <>
          <StructuredData
            data={articleStructuredData({
              origin,
              path,
              headline: read.data.title,
              description: read.data.summary,
              dateModified: read.data.reviewedAt,
              section: KIND_LABEL[read.data.kind] ?? read.data.kind,
            })}
            {...(nonce ? { nonce } : {})}
          />
          <StructuredData
            data={breadcrumbStructuredData(origin, [
              { name: "Home", path: "/" },
              { name: "Guides", path: "/resources" },
              { name: read.data.title },
            ])}
            {...(nonce ? { nonce } : {})}
          />
        </>
      )}
      <ResourceDetail
        slug={slug}
        initial={read.ok ? read.data : read.reason === "not-found" ? "missing" : undefined}
        initialTemplates={templates?.ok ? templates.data : undefined}
      />
    </>
  );
}
