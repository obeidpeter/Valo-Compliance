"use client";

import { Fragment, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { BookOpen, ChevronDown, Search, SlidersHorizontal, X } from "lucide-react";
import {
  useListPublicCatalogue,
  getListPublicCatalogueQueryKey,
  useGetPublicCoverage,
  type BuildStatus,
  type CataloguePage,
  type PublicCoverage,
} from "@workspace/api-client-react";
import { PublicLink as Link } from "@/components/public-link";
import { PremiumTemplateCardAction } from "@/components/premium-template-card-action";
import { EmptyState, ErrorState, Skel } from "@/components/states";
import { useIdentity } from "@/islands/identity-store";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { basePath } from "@/lib/env";
import { formatCount, formatNaira } from "@/lib/format";
import { templateDownloadSignInPath } from "@/lib/template-download";
import { useOwnedTemplateEditions } from "@/lib/use-owned-template-editions";
import {
  catalogueParams,
  industryLabel,
  industryName,
  LIBRARY_CATEGORIES,
  LIBRARY_TYPES as TYPES,
  libraryFilters,
  libraryHref,
  typeName,
  relatedStart,
  relatedReason,
  templateMode,
} from "@/lib/library-filters";
import { clippedSearch, SEARCH_LENGTH } from "@/lib/page-filters";
import { useSearchInput } from "@/lib/use-search-input";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { pageTitle } from "@/lib/page-titles";
import { fromServer } from "@/lib/server-data";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";

const TEMPLATE_CATEGORIES: readonly string[] = [
  "Finance and operations",
  "People",
  "Agreements and sales",
  "Privacy and data",
  "Business management",
  "Business templates",
];

/**
 * The documents and guidance search. The server renders the results for the address it was asked
 * for; the browser takes over from there (decision 0011). A filter change moves the address in the
 * page and reads the catalogue from the browser, without asking the server to render the page
 * again, and the results are read again every 15 seconds. DOC-002 asks for the search, the category,
 * industry and free or premium filters, the three sort orders, and all of them kept in the address.
 */
export function Library({
  initialSearch,
  initialCatalogue,
  initialCoverage,
  initialStatus,
}: {
  initialSearch: string;
  initialCatalogue?: CataloguePage | undefined;
  initialCoverage?: PublicCoverage | undefined;
  initialStatus?: BuildStatus | undefined;
}) {
  const search = useSearchParams()?.toString() ?? initialSearch;
  const setLocation = (href: string) => window.history.pushState(null, "", href);
  const filters = useMemo(() => libraryFilters(new URLSearchParams(search)), [search]);
  const { q, type, industry, page, category, access, sort } = filters;
  const title = type === "template" ? "Document templates" : "Documents and guidance";
  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);
  // The server's results are for the address the page was first opened at.
  const serverResults = search === initialSearch ? initialCatalogue : undefined;
  const [draft, setDraft] = useState(q);
  const [filtersOpen, setFiltersOpen] = useState(false);
  // The search the box itself last put in the address, a moment after the visitor stopped typing.
  // Any other change to the address's search, such as the Back button's, refills the box. The box's
  // own does not: a space typed at the end of a word stays there for the next word.
  const typed = useRef(q);
  const searchInputRef = useSearchInput(setDraft);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const identity = useIdentity();
  const signedIn = identity.status === "signed-in";
  useEffect(() => {
    if (q === typed.current) return;
    typed.current = q;
    setDraft(q);
  }, [q]);
  useEffect(() => {
    const trimmed = clippedSearch(draft);
    if (trimmed === q) return;
    const handle = window.setTimeout(() => {
      typed.current = trimmed;
      setLocation(libraryHref(filters, { q: trimmed }));
    }, 300);
    return () => window.clearTimeout(handle);
  }, [draft, filters, q]);
  useSlashFocus(searchInputRef, { skipContentEditable: true });

  const params = catalogueParams(filters);
  const cat = useListPublicCatalogue(params, {
    query: {
      enabled: true,
      queryKey: getListPublicCatalogueQueryKey(params),
      refetchInterval: (query) => (query.state.status === "error" ? false : 60000),
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: true,
      ...fromServer(serverResults),
    },
  });
  const coverage = useGetPublicCoverage({
    query: { retry: false, staleTime: 60000, ...(initialCoverage ? { initialData: initialCoverage } : {}) },
  });
  const owned = useOwnedTemplateEditions(
    identity,
    !!cat.data?.items.some((item) => item.type === "template" && item.access === "premium"),
    initialStatus,
  );
  const unknownIndustry = !!industry && !coverage.data?.industries.some((i) => i.slug === industry);
  const industryNames = new Map((coverage.data?.industries ?? []).map((i) => [i.slug, i.title] as const));

  function go(next: Record<string, string | number | undefined>) {
    setLocation(libraryHref(filters, next));
    if (next.page !== undefined && typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    go({ q: clippedSearch(draft) });
  }
  const availableCategories =
    type === "template" ? TEMPLATE_CATEGORIES : (LIBRARY_CATEGORIES as readonly string[]);
  const activeFilterCount =
    Number(!!filters.guided) +
    Number(type !== "all") +
    Number(Boolean(industry)) +
    Number(Boolean(category)) +
    Number(access !== "all") +
    Number(sort !== "relevance");
  const filtered = Boolean(q || activeFilterCount > 0);
  const allResources = libraryHref(filters, { type: "all", category: "", industry: "", access: "all" });
  const d = cat.data;
  // Catalogue API has a fixed 20-row page, including a short final page.
  const pageSize = 20;
  const firstRelated = d && sort === "relevance" ? relatedStart(q, d.items) : -1;
  const hasMore = d ? d.page * pageSize < d.total : false;

  return (
    <div className="mx-auto max-w-7xl px-5 py-6 sm:py-14 lg:px-8">
      <header className="mb-4 border-b border-border pb-4 sm:mb-12 sm:pb-9">
        <p className="eyebrow hidden sm:block">Search resources</p>
        <h1 className="font-display max-w-4xl text-[clamp(2rem,5vw,4.5rem)] leading-[1.05] sm:mt-3">
          {title}
        </h1>
        <p className="mt-2 max-w-2xl text-base leading-6 text-muted-foreground sm:mt-4 sm:text-lg sm:leading-relaxed">
          {type === "template" ? (
            <>
              Browse free templates and one-time prices for paid editions.{" "}
              <Link href={allResources} className="underline">
                Search all resources
              </Link>
            </>
          ) : (
            "Search templates, practical guides, regulatory guidance, industries and service enquiries."
          )}
        </p>
      </header>

      <form
        onSubmit={submit}
        className="surface grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 p-2 sm:gap-3 sm:p-4"
        role="search"
      >
        <label className="relative">
          <span className="sr-only">Search documents and guidance</span>
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={searchInputRef}
            type="search"
            value={draft}
            maxLength={SEARCH_LENGTH}
            aria-keyshortcuts="/"
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Search resources"
            className="field !border-transparent !bg-transparent pl-11 sm:pr-12"
            data-testid="input-search"
          />
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-border px-1.5 text-xs text-muted-foreground sm:inline"
          >
            /
          </kbd>
        </label>
        <button className="btn btn-primary" type="submit" data-testid="button-search">
          Search
        </button>
      </form>
      <div
        className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
        role="group"
        aria-label="Content type filters"
      >
        {TYPES.map((t) => (
          <button
            key={t.v}
            type="button"
            aria-pressed={type === t.v}
            onClick={() => go({ type: t.v })}
            className={
              "min-h-11 shrink-0 rounded-full border px-4 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-9 " +
              (type === t.v
                ? "border-foreground bg-foreground text-background"
                : "border-border hover:bg-secondary")
            }
            data-testid={"tab-type-" + t.v}
          >
            {t.l}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={filtersOpen}
        aria-controls="library-filters"
        onClick={() => setFiltersOpen(!filtersOpen)}
        className="btn btn-secondary mt-3 sm:hidden"
      >
        <SlidersHorizontal aria-hidden="true" className="size-4" />
        Filters
        {activeFilterCount > 0 && (
          <span
            aria-hidden="true"
            className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/15 px-1.5 font-mono text-xs text-primary"
            data-testid="badge-active-filter-count"
          >
            {formatCount(activeFilterCount)}
          </span>
        )}
        <ChevronDown aria-hidden="true" className={filtersOpen ? "size-4 rotate-180" : "size-4"} />
      </button>
      <div id="library-filters" className={filtersOpen ? "block" : "hidden sm:block"}>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            Industry
            <select
              className="field mt-1"
              value={industry}
              disabled={coverage.isLoading || coverage.isError}
              onChange={(e) => go({ industry: e.target.value })}
              data-testid="select-industry"
            >
              <option value="">All industries</option>
              {unknownIndustry && <option value={industry}>Selected filter: {industry}</option>}
              {coverage.data?.industries.map((i) => (
                <option key={i.id} value={i.slug}>
                  {industryName(i.title)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Category
            <select
              className="field mt-1"
              value={category}
              onChange={(e) => go({ category: e.target.value })}
              data-testid="select-category"
            >
              <option value="">All categories</option>
              {availableCategories.map((v) => (
                <option key={v}>{v}</option>
              ))}
              {category && !availableCategories.includes(category) && (
                <option value={category}>{category}</option>
              )}
            </select>
          </label>
          <label className="text-sm">
            Access
            <select
              className="field mt-1"
              value={access}
              onChange={(e) => go({ access: e.target.value })}
              data-testid="select-access"
            >
              <option value="all">All access levels</option>
              <option value="free">Free</option>
              <option value="premium">Premium templates</option>
            </select>
          </label>
          <label className="text-sm">
            Sort by
            <select
              className="field mt-1"
              value={sort}
              onChange={(e) => go({ sort: e.target.value })}
              data-testid="select-sort"
            >
              <option value="relevance">Relevance</option>
              <option value="name">Name</option>
              <option value="recently_checked">Most recent</option>
            </select>
          </label>
        </div>
        {(type === "template" || type === "all") && (
          <label className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm sm:min-h-0">
            <input
              type="checkbox"
              checked={!!filters.guided}
              onChange={(event) => go({ type: "template", guided: event.target.checked ? "yes" : "" })}
            />
            Only show templates I can start from questions
          </label>
        )}
      </div>

      {coverage.isError && (
        <div className="mt-3">
          <ErrorState
            error={coverage.error}
            title="Industry filters unavailable"
            onRetry={() => coverage.refetch()}
          />
        </div>
      )}
      {unknownIndustry && coverage.data && (
        <p className="mt-3 text-sm text-muted-foreground">
          This address asks for an industry that is no longer on the list. Choose a listed industry or clear
          the filters. No other industry is assumed.
        </p>
      )}
      {filtered && (
        <div
          className="mt-3 flex flex-wrap items-center gap-2 text-xs"
          role="group"
          aria-label="Active filters"
          data-testid="list-active-filters"
        >
          {filters.guided && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ guided: "" })}
            >
              Guided templates <X className="h-3 w-3" aria-hidden />
            </button>
          )}
          {type !== "all" && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ type: "all" })}
            >
              <span className="sr-only sm:not-sr-only">Type: </span>
              {TYPES.find((t) => t.v === type)?.l} <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {q && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => {
                setDraft("");
                go({ q: "" });
              }}
            >
              Search: &ldquo;{q}&rdquo; <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {industry && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ industry: "" })}
            >
              Industry: {industryLabel(industry, industryNames) ?? industry}{" "}
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {category && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ category: "" })}
            >
              Category: {category} <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {access !== "all" && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ access: "all" })}
            >
              <span className="sr-only sm:not-sr-only">Access: </span>
              {access === "premium" ? (
                <>
                  Premium<span className="sr-only sm:not-sr-only"> templates</span>
                </>
              ) : (
                "Free"
              )}{" "}
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          {sort !== "relevance" && (
            <button
              type="button"
              className="pill pill-ink hover:bg-secondary"
              onClick={() => go({ sort: "relevance" })}
            >
              Sort: {sort === "name" ? "Name" : "Most recent"} <X className="h-3 w-3" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            className="inline-flex min-h-8 items-center gap-1 text-sm text-muted-foreground underline underline-offset-2"
            onClick={() => {
              setDraft("");
              setLocation("/library");
              searchInputRef.current?.focus({ preventScroll: true });
            }}
            data-testid="button-clear-filters"
          >
            Clear all
          </button>
        </div>
      )}

      <div className="mt-5 sm:mt-10">
        {owned.checking && (
          <p role="status" className="mb-3 text-sm">
            Checking your template access…
          </p>
        )}
        {owned.failed && (
          <p className="mb-3 text-sm" role="alert">
            Your template access could not be checked.{" "}
            <button type="button" className="btn btn-secondary btn-sm" onClick={owned.retry}>
              Retry access check
            </button>
          </p>
        )}
        {owned.statusFailed && (
          <p role="alert" className="mb-3 text-sm">
            Purchase availability could not be checked.{" "}
            <button type="button" className="btn btn-secondary btn-sm" onClick={owned.retryStatus}>
              Retry
            </button>
          </p>
        )}
        {d && !cat.isError && (
          <>
            {d.closest && (
              <p className="mb-2 text-sm font-medium" data-testid="text-closest">
                Nothing has all the words you typed. These have some of them.
              </p>
            )}
            <p className="mb-4 text-sm text-muted-foreground" role="status" data-testid="text-result-count">
              {formatCount(d.total)} result{d.total === 1 ? "" : "s"}
              {d.total > pageSize && `, page ${formatCount(d.page)}`}
            </p>
          </>
        )}
        {cat.isLoading ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skel key={i} className="h-24" />
            ))}
          </div>
        ) : cat.isError ? (
          <ErrorState error={cat.error} onRetry={() => cat.refetch()} />
        ) : d && d.items.length > 0 ? (
          <>
            <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {d.items.map((it, index) => (
                <Fragment key={it.id}>
                  {index === firstRelated && (
                    <li className="col-span-full mt-2 border-t border-border pt-3">
                      <h2 className="font-display text-2xl">Related results</h2>
                      <p className="text-sm text-muted-foreground">
                        These results match some of your words or use them outside the title.
                      </p>
                    </li>
                  )}
                  <li key={it.id} className="surface edition-card" data-testid={"card-item-" + it.id}>
                    <Link
                      href={
                        it.href ??
                        (["guidance", "article"].includes(it.type) ? "/resources/" : "/library/") +
                          encodeURIComponent(it.slug)
                      }
                      className="flex flex-col rounded-[inherit] p-4 transition-colors hover:bg-secondary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:p-5"
                      data-testid={"link-item-" + it.slug}
                    >
                      {/* An industry page is listed under the industry's name, which is in lower case. */}
                      <p className="font-display mb-2 text-[1.65rem] leading-tight sm:mt-4 sm:mb-0">
                        {industryName(it.title)}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 sm:order-first">
                        <span className="eyebrow">{typeName(it.type, it.category)}</span>
                        {industryLabel(it.industry, industryNames) && (
                          <span className="pill pill-ink">{industryLabel(it.industry, industryNames)}</span>
                        )}
                        {it.access && (
                          <span
                            className={it.access === "premium" ? "pill pill-ochre" : "pill pill-forest"}
                            data-testid="card-access"
                          >
                            {it.access === "premium" ? "Premium" : "Free"}
                            {it.type === "template" &&
                              it.access === "premium" &&
                              it.amountKobo !== undefined &&
                              ` · ${formatNaira(it.amountKobo)}`}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{it.summary}</p>
                      {firstRelated >= 0 && index >= firstRelated && (
                        <p className="mt-3 text-sm text-muted-foreground" data-testid="match-reason">
                          {relatedReason(q, it)}
                        </p>
                      )}
                      {q && it.type !== "template" && (
                        <span className="mt-3 text-sm font-medium text-primary underline underline-offset-4">
                          {it.type === "industry"
                            ? "Explore industry"
                            : it.type === "service"
                              ? "View enquiry options"
                              : "Read guide"}
                        </span>
                      )}
                      {it.type === "template" && it.access && (
                        <p className="mt-3 text-sm font-medium text-primary">
                          {it.downloadFormat && (it.downloadFormat === "docx" ? "Word · " : "PDF · ")}
                          {templateMode(it)}
                          {q && !it.freeDownloadPath && !it.priceId && !owned.editions.has(it.id) && (
                            <span className="mt-2 block underline underline-offset-4">View template</span>
                          )}
                        </p>
                      )}
                    </Link>
                    {it.type === "template" && it.access === "premium" && (
                      <PremiumTemplateCardAction
                        item={it}
                        signedOut={!signedIn}
                        paused={
                          owned.statusReady && !owned.failed && !owned.checking && owned.checkout === "closed"
                        }
                        owned={owned.editions}
                        checkout={
                          owned.checking || owned.failed || identity.status === "unknown"
                            ? "closed"
                            : owned.checkout
                        }
                      />
                    )}
                    {it.type === "template" && it.access === "free" && it.freeDownloadPath && (
                      <div className="flex flex-wrap items-center gap-2 px-5 pb-5">
                        <Link
                          href={signedIn ? it.freeDownloadPath : templateDownloadSignInPath(it.id, it.slug)}
                          className="btn btn-ghost btn-sm"
                          data-testid="card-download"
                          onClick={
                            signedIn
                              ? async (event) => {
                                  if (
                                    event.metaKey ||
                                    event.ctrlKey ||
                                    event.shiftKey ||
                                    event.altKey ||
                                    event.button !== 0
                                  )
                                    return;
                                  event.preventDefault();
                                  if (downloadingId === it.id) return;
                                  setDownloadError(null);
                                  setDownloadingId(it.id);
                                  try {
                                    const ext = it.downloadFormat === "pdf" ? "pdf" : "docx";
                                    const outcome = await downloadAuthenticatedFile(
                                      basePath + it.freeDownloadPath!,
                                      `${it.slug || "template"}.${ext}`,
                                    );
                                    if (!outcome.ok) setDownloadError(outcome.message);
                                  } finally {
                                    setDownloadingId(null);
                                  }
                                }
                              : undefined
                          }
                        >
                          {signedIn
                            ? downloadingId === it.id
                              ? "Downloading…"
                              : "Download"
                            : "Sign in to download"}
                          {it.downloadFormat &&
                            downloadingId !== it.id &&
                            (it.downloadFormat === "docx" ? " Word template" : " PDF template")}
                          <span className="sr-only"> {it.title}</span>
                        </Link>
                        <Link
                          href={"/library/" + encodeURIComponent(it.slug) + "#use-template"}
                          className="btn btn-secondary btn-sm"
                        >
                          Make in Valo<span className="sr-only"> {it.title}</span>
                        </Link>
                      </div>
                    )}
                  </li>
                </Fragment>
              ))}
            </ul>
            {downloadError && (
              <p role="alert" className="mt-4 text-sm text-destructive">
                {downloadError}
              </p>
            )}
            {(page > 1 || hasMore) && (
              <div className="mt-6 flex justify-between">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={page <= 1}
                  onClick={() => go({ page: page - 1 })}
                  data-testid="button-prev"
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={!hasMore}
                  onClick={() => go({ page: page + 1 })}
                  data-testid="button-next"
                >
                  Next
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="grid gap-4">
            <EmptyState
              mark={<BookOpen className="h-5 w-5 text-muted-foreground" />}
              title={
                d && d.total > 0
                  ? "This results page is empty"
                  : filtered
                    ? "Nothing matches these filters"
                    : "Nothing is published yet"
              }
              action={
                <>
                  {!filtered && (
                    <Link href={signUpFor(ANY_DOCUMENT)} className="btn btn-primary">
                      Create a document
                    </Link>
                  )}
                  {d && d.total > 0 ? (
                    <Link href={libraryHref(filters, { page: 1 })} className="btn btn-primary">
                      Return to the first page
                    </Link>
                  ) : (
                    filtered && (
                      <Link
                        href={allResources === libraryHref(filters, {}) ? "/library" : allResources}
                        className="btn btn-primary"
                      >
                        {allResources === libraryHref(filters, {})
                          ? "Clear search and filters"
                          : "Search all resources"}
                      </Link>
                    )
                  )}
                  <Link href="/industries" className="btn btn-ghost">
                    Browse by industry
                  </Link>
                  <Link href="/help" className="btn btn-ghost">
                    Get help searching
                  </Link>
                </>
              }
            >
              {filtered
                ? "Try a shorter word, remove a filter, or choose all access levels. Documents that are not published, and your own private documents, never appear in this search."
                : "You can browse by industry or get help finding a business resource."}
            </EmptyState>
          </div>
        )}
      </div>
    </div>
  );
}
