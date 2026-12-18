import { headers } from "next/headers";
import { BreadcrumbsView } from "@/components/breadcrumbs-view";
import { StructuredData, breadcrumbStructuredData } from "@/components/structured-data";
import { PublicLink } from "@/components/public-link";
import { PageHeader } from "@/components/page-parts";
import { TaskStart } from "@/islands/task-start";
import { SampleDocumentPreview } from "@/islands/sample-document-preview";
import { SampleSale, SampleSaleProvider } from "@/islands/sample-sale";
import { publicSampleInvoiceData } from "@/lib/sample-documents";
import { publicPages, metadataOrigin } from "@/lib/public-metadata";
import { publicDiscovery } from "@/server/page-api";

const tasks = {
  invoice: {
    lead: "Give the customer a clear total and a reference to use when paying. Try the sample without an account, then start a blank invoice for your own sale.",
    steps: [
      "Name the seller and customer. Give this invoice its own number and date.",
      "List each item, quantity and unit price. Show delivery and any agreed adjustments separately.",
      "Add the payment instructions and due date. Record each payment against the invoice and issue a receipt for that payment.",
    ],
    example:
      "Try changing the number of cartons. Choose a deposit to see how much the customer still owes, then preview the receipt.",
    action: "Start an invoice",
    related: /\binvoices?\b|\breceipts?\b/i,
    browse: "/library?type=template&access=free&q=invoice",
    browseTitle: "Find free invoice templates",
    next: "/quotation-template-nigeria",
    nextTitle: "Prepare a quotation first",
  },
  quotation: {
    lead: "Give a customer a price they can compare and accept. A quotation describes proposed work. An invoice asks the customer to pay.",
    steps: [
      "Identify the customer, job and quotation number. Include a date for the customer to respond by.",
      "Separate work, supplies and delivery. State what the price excludes and how you handle changes.",
      "Keep the accepted terms. In Sales and contacts you can mark a quotation accepted and create a linked invoice.",
    ],
    example:
      "Change the order size, turn the example quote into an invoice, then record a sample payment. Nothing is sent to a customer.",
    action: "Start a quotation",
    related: /\bquotations?\b|\bquotes?\b/i,
    browse: "/library?type=template&q=quotation",
    browseTitle: "Explore quotation templates",
    next: "/free-invoice-template-nigeria",
    nextTitle: "See an invoice example",
  },
  hire: {
    lead: "Use an offer letter to describe the role you are offering. Use an employment contract to set out the terms you intend to agree. Decide which document you need before you choose an edition.",
    steps: [
      "Collect the employer’s details, the job title, who the person reports to, the work location and the proposed start date.",
      "Write down the proposed pay, hours, leave, responsibilities and any points still being negotiated.",
      "Check the relevant guidance and have the proposed terms reviewed before signing. Keep the agreed copy and any later written changes together.",
    ],
    example:
      "A shop has offered a supervisor a role at its Ikeja branch. The start date is agreed, but weekend cover is still open. Record that question for discussion before settling the hours in the contract.",
    action: "Choose a hiring document",
    related: /employment|onboarding|offer letter/i,
    browse: "/library?type=template&q=employment",
    browseTitle: "Compare employment templates",
    next: "/resources?q=employment",
    nextTitle: "Read employment guidance",
  },
  registration: {
    lead: "Start with the name you trade under, who runs the business and what you do. Use these details to work out which questions to ask the Corporate Affairs Commission (CAC).",
    steps: [
      "List the exact names you use on your shop, invoices and website. Keep proposed names separate from names you already use.",
      "Gather any existing registration records. Note the structure, address, owners and activities you need to confirm.",
      "Compare your situation with the scope of the relevant guide. Check the steps and costs on the agency’s own website before applying.",
    ],
    example:
      "A tailor uses a personal name on receipts and a different trading name on a shop sign. Recording both makes it easier to ask which name and business structure the guidance covers.",
    action: "Explore registration",
    related: /registration|business name|name you trade|annual return/i,
    browse: "/library?type=guidance&q=registration",
    browseTitle: "Find registration guidance",
    next: "/compliance",
    nextTitle: "Explore official sources",
  },
  product: {
    lead: "Describe the product before looking for an application route. Check the specific instructions from the National Agency for Food and Drug Administration and Control (NAFDAC) for the product and activity.",
    steps: [
      "Record the product, its intended use, pack size and where it is made. Note whether you make, import, package or sell it.",
      "Group existing labels, supplier records and product details together. Keep a list of missing or uncertain information.",
      "Use the relevant guide to find the official source. Ask the authority to confirm the route before relying on any checklist or paying a fee.",
    ],
    example:
      "A food business packs dried fruit under two labels. A useful enquiry names the two pack sizes, identifies who packs them and asks whether the same instructions cover both.",
    action: "Explore product checks",
    related: /food|nafdac|product registration|batch|facility inspection/i,
    browse: "/library?type=guidance&q=NAFDAC",
    browseTitle: "Find product guidance",
    next: "/industries/packaged-food-manufacturing",
    nextTitle: "Explore packaged food manufacturing",
  },
};

export async function TaskPage({ task, path }: { task: keyof typeof tasks; path: string }) {
  const info = tasks[task];
  const title = publicPages[path]!.title.replace(/ — Valo$/, "");
  const origin = metadataOrigin();
  const [choices, requestHeaders] = await Promise.all([publicDiscovery(), headers()]);
  const relevant = choices.filter(
    (entry) =>
      (entry.path.startsWith("/resources/") || entry.path.startsWith("/library/")) &&
      info.related.test(entry.title),
  );
  const sales = task === "invoice" || task === "quotation";
  const { values, tables } = publicSampleInvoiceData();
  const link = "inline-flex min-h-11 items-center text-primary underline underline-offset-4 font-medium";
  return (
    <article className="mx-auto max-w-6xl px-5 py-10 sm:py-14 lg:px-8">
      {origin && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [
            { name: "Home", path: "/" },
            { name: "Help", path: "/help" },
            { name: title, path },
          ])}
          nonce={requestHeaders.get("x-valo-nonce") ?? ""}
        />
      )}
      <BreadcrumbsView
        linkComponent={PublicLink}
        className="mb-6"
        items={[{ label: "Home", href: "/" }, { label: "Help", href: "/help" }, { label: title }]}
      />
      <PageHeader eyebrow="Practical starting point" title={title}>
        {info.lead}
      </PageHeader>
      <div className="grid items-start gap-10 lg:grid-cols-[1.05fr_1fr]">
        <section aria-labelledby="steps-heading">
          <h2 className="font-display text-3xl" id="steps-heading">
            What to prepare
          </h2>
          <ol className="my-6 divide-y divide-border border-y border-border">
            {info.steps.map((text, index) => (
              <li key={text} className="flex gap-4 py-4 leading-relaxed">
                <span aria-hidden className="font-mono text-primary">
                  0{index + 1}
                </span>
                <span>{text}</span>
              </li>
            ))}
          </ol>
          {task === "hire" || task === "invoice" || task === "quotation" ? (
            <TaskStart label={info.action} task={task} />
          ) : (
            <div className="grid gap-3">
              <div className="flex flex-wrap gap-2">
                <PublicLink href="/checker" className="btn btn-primary">
                  Check my requirements
                </PublicLink>
                <PublicLink
                  href={
                    task === "product"
                      ? "/services?category=sector_approval"
                      : "/services?category=registration"
                  }
                  className="btn btn-ghost"
                >
                  Ask Valo staff about specialist help
                </PublicLink>
              </div>
              <p className="text-sm leading-relaxed text-muted-foreground">
                These prompts help you prepare a question. Only the authority can confirm the current
                procedure. Valo does not file an application here.
              </p>
            </div>
          )}
          <PublicLink href={info.browse} className={link + " mt-2"}>
            {info.browseTitle}
          </PublicLink>
          {task === "hire" && (
            <p className="text-sm text-muted-foreground">
              Some editions are paid. Check the price and licence on the template page. A sample cannot decide
              which terms apply to you.
            </p>
          )}
        </section>
        <section className="min-w-0" aria-labelledby="sample-heading">
          <h2 className="font-display text-3xl" id="sample-heading">
            Worked example
          </h2>
          <p className="my-4 leading-relaxed text-muted-foreground">{info.example}</p>
          {sales && (
            <SampleSaleProvider initial={task === "invoice" ? "invoice" : "quotation"}>
              <SampleSale
                initial={task === "invoice" ? "invoice" : "quotation"}
                issuer={values.issuerName!}
                recipient={values.recipientName!}
                product={tables.items![0]!.description!}
                unit={Number(tables.items![0]!.unitPriceKobo)}
                delivery={Number(tables.items![1]!.unitPriceKobo)}
              />
              <SampleDocumentPreview />
            </SampleSaleProvider>
          )}
          <PublicLink href={info.next} className={link + " mt-4"}>
            {info.nextTitle} →
          </PublicLink>
        </section>
      </div>
      {!!relevant.length && (
        <section className="mt-10 border-t border-border pt-6" aria-labelledby="task-related">
          <h2 className="font-display text-2xl" id="task-related">
            Related guides and templates
          </h2>
          <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
            {["/resources/", "/library/"]
              .flatMap((section) => relevant.filter((r) => r.path.startsWith(section)).slice(0, 3))
              .map((entry) => (
                <li key={entry.path}>
                  <PublicLink href={entry.path} className={link + " py-2"}>
                    {entry.title}
                  </PublicLink>
                </li>
              ))}
          </ul>
        </section>
      )}
      <nav aria-label="More help" className="mt-8 flex flex-wrap gap-x-6 border-t border-border pt-3 text-sm">
        <PublicLink href="/glossary" className={link}>
          Business glossary
        </PublicLink>
        <PublicLink href="/help" className={link}>
          All starting points
        </PublicLink>
      </nav>
    </article>
  );
}
