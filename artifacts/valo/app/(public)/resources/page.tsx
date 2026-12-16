import type { ResourceSummary } from "@workspace/api-client-react";
import { ListResourceSummariesResponse } from "@workspace/api-zod";
import { Resources } from "@/public-screens/resources";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/resources");

export default async function ResourcesPage() {
  const read = await readForPage<ResourceSummary[]>(
    "/public/resource-summaries",
    ListResourceSummariesResponse,
  );
  return <Resources initial={read.ok ? read.data : undefined} />;
}
