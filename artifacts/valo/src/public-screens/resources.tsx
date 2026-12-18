"use client";

import { useState } from "react";
import { useBrowseOnly } from "@/islands/public-providers";
import { BookOpen, Search, X } from "lucide-react";
import {
  useListResourceSummaries,
  getListResourceSummariesQueryKey,
  type ResourceSummary,
  type ReleasedResourceKind,
} from "@workspace/api-client-react";
import { GuidanceTabs } from "@/components/guidance-tabs";
import { PublicLink as Link } from "@/components/public-link";
import { EmptyState, ErrorState, Notice, PageHeader, Skel } from "@/components/states";
import { KIND_LABEL, ResourceCard, liveContent } from "@/components/resource-parts";
import { matchesClientSearch } from "@/lib/client-search";
import { formatCount } from "@/lib/format";
import { formatIndustrySlug } from "@/lib/industry-display";
import { fromServer } from "@/lib/server-data";
import { SEARCH_LENGTH, filteredHref } from "@/lib/page-filters";
import { useAddressFilters } from "@/lib/use-address-filters";
import { useSearchInput } from "@/lib/use-search-input";
import { useSlashFocus } from "@/lib/use-slash-focus";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";

/** The guides page's filters beside its search (WEB-002: all are kept in its address). */
const GUIDE_FILTERS = ["industry", "kind"] as const;
const TOPIC_SHORTCUTS = [
  { label: "Registration", q: "registration" },
  { label: "Tax & Tax ID", q: "tax" },
  { label: "Hiring & staff", q: "employment" },
  { label: "Data protection", q: "data" },
  { label: "Food & NAFDAC", q: "NAFDAC" },
  { label: "Invoices & sales", q: "invoice" },
] as const;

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
  useSlashFocus(searchRef, { enabled: items.length > 0 });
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
                      <option value={selected}>{formatIndustrySlug(selected)} (no guides)</option>
                    )}
                    {hasGeneral && <option value="general">General business</option>}
                    {industries.map((slug) => (
                      <option key={slug} value={slug}>
                        {formatIndustrySlug(slug)}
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
          <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Popular topics">
            <span className="text-xs font-medium text-muted-foreground">By topic:</span>
            {TOPIC_SHORTCUTS.map((topic) => {
              const active = trimmedSearch === topic.q.toLowerCase();
              return (
                <button
                  key={topic.q}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    const next = active ? "" : topic.q;
                    address.setDraft(next);
                    address.go({}, next);
                  }}
                  className={
                    "inline-flex min-h-11 items-center rounded-full border px-3 text-xs font-medium transition-colors sm:min-h-8 " +
                    (active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:border-primary hover:text-primary")
                  }
                >
                  {topic.label}
                </button>
              );
            })}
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
