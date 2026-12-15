import type { CataloguePage, ResourceSummary } from "@workspace/api-client-react";
import { ArrowRight } from "lucide-react";
import { PublicLink as Link } from "./public-link";
import { formatNaira } from "@/lib/format";

// Only the task frame is editorial. Every destination and edition is picked
// from the current, release-filtered results for this industry.
const projects: Record<string, readonly [string, string, string]> = {
  "retail-wholesale": [
    "Restock a shop",
    "Count what is in stock and compare it with your last delivery.",
    "TPL-07",
  ],
  "packaged-food-manufacturing": [
    "Trace a batch",
    "Start with one batch and follow it from ingredients to dispatch.",
    "TPL-07",
  ],
  "restaurants-hospitality": [
    "Prepare for the next shift",
    "Record the areas checked and name the person handling each follow-up.",
    "TPL-37",
  ],
  "technology-software": [
    "Agree a software project",
    "List the milestones, deliverables and handover conditions.",
    "TPL-23",
  ],
  "professional-services": [
    "Scope a client engagement",
    "Set out the work, fee and acceptance criteria before starting.",
    "TPL-14",
  ],
  "beauty-personal-care": [
    "Handle a customer concern",
    "Keep the appointment, issue and agreed follow-up together.",
    "TPL-09",
  ],
  "general-manufacturing": [
    "Document a production run",
    "Describe the steps and the checks your team actually uses.",
    "TPL-35",
  ],
  construction: [
    "Price a building job",
    "Write down the scope, materials and exclusions before quoting.",
    "TPL-02",
  ],
  "real-estate": [
    "Review a property handover",
    "Match the agreed terms to the premises and flag open questions.",
    "TPL-39",
  ],
  "logistics-transport": [
    "Complete a delivery",
    "Link the consignment, recipient and handover record.",
    "TPL-05",
  ],
  agriculture: ["Track a harvest", "Record the lot, quantity, storage location and dispatch.", "TPL-07"],
  "fashion-textiles": [
    "Quote for a custom order",
    "Separate fabric, labour, alterations and delivery.",
    "TPL-02",
  ],
  "media-creative": [
    "Prepare a creative brief",
    "Agree on the formats, revisions and delivery dates.",
    "TPL-22",
  ],
  education: [
    "Bring a staff member on board",
    "Prepare the first-day documents, equipment and introductions.",
    "TPL-11",
  ],
  healthcare: [
    "Review record handling",
    "Identify who keeps each type of record and who reviews it. Leave patient details out of Valo.",
    "TPL-32",
  ],
  "financial-services": [
    "Review an outsourced service",
    "Identify the records involved and who handles them. Leave client account details out of Valo.",
    "TPL-31",
  ],
  energy: ["Prepare a site visit", "Record agreed checks, who is responsible and follow-up work.", "TPL-33"],
  "import-export": [
    "Place a supplier order",
    "Match product references, quantities and agreed delivery terms.",
    "TPL-04",
  ],
  "e-commerce": [
    "Fulfil an online order",
    "Check the order against the invoice and delivery details.",
    "TPL-01",
  ],
  other: [
    "Bill a customer",
    "Agree the price, record the work and keep the sales documents together.",
    "TPL-01",
  ],
};
export function IndustryToolkit({
  slug,
  guides,
  templates,
  reading,
}: {
  slug: string;
  guides: ResourceSummary[];
  templates: CataloguePage["items"];
  reading: ResourceSummary[];
}) {
  const project = Object.hasOwn(projects, slug) ? projects[slug] : undefined;
  if (!project) return null;
  const file = templates.find((t) => t.type === "template" && t.templateNumber === project[2]);
  const guide = guides[0],
    reference = reading[0];
  const resource = (r: ResourceSummary) =>
    "/resources/" + encodeURIComponent(r.slug) + "?fromIndustry=" + encodeURIComponent(slug);
  const links = [
    ...(guide ? [{ label: "Work through an example", title: guide.title, href: resource(guide) }] : []),
    ...(file
      ? [
          {
            label:
              file.access === "free"
                ? "Free template"
                : file.amountKobo !== undefined
                  ? "Template · " + formatNaira(file.amountKobo)
                  : "View template",
            title: file.title,
            href: "/library/" + encodeURIComponent(file.slug),
          },
        ]
      : []),
    ...(reference
      ? [{ label: "Read related guidance", title: reference.title, href: resource(reference) }]
      : []),
  ];
  if (!links.length) return null;
  return (
    <section className="mb-8 rounded-lg bg-sidebar p-5 sm:p-7" aria-labelledby="sector-toolkit">
      <p className="eyebrow">Industry toolkit</p>
      <h2 className="mt-2 font-display text-3xl" id="sector-toolkit">
        {project[0]}
      </h2>
      <p className="mt-2 max-w-prose text-sm leading-relaxed">{project[1]}</p>
      <ol className="mt-4 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))]">
        {links.map((link) => (
          <li key={link.href}>
            <Link
              href={link.href}
              className="group flex h-full flex-col justify-between gap-2 rounded-md border border-border bg-card p-4 hover:border-primary"
            >
              <span className="text-xs text-muted-foreground">{link.label}</span>
              <span className="flex items-center justify-between gap-2 text-sm font-semibold text-primary group-hover:underline">
                {link.title}
                <ArrowRight className="size-4 shrink-0" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
