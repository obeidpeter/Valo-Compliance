import { PageHeader } from "@/components/page-parts";
import { BusinessTerms } from "@/islands/business-terms";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/glossary");

export default function Glossary() {
  return (
    <div className="mx-auto max-w-5xl px-5 py-10 sm:py-14 lg:px-8">
      <PageHeader eyebrow="Business glossary" title="Business terms in plain English">
        Look up the words you see on forms, invoices and official pages. Use the links to check the details
        for your own situation.
      </PageHeader>
      <BusinessTerms />
    </div>
  );
}
