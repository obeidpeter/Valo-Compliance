import { ArrowRight, Check } from "lucide-react";
import type { BuildStatus, CataloguePage, PublicBundleOffer } from "@workspace/api-client-react";
import {
  GetBuildStatusResponse,
  ListPublicBundlesResponse,
  ListPublicCatalogueResponse,
} from "@workspace/api-zod";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { formatCount, formatNaira, formatPercent } from "@/lib/format";
import { launchedSite } from "@/lib/launch";
import { templateMode } from "@/lib/library-filters";
import { PaymentsStatus } from "@/islands/payments-status";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/pricing");

export default async function Pricing() {
  const [status, freeTemplates, paidPage1, bundlesRead] = await Promise.all([
    readForPage<BuildStatus>("/public/status", GetBuildStatusResponse),
    readForPage<CataloguePage>(
      "/public/catalogue?type=template&access=free&page=1",
      ListPublicCatalogueResponse,
    ),
    readForPage<CataloguePage>(
      "/public/catalogue?type=template&access=premium&sort=name&page=1",
      ListPublicCatalogueResponse,
    ),
    readForPage<PublicBundleOffer[]>("/public/bundles", ListPublicBundlesResponse),
  ]);
  const bundles = bundlesRead.ok ? bundlesRead.data : [];
  const freeCount = freeTemplates.ok ? freeTemplates.data.total : undefined;
  const paidItems = (paidPage1.ok ? paidPage1.data.items : []).filter((item) => item.type === "template");
  const paidCount = paidPage1.ok ? paidPage1.data.total : undefined;
  const hasMorePaid = typeof paidCount === "number" && paidCount > paidItems.length;
  const pricedAmounts = !hasMorePaid
    ? paidItems
        .map((item) => item.amountKobo)
        .filter((amount): amount is number => typeof amount === "number" && amount > 0)
    : [];
  const minPrice = pricedAmounts.length ? Math.min(...pricedAmounts) : undefined;
  const maxPrice = pricedAmounts.length ? Math.max(...pricedAmounts) : undefined;

  return (
    <div className="mx-auto max-w-5xl px-5 py-14 lg:px-8">
      <PageHeader eyebrow="Pricing" title="Free and paid templates">
        Free editions are labelled Free. Each paid edition with an offer shows its one-time price in naira and
        the licence for using that edition.
      </PageHeader>
      <div className="directory-grid md:grid-cols-2">
        <div className="bg-card p-6 sm:p-8">
          <h2 className="font-display text-3xl">Choose a template</h2>
          <p className="mt-3 text-muted-foreground">
            Open a template to check its file format and terms. Sign in to download a free edition or find an
            edition you already own in My templates.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <PublicLink href="/library?type=template&access=free" className="btn btn-primary">
              Browse free templates
            </PublicLink>
            <PublicLink href="/library?type=template&access=premium" className="btn btn-ghost">
              View paid editions and prices
            </PublicLink>
          </div>
        </div>
        <div className="bg-accent p-6 sm:p-8">
          <h2 className="eyebrow">Payments</h2>
          <PaymentsStatus live={status.ok ? status.data.livePaymentsEnabled : null} />
          <p className="mt-3 text-muted-foreground">
            You can check requirements without an account. Sign in to save a result or a document.{" "}
            {launchedSite() ? null : "Use made-up business details on this preview."}
          </p>
        </div>
      </div>

      <section className="mt-10 grid gap-6 md:grid-cols-2" aria-labelledby="pricing-comparison-heading">
        <h2 id="pricing-comparison-heading" className="sr-only">
          What is free and what is paid
        </h2>
        <div className="surface p-6 sm:p-7" data-testid="card-pricing-free">
          <p className="eyebrow">Always free</p>
          <h3 className="font-display mt-2 text-2xl">Guidance, checks and free templates</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {freeCount !== undefined
              ? `${formatCount(freeCount)} free ${freeCount === 1 ? "template" : "templates"} currently published, with no subscription required.`
              : "Browse published guides, check requirements and use free templates with no subscription."}
          </p>
          <ul className="mt-4 grid gap-2.5 text-sm">
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>All published practical guides, industry introductions and regulatory guides</span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>Official sources, personal tasks and saved checks where rule coverage is available</span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>Guided drafts, Word and PDF files, browser printing and calendar due-date alerts</span>
            </li>
          </ul>
        </div>
        <div className="surface p-6 sm:p-7" data-testid="card-pricing-paid">
          <p className="eyebrow">One-time edition price</p>
          <h3 className="font-display mt-2 text-2xl">Paid templates</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            {paidCount !== undefined && minPrice !== undefined && maxPrice !== undefined
              ? `${formatCount(paidCount)} paid ${paidCount === 1 ? "template" : "templates"} published, from ${formatNaira(minPrice)}${maxPrice > minPrice ? ` to ${formatNaira(maxPrice)}` : ""} per edition.`
              : paidCount !== undefined && paidCount > 0
                ? `${formatCount(paidCount)} paid ${paidCount === 1 ? "template" : "templates"} published. Pay once per edition in naira — no recurring subscription or wallet required.`
                : "Pay once per edition in naira. No recurring subscription or wallet required."}
          </p>
          <ul className="mt-4 grid gap-2.5 text-sm">
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                One-time payment per template edition, with licence and tax terms shown before paying
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                Download the original file in its listed format from My templates while you have access
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span>
                Supported guided templates also unlock question-by-question drafting in your workspace
              </span>
            </li>
          </ul>
        </div>
      </section>

      {bundles.length > 0 && (
        <section
          id="bundles"
          className="mt-12 scroll-mt-24"
          aria-labelledby="pricing-bundles-heading"
          data-testid="section-pricing-bundles"
        >
          <p className="eyebrow">Template bundles</p>
          <h2 id="pricing-bundles-heading" className="font-display mt-2 text-3xl">
            Curated multi-template bundles
          </h2>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Buy related paid templates together in one purchase with one shared licence.
          </p>
          <ul className="mt-5 grid gap-5 md:grid-cols-2">
            {bundles.map((bundle) => (
              <li
                key={bundle.id}
                className="surface flex flex-col justify-between gap-4 p-6"
                data-testid="card-pricing-bundle"
              >
                <div>
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-display text-2xl">{bundle.title}</h3>
                    <span className="font-display text-2xl tabular-nums">
                      {formatNaira(bundle.amountKobo)}
                    </span>
                  </div>
                  {bundle.savingsKobo !== null && bundle.savingsPercent !== null && (
                    <p className="mt-1 text-xs font-medium text-primary">
                      Save {formatNaira(bundle.savingsKobo)} ({formatPercent(bundle.savingsPercent * 100)})
                      compared with buying separately
                      {bundle.retailAmountKobo !== null ? ` (${formatNaira(bundle.retailAmountKobo)})` : ""}
                    </p>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">{bundle.taxTreatment}</p>
                  <p className="mt-4 text-xs font-medium uppercase tracking-wider text-muted-foreground">
                    Includes {formatCount(bundle.templates.length)} templates
                  </p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
                    {bundle.templates.map((template) => (
                      <li key={template.edition}>
                        {template.slug ? (
                          <PublicLink
                            href={"/library/" + encodeURIComponent(template.slug)}
                            className="text-primary underline underline-offset-4"
                          >
                            {template.title}
                          </PublicLink>
                        ) : (
                          template.title
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="pt-2">
                  <PublicLink
                    href="/workspace/purchases?view=bundles#bundle-choices"
                    className="btn btn-primary btn-sm"
                  >
                    Open bundle in workspace <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </PublicLink>
                  <p className="mt-1.5 text-xs text-muted-foreground">Sign in required to purchase.</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {paidItems.length > 0 && (
        <section
          className="mt-12"
          aria-labelledby="pricing-editions-heading"
          data-testid="section-paid-prices"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="eyebrow">Current paid editions</p>
              <h2 id="pricing-editions-heading" className="font-display mt-2 text-3xl">
                Published paid template prices
              </h2>
            </div>
            <PublicLink
              href="/library?type=template&access=premium"
              className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary hover:underline underline-offset-4"
            >
              Filter and search all paid templates <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </PublicLink>
          </div>
          <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
            Select any template to read its full description, preview and licence terms before deciding.
          </p>
          <div className="mt-5 overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-secondary/70">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Template
                  </th>
                  <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">
                    Format
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    One-time price
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {paidItems.map((item) => (
                  <tr key={item.id} className="hover:bg-secondary/40">
                    <td className="px-4 py-3">
                      <PublicLink
                        href={"/library/" + encodeURIComponent(item.slug)}
                        className="font-medium text-primary hover:underline underline-offset-4"
                      >
                        {item.title}
                      </PublicLink>
                      <p className="mt-1 text-xs font-medium text-muted-foreground">
                        {templateMode(item)}
                        <span className="sm:hidden">
                          {" · "}
                          {item.downloadFormat === "docx"
                            ? "Word (.docx)"
                            : item.downloadFormat === "pdf"
                              ? "PDF"
                              : "Format on page"}
                        </span>
                      </p>
                      {item.summary && (
                        <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{item.summary}</p>
                      )}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-muted-foreground sm:table-cell">
                      {item.downloadFormat === "docx"
                        ? "Word (.docx)"
                        : item.downloadFormat === "pdf"
                          ? "PDF"
                          : "Listed on page"}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right font-medium tabular-nums">
                      {typeof item.amountKobo === "number" ? formatNaira(item.amountKobo) : "Check edition"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hasMorePaid && paidCount !== undefined && (
            <p className="mt-3 text-sm text-muted-foreground">
              Showing the first {formatCount(paidItems.length)} of {formatCount(paidCount)} paid templates.{" "}
              <PublicLink
                href="/library?type=template&access=premium"
                className="font-medium text-primary underline underline-offset-4"
              >
                View all paid templates
              </PublicLink>
            </p>
          )}
        </section>
      )}
    </div>
  );
}
