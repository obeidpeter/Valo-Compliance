"use client";

import { useEffect, useState } from "react";
import { useBrowseOnly } from "@/islands/public-providers";
import { useSearchParams } from "next/navigation";
import { ArrowRight, BookOpen, Clock, ExternalLink, FileX, Printer, Scale, Search, X } from "lucide-react";
import {
  useListResourceSummaries,
  useGetReleasedResource,
  getListResourceSummariesQueryKey,
  getGetReleasedResourceQueryKey,
  useListPublicCatalogue,
  getListPublicCatalogueQueryKey,
  type ReleasedResource,
  type ResourceSummary,
  type ReleasedResourceKind,
  type CataloguePage,
} from "@workspace/api-client-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { GuidanceTabs } from "@/components/guidance-tabs";
import { PublicLink as Link } from "@/components/public-link";
import { EmptyState, ErrorState, Notice, PageHeader, Skel } from "@/components/states";
import { safeExternalHref } from "@/lib/safe-href";
import {
  KIND_LABEL,
  PlainText,
  ResourceCard,
  citationLabel,
  estimateReadingMinutes,
  plainTextHeadings,
  resourceCheckLabel,
  liveContent,
} from "@/components/resource-parts";
import { describeError } from "@/lib/describe-error";
import { matchesClientSearch } from "@/lib/client-search";
import { formatCount, formatDay } from "@/lib/format";
import { industryName } from "@/lib/library-filters";
import { useIdentity } from "@/islands/identity-store";
import { practicalGuideJourney, guideFileParams, type PracticalJourney } from "@/lib/practical-guide-journey";
import { startPath } from "@/lib/landing-tasks";
import { fromServer } from "@/lib/server-data";
import { SEARCH_LENGTH, filteredHref, pickedFilter, typedSearch } from "@/lib/page-filters";
import { useAddressFilters } from "@/lib/use-address-filters";
import { useSearchInput } from "@/lib/use-search-input";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";
import { updatedLine } from "@/lib/library-change";
import { pageHeadings, relatedTemplatesHint, sourceLine } from "@/lib/guidance-record";

/** The guides page's filters beside its search (WEB-002: all are kept in its address). */
const GUIDE_FILTERS = ["industry", "kind"] as const;

/** The released resources, starting from what the server read; the browser reads them itself when
 * the server could not, and every 60 seconds after (decision 0011). */
export function Resources({ initial }: { initial?: ResourceSummary[] | undefined }) {
  const browseOnly = useBrowseOnly();
  const q = useListResourceSummaries(undefined, {
    query: { queryKey: getListResourceSummariesQueryKey(), ...liveContent, ...fromServer(initial) },
  });
  const items = q.data ?? [];
  const address = useAddressFilters("/resources", GUIDE_FILTERS);
  const selectedIndustry = address.filters.industry,
    selectedKind = address.filters.kind,
    searchQuery = address.draft;
  const searchRef = useSearchInput(address.setDraft);
  const industries = [...new Set(items.flatMap((r) => r.industrySlugs))].sort();
  const availableKinds = [...new Set(items.map((r) => r.kind))].filter(
    (kind): kind is ReleasedResourceKind => kind in KIND_LABEL,
  );
  const hasGeneral = items.some((r) => r.industrySlugs.length === 0);
  const filterCount = Number(!!selectedIndustry) + Number(!!selectedKind);
  const [showFilters, setFiltersOpen] = useState(filterCount > 0);
  const selected = selectedIndustry;
  const missingIndustry =
    selected && !industries.includes(selected) && !(selected === "general" && hasGeneral);
  const missingKind = selectedKind && !availableKinds.includes(selectedKind as ReleasedResourceKind);
  const trimmedSearch = searchQuery.trim().toLowerCase();
  const visible = items.filter((r) => {
    if (selected) {
      const industryMatch =
        selected === "general" ? r.industrySlugs.length === 0 : r.industrySlugs.includes(selected);
      if (!industryMatch) return false;
    }
    if (selectedKind && r.kind !== selectedKind) return false;
    if (trimmedSearch) {
      const haystack = `${r.title} ${r.summary} ${r.industrySlugs.join(" ").replaceAll("-", " ")} ${KIND_LABEL[r.kind] ?? r.kind}`;
      if (!matchesClientSearch(haystack, trimmedSearch)) return false;
    }
    return true;
  });
  useEffect(() => {
    if (items.length === 0) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items.length, searchRef]);
  const hasActiveFilter = Boolean(selected || selectedKind || trimmedSearch);
  return (
    <div className="mx-auto max-w-7xl px-5 py-7 sm:py-14 lg:px-8">
      <GuidanceTabs current="/resources" />
      <PageHeader eyebrow="Guidance" title="Guides">
        Find steps for everyday business tasks and links to official sources.
      </PageHeader>
      {q.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          {[0, 1, 2, 3].map((i) => (
            <Skel key={i} className="h-36" />
          ))}
        </div>
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length > 0 ? (
        <>
          <div className="mb-5 flex flex-wrap items-end gap-3">
            <div className="relative min-w-0 w-full sm:flex-1 sm:max-w-md">
              <label htmlFor="guide-search" className="label">
                Search guides
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  ref={searchRef}
                  id="guide-search"
                  type="search"
                  className="field !pl-10"
                  aria-keyshortcuts="/"
                  placeholder="Search by topic or keyword"
                  value={searchQuery}
                  maxLength={SEARCH_LENGTH}
                  onChange={(e) => address.setDraft(e.target.value)}
                  data-testid="input-guide-search"
                />
              </div>
            </div>
            {(availableKinds.length > 1 || industries.length > 0 || filterCount > 0) && (
              <button
                type="button"
                className="btn btn-secondary btn-sm sm:hidden"
                aria-expanded={showFilters}
                aria-controls="guide-filters"
                onClick={() => setFiltersOpen((open) => !open)}
              >
                Filters{filterCount > 0 ? ` (${filterCount} active)` : ""}
              </button>
            )}
            <div id="guide-filters" className={`${showFilters ? "grid" : "hidden"} w-full gap-3 sm:contents`}>
              {(availableKinds.length > 1 || selectedKind) && (
                <div>
                  <label htmlFor="guide-kind" className="label">
                    Filter by guide type
                  </label>
                  <select
                    className="field min-w-0 sm:min-w-[12rem]"
                    id="guide-kind"
                    value={selectedKind}
                    onChange={(e) => address.go({ kind: e.target.value })}
                    data-testid="select-guide-kind"
                  >
                    <option value="">All guide types</option>
                    {missingKind && <option value={selectedKind}>{selectedKind} (no guides)</option>}
                    {availableKinds.map((kind) => (
                      <option key={kind} value={kind}>
                        {KIND_LABEL[kind]}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {(industries.length > 0 || selected) && (
                <div>
                  <label htmlFor="guide-industry" className="label">
                    Filter guides by industry
                  </label>
                  <select
                    className="field min-w-0 sm:min-w-[12rem]"
                    id="guide-industry"
                    value={selected}
                    onChange={(e) => address.go({ industry: e.target.value })}
                  >
                    <option value="">All industries</option>
                    {missingIndustry && (
                      <option value={selected}>
                        {industryName(selected.replaceAll("-", " "))} (no guides)
                      </option>
                    )}
                    {hasGeneral && <option value="general">General business</option>}
                    {industries.map((slug) => (
                      <option key={slug} value={slug}>
                        {industryName(slug.replaceAll("-", " "))}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {hasActiveFilter && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={address.clear}
                data-testid="button-clear-guide-filters"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Clear
              </button>
            )}
          </div>
          <p
            className="mb-4 text-sm text-muted-foreground"
            aria-live="polite"
            data-testid="text-resource-count"
          >
            {formatCount(visible.length)} guide{visible.length === 1 ? "" : "s"}
          </p>
          {visible.length > 0 ? (
            <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {visible.map((r) => (
                <li key={r.id} data-testid={"card-resource-" + r.id}>
                  <ResourceCard
                    r={r}
                    context={filteredHref("", { industry: selected, kind: selectedKind, q: searchQuery })}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className="surface p-6 text-sm text-muted-foreground" role="status">
              <p>No guides match your current search or filter.</p>
              <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={address.clear}>
                Show all guides
              </button>
            </div>
          )}
        </>
      ) : (
        <div className="grid gap-4">
          <EmptyState
            mark={<BookOpen className="h-5 w-5 text-muted-foreground" />}
            title="No guides are published yet"
            action={
              <>
                <Link
                  href={browseOnly ? "/industries" : "/checker"}
                  className="btn btn-primary"
                  data-testid="link-empty-checker"
                >
                  {browseOnly ? "Browse industries" : "Check my requirements"}
                </Link>
                <Link href="/compliance" className="btn btn-ghost">
                  Official sources
                </Link>
              </>
            }
          >
            Find the authority responsible for your topic in the official sources list.
          </EmptyState>
          <Notice title="Need a document instead?">
            Documents are made in your own workspace.{" "}
            <Link href={signUpFor(ANY_DOCUMENT)} className="underline underline-offset-2">
              Create a document
            </Link>{" "}
            and download it when you are ready.
          </Notice>
        </div>
      )}
    </div>
  );
}

/** A released resource, starting from what the server read. When the server found none, the page says
 * so at once while the browser checks again. */
function groupedSources(rows: ReleasedResource["sources"]) {
  const groups = new Map<string, { s: ReleasedResource["sources"][number]; i: number }[]>();
  rows.forEach((s, i) => {
    const url = s.url.split("#")[0] ?? s.url;
    const group = groups.get(url) ?? [];
    group.push({ s, i });
    groups.set(url, group);
  });
  return [...groups.values()];
}
function PracticalGuideActions({
  guide,
  initial,
}: {
  guide: PracticalJourney;
  initial?: CataloguePage | undefined;
}) {
  const identity = useIdentity();
  const params = guideFileParams(guide);
  const editions = useListPublicCatalogue(params, {
    query: { queryKey: getListPublicCatalogueQueryKey(params), ...liveContent, ...fromServer(initial) },
  });
  const file =
    !editions.isError &&
    editions.data?.items.find((item) => item.templateNumber === guide.number && item.freeDownloadPath);
  return (
    <section className="surface mt-8 p-5" aria-labelledby="use-guide">
      <h2 id="use-guide" className="font-display text-2xl">
        Use this guide
      </h2>
      <p className="mt-2 text-sm">
        Answer questions to make a private draft in your account, or get the blank template to fill in
        yourself.
      </p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link
          href={identity.status === "signed-in" ? startPath(guide.task)! : signUpFor(guide.task)}
          className="btn btn-primary"
        >
          {guide.label}
        </Link>
        {file && (
          <Link href={"/library/" + encodeURIComponent(file.slug)} className="btn btn-ghost">
            Get the free {guide.task} template
          </Link>
        )}
      </div>
      {editions.isError ? (
        <ErrorState
          title="Could not check for a blank template"
          error={editions.error}
          onRetry={() => editions.refetch()}
        />
      ) : (
        editions.isSuccess &&
        !file && (
          <p className="mt-3 text-sm">
            The blank template is currently unavailable. You can still start a guided draft.
          </p>
        )
      )}
    </section>
  );
}

export function ResourceDetail({
  slug,
  initial,
  initialTemplates,
}: {
  slug: string;
  initial?: ReleasedResource | "missing" | undefined;
  initialTemplates?: CataloguePage | undefined;
}) {
  const browseOnly = useBrowseOnly();
  const q = useGetReleasedResource(slug, {
    query: {
      queryKey: getGetReleasedResourceQueryKey(slug),
      ...liveContent,
      ...fromServer(initial === "missing" ? undefined : initial),
    },
  });
  const r = q.data;
  const sp = new URLSearchParams(useSearchParams()?.toString() ?? "");
  const originIndustry = pickedFilter(sp, "fromIndustry");
  const industryOrigin = originIndustry && r?.industrySlugs.includes(originIndustry);
  const guideList = filteredHref("/resources", {
    industry: pickedFilter(sp, "industry"),
    kind: pickedFilter(sp, "kind"),
    q: typedSearch(sp),
  });
  const backHref = industryOrigin ? "/industries/" + encodeURIComponent(originIndustry) : guideList;
  const practicalStart = r?.kind === "guide" ? practicalGuideJourney(r.slug) : undefined;
  const readingMinutes = r ? estimateReadingMinutes(r.body) : 0;
  const tocItems = r
    ? [
        ...plainTextHeadings(r.body, practicalStart?.sections),
        ...(r.publicationMethod !== "manual" || r.kind === "guidance"
          ? [{ id: "resource-scope", label: r.appliesTo ? pageHeadings.appliesTo : "What it covers" }]
          : []),
        ...(r.sources.length > 0 ? [{ id: "resource-sources", label: "Sources" }] : []),
      ]
    : [];
  const checkerHref =
    r && r.industrySlugs.length === 1
      ? "/checker?sector=" + encodeURIComponent(r.industrySlugs[0]!)
      : "/checker";
  const notFound =
    (q.isError && describeError(q.error).kind === "notFound") || (initial === "missing" && q.isLoading);
  // A resource the server found missing is shown unavailable while the browser checks again, in the
  // server's render too, rather than as loading.
  const unavailable = notFound || (!q.isLoading && !q.isError && !r);
  return (
    <div className="mx-auto max-w-6xl px-5 py-14 lg:px-8">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Breadcrumbs
          linkComponent={Link}
          items={[
            { label: "Home", href: "/" },
            {
              label: industryOrigin ? industryName(originIndustry.replaceAll("-", " ")) : "Guides",
              href: backHref,
              testId: "link-resources",
            },
            ...(r ? [{ label: r.title }] : []),
          ]}
        />
        {r && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => window.print()}
            data-testid="button-print-guide"
          >
            <Printer className="h-4 w-4" aria-hidden="true" /> Print guide
          </button>
        )}
      </div>
      <div className="mt-6">
        {unavailable ? (
          <EmptyState
            mark={<FileX className="h-5 w-5 text-muted-foreground" />}
            title="This guide is not available"
            action={
              <Link href="/resources" className="btn btn-primary">
                Back to guides
              </Link>
            }
          >
            It may have been withdrawn, or the link may be wrong. A withdrawn guide is taken off the site
            straight away.
          </EmptyState>
        ) : q.isLoading ? (
          <div className="grid gap-4" aria-busy="true">
            <Skel className="h-10 w-2/3" />
            <Skel className="h-5 w-1/2" />
            <Skel className="h-64" />
          </div>
        ) : q.isError ? (
          <ErrorState error={q.error} title="This guide could not be loaded" onRetry={() => q.refetch()} />
        ) : r ? (
          <article className="grid gap-10 lg:grid-cols-[1fr_320px]">
            <div className="min-w-0">
              <div className="flex flex-wrap gap-2">
                <span className="pill pill-forest">{KIND_LABEL[r.kind] ?? r.kind}</span>
                <span className="pill pill-ink">
                  {resourceCheckLabel(r)} {formatDay(r.reviewedAt)}
                </span>
                {r.version !== undefined && <span className="pill pill-ink">Version {r.version}</span>}
                <span className="pill pill-ink" data-testid="text-reading-time">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  {formatCount(readingMinutes)} min read
                </span>
              </div>
              <h1
                className="font-display mt-4 text-[clamp(2.5rem,4.5vw,4rem)] leading-[1.06]"
                data-testid="text-resource-title"
              >
                {r.title}
              </h1>
              {r.publicationMethod !== "manual" &&
                !r.body.replace(/\s+/g, " ").trimStart().startsWith(r.summary.replace(/…$/, "")) && (
                  <p className="mt-4 max-w-2xl text-lg leading-relaxed text-muted-foreground">{r.summary}</p>
                )}
              {/* A version released after an earlier one says what changed (CMP-005). */}
              {r.change && (
                <p className="mt-6 max-w-2xl border-l-2 border-border pl-3 text-sm" data-testid="text-change">
                  {updatedLine(r.change)}
                </p>
              )}
              {tocItems.length >= 2 && (
                <details className="surface no-print mt-6 p-4 lg:hidden">
                  <summary className="cursor-pointer py-1 text-sm font-medium text-primary">
                    On this page ({tocItems.length} sections)
                  </summary>
                  <ul className="mt-3 grid gap-2 text-sm">
                    {tocItems.map((entry) => (
                      <li key={entry.id}>
                        <a
                          href={`#${entry.id}`}
                          className="inline-flex min-h-9 items-center text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                        >
                          {entry.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <PlainText
                text={r.body}
                sections={practicalStart?.sections}
                sourceUrls={
                  r.kind === "guidance" && r.publicationMethod === "manual"
                    ? r.sources.map((s) => s.url)
                    : undefined
                }
                className="mt-10 grid max-w-[68ch] gap-5 border-t border-border pt-7 text-[1.05rem] leading-[1.75]"
              />
              {practicalStart && <PracticalGuideActions guide={practicalStart} initial={initialTemplates} />}
              {!practicalStart && r.kind !== "guidance" && !!r.suggestedFiles?.length && (
                <section className="surface mt-7 p-5" aria-labelledby="guide-tools">
                  <h2 id="guide-tools" className="font-display text-2xl">
                    Put this guide to work
                  </h2>
                  <ul className="mt-3 divide-y divide-border">
                    {r.suggestedFiles.map((file) => (
                      <li key={file.number}>
                        <Link
                          href={"/library/" + encodeURIComponent(file.slug)}
                          className="flex min-h-12 flex-wrap items-center justify-between gap-2 py-2 text-sm font-medium text-primary hover:underline"
                        >
                          <span>{file.title}</span>
                          <span className="flex items-center gap-2">
                            {file.access === "free" ? "Free" : "View price and licence"}{" "}
                            <ArrowRight aria-hidden className="size-4" />
                          </span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {r.kind === "guidance" && !r.relatedTemplates?.length && (
                <div className="mt-6 border-t border-border pt-5">
                  <h2 className="font-display text-2xl">Keep a record</h2>
                  <p className="mt-2 text-sm">
                    Keep the source, its date and any questions for the authority together.
                  </p>
                  <Link
                    className="mt-2 inline-flex min-h-11 items-center text-primary underline"
                    href="/library?type=template&q=Compliance%20evidence%20checklist"
                  >
                    Find an evidence checklist
                  </Link>
                </div>
              )}
              {r.industrySlugs.length > 0 && (
                <nav aria-label="Related industries" className="mt-5 flex flex-wrap gap-3">
                  {r.industrySlugs.map((industry) => (
                    <Link
                      key={industry}
                      href={"/industries/" + encodeURIComponent(industry)}
                      className="underline"
                    >
                      More for {industry.replaceAll("-", " ")}
                    </Link>
                  ))}
                </nav>
              )}
              {(r.publicationMethod !== "manual" || r.kind === "guidance") && (
                <section
                  id="resource-scope"
                  className="mt-10 grid scroll-mt-24 gap-6 border-t border-border pt-8 text-sm leading-relaxed"
                >
                  {/* A guide released with its record says whom it is for, as its owner signed it
                      (docs/architecture/guidance-record.md, slice 2). */}
                  {r.appliesTo ? (
                    <div>
                      <h2 className="eyebrow">{pageHeadings.appliesTo}</h2>
                      <p className="mt-2 whitespace-pre-line" data-testid="text-resource-applies-to">
                        {r.appliesTo}
                      </p>
                    </div>
                  ) : (
                    <div>
                      <h2 className="eyebrow">What it covers</h2>
                      <p className="mt-2 whitespace-pre-line">{r.scope}</p>
                    </div>
                  )}
                  {r.actionEvidence && (
                    <div>
                      <h2 className="eyebrow">{pageHeadings.actionEvidence}</h2>
                      <p className="mt-2 whitespace-pre-line" data-testid="text-resource-action-evidence">
                        {r.actionEvidence}
                      </p>
                    </div>
                  )}
                  <div>
                    <h2 className="eyebrow">Limits you should know</h2>
                    <p className="mt-2 whitespace-pre-line" data-testid="text-resource-limitations">
                      {r.limitations}
                    </p>
                  </div>
                  {r.relatedTemplates && r.relatedTemplates.length > 0 && (
                    <div>
                      <h2 className="eyebrow">{pageHeadings.relatedTemplates}</h2>
                      <p className="mt-2 text-muted-foreground">{relatedTemplatesHint}</p>
                      <ul className="mt-2 grid gap-1" data-testid="list-resource-related-templates">
                        {r.relatedTemplates.map((template) => (
                          <li key={template.number}>
                            <Link href={template.href} className="underline">
                              {template.title}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}
            </div>
            <aside className="grid gap-4 lg:sticky lg:top-24 lg:self-start">
              {tocItems.length >= 2 && (
                <nav
                  aria-label="On this page"
                  className="surface no-print p-5"
                  data-testid="nav-guide-sections"
                >
                  <p className="eyebrow">On this page</p>
                  <ul className="mt-3 grid gap-2 text-sm">
                    {tocItems.map((entry) => (
                      <li key={entry.id}>
                        <a
                          href={`#${entry.id}`}
                          className="text-muted-foreground hover:text-foreground hover:underline underline-offset-4"
                        >
                          {entry.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              {r.kind === "guidance" && !browseOnly && (
                <div className="surface no-print p-5" data-testid="card-guide-checker">
                  <p className="eyebrow">Personalised check</p>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Answer plain questions about your business to see which sourced rules may apply to you.
                  </p>
                  <Link href={checkerHref} className="btn btn-primary btn-sm mt-4 w-full">
                    <Scale className="h-4 w-4" aria-hidden="true" />
                    Check my requirements
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              )}
              {(r.sources.length > 0 || (r.publicationMethod !== "manual" && r.kind !== "guide")) && (
                <div id="resource-sources" className="surface scroll-mt-24 p-5">
                  <p className="eyebrow">Sources</p>
                  {r.sources.length > 0 && (
                    <p className="mt-2 text-sm font-medium">
                      {citationLabel(r.sources.length, groupedSources(r.sources).length)}
                    </p>
                  )}
                  {r.sources.length ? (
                    <ul className="mt-3 divide-y divide-border">
                      {groupedSources(r.sources).flatMap((group) =>
                        group.map(({ s, i }, index) => (
                          <li key={i} className="py-3">
                            <a
                              href={safeExternalHref(s.url)}
                              target="_blank"
                              rel="noopener noreferrer nofollow"
                              className="group flex items-start justify-between gap-3"
                              data-testid={"link-resource-source-" + i}
                            >
                              <span>
                                <span className="block text-sm font-medium group-hover:underline">
                                  {index > 0 ? (
                                    <>
                                      <span className="sr-only">{s.title} · </span>Same document
                                    </>
                                  ) : (
                                    s.title
                                  )}
                                </span>
                                <span className="block text-xs text-muted-foreground">{s.locator}</span>
                                {sourceLine(s) && (
                                  <span
                                    className="block text-xs text-muted-foreground"
                                    data-testid={"text-resource-source-issuer-" + i}
                                  >
                                    {sourceLine(s)}
                                  </span>
                                )}
                              </span>
                              <ExternalLink
                                className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
                                aria-hidden
                              />
                            </a>
                          </li>
                        )),
                      )}
                    </ul>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">This guide lists no sources.</p>
                  )}
                </div>
              )}
              <Notice
                title={
                  r.publicationMethod === "manual" && r.kind === "guidance"
                    ? "Who checked these official sources"
                    : "How it was written and checked"
                }
              >
                <p className="whitespace-pre-line">{r.disclosure}</p>
              </Notice>
              <nav
                className="no-print grid gap-2 border-t border-border pt-4 text-sm font-medium text-primary underline underline-offset-4"
                aria-label="Check this guide"
              >
                <Link className="py-2" href="/updates">
                  Guide updates and corrections
                </Link>
                <Link
                  className="py-2"
                  data-testid="link-report-guide"
                  href={"/contact?topic=content_issue&article=" + encodeURIComponent(r.slug)}
                >
                  Report an error in this guide
                </Link>
                <Link className="py-2" href="/glossary">
                  Look up a business term
                </Link>
              </nav>
            </aside>
          </article>
        ) : null}
      </div>
    </div>
  );
}
