import type { CataloguePage, PublicCoverage } from "@workspace/api-client-react";
import { GetPublicCoverageResponse, ListPublicCatalogueResponse } from "@workspace/api-zod";
import { catalogueQuery } from "@/lib/catalogue-requests";
import { catalogueParams, libraryFilters } from "@/lib/library-filters";
import { Library } from "@/public-screens/library";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";
import { searchString } from "@/server/search-params";
import { pageTitle } from "@/lib/page-titles";

type Params = { searchParams: Promise<Record<string, string | string[] | undefined>> };
export async function generateMetadata({ searchParams }: Params) {
  const metadata = fixedPageMetadata("/library");
  const selected = libraryFilters(new URLSearchParams(searchString(await searchParams))).type;
  return selected === "template"
    ? {
        ...metadata,
        title: pageTitle("Document templates"),
        description: "Compare free and paid editable business templates for your Nigerian business.",
      }
    : metadata;
}

export default async function LibraryPage({ searchParams }: Params) {
  const search = searchString(await searchParams);
  const query = catalogueQuery(catalogueParams(libraryFilters(new URLSearchParams(search))));
  const [catalogue, coverage] = await Promise.all([
    readForPage<CataloguePage>(`/public/catalogue?${query}`, ListPublicCatalogueResponse),
    readForPage<PublicCoverage>("/public/coverage", GetPublicCoverageResponse),
  ]);
  return (
    <Library
      initialSearch={search}
      initialCatalogue={catalogue.ok ? catalogue.data : undefined}
      initialCoverage={coverage.ok ? coverage.data : undefined}
    />
  );
}
