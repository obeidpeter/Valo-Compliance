"use client";

import { ArrowRight, BookOpen, FileText, Scale, Search, X } from "lucide-react";
import {
  useGetPublicCoverage,
  useListResourceSummaries,
  useListPublicCatalogue,
  getListResourceSummariesQueryKey,
  getListPublicCatalogueQueryKey,
  type CataloguePage,
  type PublicCoverage,
  type ResourceSummary,
} from "@workspace/api-client-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { SharePageButton } from "@/components/share-page-button";
import { useBrowseOnly } from "@/islands/public-providers";
import { IndustryToolkit } from "@/components/industry-toolkit";
import { GuidanceTabs } from "@/components/guidance-tabs";
import { PublicLink as Link } from "@/components/public-link";
import { EmptyState, ErrorState, Notice, PageHeader, Skel } from "@/components/states";
import { PlainText, ResourceCard, liveContent } from "@/components/resource-parts";
import { industryTemplatesParams } from "@/lib/catalogue-requests";
import { formatCount, formatNaira } from "@/lib/format";
import { industryShortDescription } from "@/lib/industry-display";
import { industryName } from "@/lib/library-filters";
import { matchesClientSearch } from "@/lib/client-search";
import { fromServer } from "@/lib/server-data";
import { SEARCH_LENGTH } from "@/lib/page-filters";
import { useAddressFilters } from "@/lib/use-address-filters";
import { useSearchInput } from "@/lib/use-search-input";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";

const JUMP_LINK = "inline-flex min-h-11 items-center rounded-sm underline underline-offset-4";

/** What an industry page starts from: the reads the server made, each missing if it failed. */
export type IndustryReads = {
  coverage?: PublicCoverage | undefined;
  resources?: ResourceSummary[] | undefined;
};

/** The industries and how much released guidance each has, starting from what the server read; the
 * browser reads what the server could not (decision 0011). */
export function Industries({ initial }: { initial: IndustryReads }) {
  const coverage = useGetPublicCoverage({
    query: { retry: false, staleTime: 60000, ...(initial.coverage ? { initialData: initial.coverage } : {}) },
  });
  // The coverage response counts eligible articles by sector, excluding templates.
  // WEB-002: the search is kept in the page's address.
  const address = useAddressFilters("/industries");
  const query = address.draft;
  const searchRef = useSearchInput(address.setDraft);
  const allIndustries = coverage.data?.industries ?? [];
  const trimmed = query.trim().toLowerCase();
  const visibleIndustries = trimmed
    ? allIndustries.filter((ind) =>
        matchesClientSearch(`${industryName(ind.title)} ${ind.slug.replaceAll("-", " ")}`, trimmed),
      )
    : allIndustries;
  useSlashFocus(searchRef, { enabled: allIndustries.length > 1 });
  return (
    <div className="mx-auto max-w-7xl px-5 py-14 lg:px-8">
      <GuidanceTabs current="/industries" />
      <PageHeader eyebrow="Guidance" title="Guidance by industry">
        Each industry page brings together published guidance and any matching templates. Where nothing has
        been checked, the page says so.
      </PageHeader>
      {coverage.isLoading ? (
        <Skel className="h-64" />
      ) : coverage.isError ? (
        <ErrorState error={coverage.error} onRetry={() => coverage.refetch()} />
      ) : (
        <>
          {allIndustries.length > 1 && (
            <div className="mb-5 flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 sm:max-w-md">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={searchRef}
                  type="search"
                  className="field !pl-10"
                  aria-label="Filter industries"
                  aria-keyshortcuts="/"
                  placeholder="Find an industry (press /)"
                  value={query}
                  maxLength={SEARCH_LENGTH}
                  onChange={(e) => address.setDraft(e.target.value)}
                  data-testid="input-industry-search"
                />
              </div>
              {trimmed && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={address.clear}
                  data-testid="button-clear-industry-search"
                >
                  <X className="h-4 w-4" aria-hidden="true" /> Clear
                </button>
              )}
            </div>
          )}
          {visibleIndustries.length > 0 ? (
            <ul className="directory-grid sm:grid-cols-2 lg:grid-cols-4">
              {visibleIndustries.map((ind) => {
                const n = ind.publishedItems;
                const desc = industryShortDescription(ind.slug);
                return (
                  <li key={ind.slug} data-testid={"row-industry-" + ind.slug}>
                    <Link
                      href={"/industries/" + encodeURIComponent(ind.slug)}
                      className="group flex h-full items-start justify-between gap-3 bg-card px-5 py-6 transition-colors hover:bg-secondary/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-display text-2xl leading-tight">
                          {industryName(ind.title)}
                        </p>
                        {desc && <p className="mt-1.5 text-sm leading-snug text-muted-foreground">{desc}</p>}
                        <p className="mt-2 text-xs font-medium text-primary">
                          {n > 0 ? `${formatCount(n)} guide${n === 1 ? "" : "s"}` : "No guides yet"}
                        </p>
                      </div>
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                        aria-hidden
                      />
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="surface p-6 text-sm text-muted-foreground" role="status">
              <p>No industries match &ldquo;{query.trim()}&rdquo;.</p>
              <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={address.clear}>
                Show all industries
              </button>
            </div>
          )}
        </>
      )}
      {coverage.data?.ngoNotice && (
        <Notice className="mt-6" title="Nonprofits">
          {coverage.data.ngoNotice}
        </Notice>
      )}
    </div>
  );
}

/** An industry's released guidance and templates, starting from what the server read; the browser
 * reads what the server could not (decision 0011). */
export function IndustryDetail({
  slug,
  initial,
}: {
  slug: string;
  initial: IndustryReads & { templates?: CataloguePage | undefined };
}) {
  const coverage = useGetPublicCoverage({
    query: { retry: false, staleTime: 60000, ...(initial.coverage ? { initialData: initial.coverage } : {}) },
  });
  const res = useListResourceSummaries(
    { industry: slug },
    {
      query: {
        queryKey: getListResourceSummariesQueryKey({ industry: slug }),
        ...liveContent,
        ...fromServer(initial.resources),
      },
    },
  );
  const params = industryTemplatesParams(slug);
  const tpl = useListPublicCatalogue(params, {
    query: {
      queryKey: getListPublicCatalogueQueryKey(params),
      ...liveContent,
      ...fromServer(initial.templates),
    },
  });
  const browseOnly = useBrowseOnly();
  const ind = coverage.data?.industries.find((i) => i.slug === slug);
  const matching = (res.data ?? []).filter((r) => r.industrySlugs.includes(slug));
  const intro = matching.find((r) => r.kind === "industry_introduction");
  const guides = [
    ...matching.filter((r) => r.kind === "industry_pack"),
    ...matching.filter((r) => r.kind === "guide" || r.kind === "location_pack"),
  ];
  const regulations = matching.filter((r) => r.kind === "guidance");
  const reading = (res.data ?? []).filter((r) => r.kind === "guidance" && !r.industrySlugs.length);
  const templates = (tpl.data?.items ?? []).slice(0, 4);
  const showRegulatorySection = Boolean(ind) && !res.isLoading && !res.isError;
  if (coverage.isError || (coverage.data && !ind)) {
    return (
      <div className="mx-auto max-w-6xl px-5 py-14 lg:px-8">
        <PageHeader
          eyebrow="Industry"
          title={coverage.isError ? "Industry information unavailable" : "Industry not found"}
        />
        {coverage.isError && <ErrorState error={coverage.error} onRetry={() => coverage.refetch()} />}
        <Link href="/industries" className="btn btn-primary mt-4">
          Browse all industries
        </Link>
      </div>
    );
  }

  const industryTitle = industryName(ind?.title ?? slug.replace(/-/g, " "));
  const checkerSectorHref = browseOnly ? "/compliance" : "/checker?sector=" + encodeURIComponent(slug);
  const sectorAction = browseOnly ? "Browse business requirements" : "Check my requirements";

  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:py-14 lg:px-8">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Breadcrumbs
          linkComponent={Link}
          items={[
            { label: "Home", href: "/" },
            { label: "Industries", href: "/industries", testId: "link-industries" },
            { label: industryTitle },
          ]}
        />
        <SharePageButton title={`${industryTitle} — Valo`} />
      </div>
      <div className="mt-6">
        {coverage.isLoading ? (
          <Skel className="h-12 w-1/2" />
        ) : (
          <PageHeader eyebrow="Industry" title={industryTitle}>
            <div className="flex flex-wrap items-center gap-3">
              <Link href={checkerSectorHref} className="btn btn-primary btn-sm">
                <Scale className="h-4 w-4" aria-hidden="true" />
                {sectorAction}
              </Link>
              <nav
                aria-label="On this industry page"
                className="flex flex-wrap gap-x-5 text-sm font-medium text-primary"
              >
                <a className={JUMP_LINK} href="#ind-guidance">
                  Practical guides
                </a>
                <a className={JUMP_LINK} href="#ind-templates">
                  Templates
                </a>
                {showRegulatorySection && (
                  <a className={JUMP_LINK} href="#ind-rules">
                    Regulatory guidance
                  </a>
                )}
              </nav>
            </div>
          </PageHeader>
        )}
      </div>

      {ind && !res.isError && !tpl.isError && (
        <IndustryToolkit
          slug={slug}
          guides={guides}
          templates={tpl.data?.items ?? []}
          reading={[...regulations, ...reading]}
        />
      )}
      {intro && !res.isError && (
        <section
          className="mb-10 max-w-3xl border-l-2 border-primary/40 pl-5 sm:pl-7"
          aria-labelledby="industry-introduction"
        >
          <p className="eyebrow">Industry introduction</p>
          <h2 className="font-display mt-2 text-2xl" id="industry-introduction">
            {intro.title}
          </h2>
          <PlainText text={intro.introduction ?? intro.summary} className="mt-4 grid gap-4 leading-relaxed" />
        </section>
      )}
      <section aria-labelledby="ind-guidance" className="mt-2">
        <h2 id="ind-guidance" tabIndex={-1} className="flex items-center gap-2 font-display text-2xl">
          <BookOpen className="h-5 w-5 text-primary" aria-hidden /> Practical guides for this industry
        </h2>
        <div className="mt-4">
          {res.isLoading ? (
            <Skel className="h-32" />
          ) : res.isError ? (
            <ErrorState error={res.error} onRetry={() => res.refetch()} />
          ) : guides.length ? (
            <ul className="grid gap-3 md:grid-cols-2">
              {guides.map((r) => (
                <li key={r.id}>
                  <ResourceCard r={r} context={"?fromIndustry=" + encodeURIComponent(slug)} />
                </li>
              ))}
            </ul>
          ) : intro || regulations.length ? (
            <p className="text-sm text-muted-foreground">
              Further guides for this industry will appear here.
            </p>
          ) : (
            <EmptyState
              title="No guidance is published for this industry"
              action={
                <Link href={checkerSectorHref} className="btn btn-primary">
                  {sectorAction}
                </Link>
              }
            >
              Valo has no published guide for this industry yet. Check the official sources for your business
              activities and location.
            </EmptyState>
          )}
        </div>
      </section>

      <section aria-labelledby="ind-templates" className="mt-12">
        <h2 id="ind-templates" tabIndex={-1} className="flex items-center gap-2 font-display text-2xl">
          <FileText className="h-5 w-5 text-primary" aria-hidden /> Templates
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Start with these documents for common tasks. Select a title for its file, price and access options.
        </p>
        <div className="mt-4">
          {tpl.isLoading ? (
            <Skel className="h-32" />
          ) : tpl.isError ? (
            <ErrorState error={tpl.error} onRetry={() => tpl.refetch()} />
          ) : templates.length ? (
            <ul className="grid gap-3 md:grid-cols-2">
              {templates.map((t) => (
                <li key={t.id}>
                  <Link
                    href={"/library/" + encodeURIComponent(t.slug)}
                    className="surface block p-5 transition-colors hover:bg-secondary/60"
                    data-testid={"link-industry-template-" + t.slug}
                  >
                    <span className="pill pill-ink">
                      {t.industry === "All industries" ? "For all businesses" : "Industry template"}
                    </span>
                    {t.access && (
                      <span className="pill pill-ink ml-2">
                        {t.access === "free"
                          ? "Free"
                          : t.amountKobo === undefined
                            ? "Paid template"
                            : "One-time price " + formatNaira(t.amountKobo)}
                      </span>
                    )}
                    <p className="font-display mt-3 text-xl">{t.title}</p>
                    <p className="mt-1 text-sm text-muted-foreground">{t.summary}</p>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No templates for this industry yet"
              action={
                <>
                  <Link href={signUpFor(ANY_DOCUMENT)} className="btn btn-primary">
                    Create a document
                  </Link>
                  <Link href="/library?type=template" className="btn btn-ghost">
                    Browse all templates
                  </Link>
                </>
              }
            >
              You can make a private draft in your workspace or choose a template for all businesses.
            </EmptyState>
          )}
        </div>
        {tpl.data && tpl.data.total > templates.length && (
          <Link
            href={"/library?type=template&industry=" + encodeURIComponent(slug)}
            className="btn btn-ghost mt-4"
          >
            View all matching templates
          </Link>
        )}
      </section>
      {showRegulatorySection && (
        <section className="mt-12" aria-labelledby="ind-rules">
          <h2 id="ind-rules" tabIndex={-1} className="flex items-center gap-2 font-display text-2xl">
            <Scale className="h-5 w-5 text-primary" aria-hidden /> Regulatory guidance
          </h2>
          {regulations.length ? (
            <ul className="mt-4 grid gap-3 md:grid-cols-2">
              {regulations.map((r) => (
                <li key={r.id}>
                  <ResourceCard r={r} context={"?fromIndustry=" + encodeURIComponent(slug)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-sm">
              No regulatory guide is filed specifically under this industry. Other requirements may apply.
            </p>
          )}
          {reading.length > 0 && (
            <div className="mt-6">
              <h3 className="font-display text-xl">General guidance for related tasks</h3>
              <p className="mt-1 mb-3 text-sm text-muted-foreground">
                These national guides cover topics you may encounter. Check the scope and sources before
                acting.
              </p>
              <ul className="grid gap-3 md:grid-cols-2">
                {reading.map((r) => (
                  <li key={r.id}>
                    <ResourceCard r={r} context={"?fromIndustry=" + encodeURIComponent(slug)} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <Link
              href={"/library?type=guidance&industry=" + encodeURIComponent(slug)}
              className="btn btn-ghost"
            >
              Include guidance for all businesses
            </Link>
            <Link href={checkerSectorHref} className="btn btn-primary">
              {sectorAction}
            </Link>
          </div>
        </section>
      )}
    </div>
  );
}
