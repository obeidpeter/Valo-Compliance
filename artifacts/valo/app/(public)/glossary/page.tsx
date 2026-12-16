import { headers } from "next/headers";
import { BreadcrumbsView } from "@/components/breadcrumbs-view";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { StructuredData, breadcrumbStructuredData } from "@/components/structured-data";
import { BusinessTerms } from "@/islands/business-terms";
import { BUSINESS_TERMS, glossaryTermId } from "@/lib/glossary-terms";
import { metadataOrigin } from "@/lib/public-metadata";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/glossary");

export default async function Glossary() {
  const [requestHeaders, origin] = [await headers(), metadataOrigin()];
  const nonce = requestHeaders.get("x-valo-nonce") ?? "";
  return (
    <div className="mx-auto max-w-5xl px-5 py-10 sm:py-14 lg:px-8">
      {origin && (
        <>
          <StructuredData
            data={breadcrumbStructuredData(origin, [
              { name: "Home", path: "/" },
              { name: "Help", path: "/help" },
              { name: "Business glossary", path: "/glossary" },
            ])}
            nonce={nonce}
          />
          <StructuredData
            data={{
              "@context": "https://schema.org",
              "@type": "DefinedTermSet",
              name: "Business terms in plain English",
              url: `${origin}/glossary`,
              inLanguage: "en-NG",
              hasDefinedTerm: BUSINESS_TERMS.map(([term, definition]) => ({
                "@type": "DefinedTerm",
                name: term,
                description: definition,
                url: `${origin}/glossary#${glossaryTermId(term)}`,
              })),
            }}
            nonce={nonce}
          />
        </>
      )}
      <BreadcrumbsView
        linkComponent={PublicLink}
        className="mb-6"
        items={[
          { label: "Home", href: "/" },
          { label: "Help", href: "/help" },
          { label: "Business glossary" },
        ]}
      />
      <PageHeader eyebrow="Business glossary" title="Business terms in plain English">
        Look up the words you see on forms, invoices and official pages. Use the links to check the details
        for your own situation.
      </PageHeader>
      <BusinessTerms />
    </div>
  );
}
