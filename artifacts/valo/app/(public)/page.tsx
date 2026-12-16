import { headers } from "next/headers";
import type { PublicHome } from "@workspace/api-client-react";
import { GetPublicHomeResponse } from "@workspace/api-zod";
import { SignedInRedirect } from "@/islands/signed-in-redirect";
import {
  extractNodeText,
  faqStructuredData,
  StructuredData,
  websiteStructuredData,
} from "@/components/structured-data";
import { industryLabel } from "@/lib/library-filters";
import { metadataOrigin } from "@/lib/public-metadata";
import { Home, homeFaqEntries } from "@/public-screens/home";
import {
  HomeChecker,
  HomeFeatured,
  HomeIndustries,
  HomePricing,
  HomeTopics,
} from "@/public-screens/home-sections";
import { checkerAvailability, readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/");

/** The anonymous page and its public data sections render on the server. Signed-in visitors resume
 * their workspace after the identity provider is ready. Each section has its own browse fallback. */
export default async function HomePage() {
  const [home, rules] = await Promise.all([
    readForPage<PublicHome>("/public/home", GetPublicHomeResponse),
    checkerAvailability(),
  ]);
  const status = home.ok ? home.data.status : undefined;
  const coverage = home.ok ? home.data.coverage : undefined;
  const featured = home.ok ? home.data.featuredTemplates : [];
  const topics = home.ok ? home.data.guidanceTopics : [];
  const freeTemplates = home.ok ? home.data.freeTemplatesTotal : undefined;
  const industries = new Map(coverage ? coverage.industries.map((i) => [i.slug, i.title]) : []);
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  const livePayments = status ? status.livePaymentsEnabled : null;
  const faqData = faqStructuredData(
    homeFaqEntries(livePayments).map(([question, answer]) => ({
      question,
      answer: extractNodeText(answer),
    })),
  );
  return (
    <>
      {origin && (
        <>
          <StructuredData data={websiteStructuredData(origin)} {...(nonce ? { nonce } : {})} />
          <StructuredData data={faqData} {...(nonce ? { nonce } : {})} />
        </>
      )}
      <SignedInRedirect />
      <Home
        rules={rules}
        templates={status?.publishedTemplates}
        industriesCount={coverage?.industries.length}
        livePayments={livePayments}
        paused={status ? status.backgroundJobsPaused : true}
        sections={{
          industries: <HomeIndustries coverage={coverage} />,
          checker: <HomeChecker rules={rules} />,
          featured: (
            <HomeFeatured
              status={status}
              items={featured.map((card) => ({
                ...card,
                industryLabel: industryLabel(card.item.industry, industries),
              }))}
            />
          ),
          topics: <HomeTopics items={topics} />,
          pricing: <HomePricing freeTemplates={freeTemplates} status={status} />,
        }}
      />
    </>
  );
}
