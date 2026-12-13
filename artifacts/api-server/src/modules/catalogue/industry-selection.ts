/** Reading suggestions only. A match changes ordering, never release eligibility,
 * industry classification, or a requirements decision. Use titles for national
 * guides because the staff-library ID differs across environments. A rename
 * drops a suggestion until the new text is checked. */
const collection = "What should I explain before collecting customer information?";
const records = "Keep company accounting records that explain the transactions";
const supplier = "What should I agree with a supplier handling customer data?";
const prices = "What price and transaction details should customers receive?";
const service = "How should I handle unfair terms, cancellations and poor service?";
const hygiene = "Turn a food hygiene checklist into useful evidence";
const batch = "Make a food batch traceable before a problem occurs";
const staff = "Put agreed employment particulars in a clear record";
const requests = "How should my business handle a request about someone's data?";
const name = "Check the name you trade under";
type Selection = { templates: readonly number[]; reading: readonly string[] };
const selections: Record<string, Selection> = {
  "retail-wholesale": { templates: [7, 3, 4, 9], reading: [prices, service] },
  "packaged-food-manufacturing": {
    templates: [37, 36, 7, 35],
    reading: [batch, "Prepare a food facility inspection file"],
  },
  "restaurants-hospitality": { templates: [37, 38, 9, 3], reading: [hygiene, prices] },
  "technology-software": { templates: [23, 31, 30, 13], reading: [supplier, collection] },
  "professional-services": { templates: [14, 22, 23, 1], reading: [service, records] },
  "beauty-personal-care": { templates: [9, 33, 3, 29], reading: [prices, collection] },
  "general-manufacturing": { templates: [35, 38, 33, 7], reading: [staff, records] },
  construction: { templates: [23, 2, 33, 34], reading: [staff, service] },
  "real-estate": { templates: [39, 38, 3, 13], reading: [service, collection] },
  "logistics-transport": { templates: [5, 38, 34, 1], reading: [prices, staff] },
  agriculture: { templates: [7, 18, 5, 38], reading: [records, staff] },
  "fashion-textiles": { templates: [2, 4, 5, 7], reading: [prices, service] },
  "media-creative": { templates: [22, 23, 21, 2], reading: [service, collection] },
  education: { templates: [29, 11, 34, 3], reading: [collection, requests] },
  healthcare: { templates: [32, 34, 29, 35], reading: [requests, supplier] },
  "financial-services": { templates: [31, 32, 9, 35], reading: [supplier, requests] },
  energy: { templates: [33, 34, 38, 23], reading: [staff, records] },
  "import-export": { templates: [4, 18, 7, 5], reading: [records, prices] },
  "e-commerce": { templates: [1, 5, 30, 29], reading: [prices, collection] },
  other: { templates: [1, 2, 3, 8], reading: [name, records] },
};

function forIndustry(slug: string) {
  return Object.hasOwn(selections, slug) ? selections[slug] : undefined;
}

export function suggestedPosition(
  slug: string,
  item: { type: string; title: string; templateNumber?: string },
) {
  const selection = forIndustry(slug);
  if (!selection) return 0;
  const slot =
    item.type === "template"
      ? selection.templates.indexOf(Number(item.templateNumber?.slice(4)))
      : item.type === "guidance"
        ? selection.reading.indexOf(item.title)
        : -1;
  return slot < 0 ? 0 : 5 - slot;
}

type CardInput = {
  id: string;
  slug: string;
  title: string;
  kind: string;
  publicationMethod?: string | undefined;
  industrySlugs: string[];
  summary: string;
  reviewedAt: string;
  sources: readonly unknown[];
  body: string;
};
/** Project only already released rows. The full article still uses its own eligibility check. */
export function resourceSummaries(released: readonly CardInput[], industry?: string) {
  const selection = industry ? forIndustry(industry) : undefined;
  return released
    .filter(
      (row) =>
        !industry ||
        row.industrySlugs.includes(industry) ||
        (row.kind === "guidance" && row.industrySlugs.length === 0 && selection?.reading.includes(row.title)),
    )
    .map(
      ({ id, slug, title, kind, publicationMethod, industrySlugs, summary, reviewedAt, sources, body }) => ({
        id,
        slug,
        title,
        kind,
        industrySlugs,
        summary,
        reviewedAt,
        sourceCount: sources.length,
        ...(publicationMethod ? { publicationMethod } : {}),
        ...(industry && kind === "industry_introduction" ? { introduction: body } : {}),
      }),
    );
}
