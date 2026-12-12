import type { PublicCoverage } from "@workspace/api-client-react";
import { GetPublicCoverageResponse } from "@workspace/api-zod";
import { Industries } from "@/public-screens/industries";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/industries");

export default async function IndustriesPage() {
  const coverage = await readForPage<PublicCoverage>("/public/coverage", GetPublicCoverageResponse);
  return (
    <Industries
      initial={{
        coverage: coverage.ok ? coverage.data : undefined,
      }}
    />
  );
}
