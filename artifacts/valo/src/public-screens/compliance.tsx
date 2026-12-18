"use client";

import { useBrowseOnly } from "@/islands/public-providers";
import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, Scale } from "lucide-react";
import {
  useListPublicCatalogue,
  getListPublicCatalogueQueryKey,
  type CataloguePage,
} from "@workspace/api-client-react";
import { GuidanceTabs } from "@/components/guidance-tabs";
import { PublicLink as Link } from "@/components/public-link";
import { EmptyState, ErrorState, Notice, PageHeader, Skel } from "@/components/states";
import { guidanceParams } from "@/lib/catalogue-requests";
import { formatDay } from "@/lib/format";
import { safeExternalHref } from "@/lib/safe-href";
import { fromServer } from "@/lib/server-data";

export const OFFICIAL_SOURCES: { name: string; topic: string; note?: string; url: string }[] = [
  {
    name: "Corporate Affairs Commission",
    topic: "Business names, companies and annual returns",
    url: "https://www.cac.gov.ng",
  },
  // The specification's 2026 update (docs/specification/essential-business-documents.txt): "The
  // Nigeria Revenue Service has replaced the former FIRS framework, and the new Tax ID replaces the
  // previous TIN identifier." The address is the host of its source S02.
  {
    name: "Nigeria Revenue Service",
    topic: "Federal taxes and the Tax ID",
    note: "It has replaced the Federal Inland Revenue Service (FIRS), and the Tax ID replaces the TIN.",
    url: "https://www.nrs.gov.ng",
  },
  { name: "Nigeria Data Protection Commission", topic: "Handling personal data", url: "https://ndpc.gov.ng" },
  { name: "SMEDAN", topic: "Small business support programmes", url: "https://smedan.gov.ng" },
  {
    name: "Standards Organisation of Nigeria",
    topic: "Product standards and certification",
    url: "https://son.gov.ng",
  },
  { name: "NAFDAC", topic: "Food, drugs and regulated products", url: "https://www.nafdac.gov.ng" },
];

/** A source's name for a test: the first part of its address, "nrs" for www.nrs.gov.ng. Two of the
 * sources' names begin with the same word. */
const sourceId = (url: string) => new URL(url).hostname.replace(/^www\./, "").split(".")[0]!;

/** Released guidance and the official sources, starting from what the server read; the browser
 * reads the guidance itself when the server could not (decision 0011). */
export function Compliance({ initial }: { initial?: CataloguePage | undefined }) {
  const browseOnly = useBrowseOnly();
  const [page, setPage] = useState(1);
  useEffect(() => {
    const syncFromUrl = () => {
      const raw = Number.parseInt(new URLSearchParams(window.location.search).get("page") ?? "1", 10);
      setPage(Number.isFinite(raw) && raw > 0 ? raw : 1);
    };
    syncFromUrl();
    window.addEventListener("popstate", syncFromUrl);
    return () => window.removeEventListener("popstate", syncFromUrl);
  }, []);
  const goToPage = (nextPage: number) => {
    setPage(nextPage);
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (nextPage <= 1) params.delete("page");
      else params.set("page", String(nextPage));
      const qs = params.toString();
      window.history.pushState(null, "", qs ? `${window.location.pathname}?${qs}` : window.location.pathname);
      document
        .getElementById("compliance-guidance-list")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };
  const queryParams = { ...guidanceParams, page };
  const guidance = useListPublicCatalogue(queryParams, {
    query: {
      enabled: true,
      queryKey: getListPublicCatalogueQueryKey(queryParams),
      ...(page === 1 ? fromServer(initial) : {}),
    },
  });
  const CATALOGUE_PAGE_SIZE = 20;
  const totalPages = guidance.data ? Math.max(1, Math.ceil(guidance.data.total / CATALOGUE_PAGE_SIZE)) : 1;
  const hasPublishedGuidance = Boolean(guidance.data && guidance.data.items.length > 0);

  return (
    <div className="mx-auto max-w-7xl px-5 py-14 lg:px-8">
      <GuidanceTabs current="/compliance" />
      <PageHeader eyebrow="Guidance" title="Guidance, and where it comes from">
        Valo shows a rule only when it can name the official text it comes from. This page has what is
        published today, and the authorities you can check with directly.
      </PageHeader>
      {!browseOnly && (
        <div className="surface mb-8 flex flex-col items-start justify-between gap-4 border-l-4 border-l-primary p-5 sm:flex-row sm:items-center">
          <div>
            <p className="font-medium">Not sure which rules apply to your business?</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Answer plain questions about your size, state, and activities — no account needed.
            </p>
          </div>
          <Link href="/checker" className="btn btn-primary shrink-0">
            <Scale className="h-4 w-4" aria-hidden="true" />
            Check my requirements
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      )}

      <div className="grid items-start gap-8 lg:grid-cols-[1.35fr_1fr] lg:gap-12">
        <section id="compliance-guidance-list" className="scroll-mt-24">
          {guidance.isLoading ? (
            <Skel className="h-56" />
          ) : guidance.isError ? (
            <ErrorState error={guidance.error} onRetry={() => guidance.refetch()} />
          ) : hasPublishedGuidance && guidance.data ? (
            <>
              <ul className="directory-grid">
                {guidance.data.items.map((g) => (
                  <li key={g.id}>
                    <Link
                      href={"/resources/" + encodeURIComponent(g.slug)}
                      className="block bg-card p-5 transition-colors hover:bg-secondary"
                    >
                      <p className="font-display text-2xl">{g.title}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{g.summary}</p>
                      {g.reviewedAt && (
                        <p className="mt-2 text-xs text-muted-foreground">
                          Sources checked {formatDay(g.reviewedAt)}
                        </p>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
              {totalPages > 1 && (
                <nav className="mt-4 flex items-center justify-between gap-3" aria-label="Guidance pages">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={page <= 1}
                    onClick={() => goToPage(Math.max(1, page - 1))}
                  >
                    Previous
                  </button>
                  <span className="font-mono text-xs text-muted-foreground">
                    Page {page} of {totalPages}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={page >= totalPages}
                    onClick={() => goToPage(Math.min(totalPages, page + 1))}
                  >
                    Next
                  </button>
                </nav>
              )}
            </>
          ) : (
            <EmptyState
              mark={<Scale className="h-5 w-5 text-muted-foreground" />}
              title="No guidance is published yet"
              action={
                <>
                  <Link href={browseOnly ? "#official-sources" : "/checker"} className="btn btn-primary">
                    {browseOnly ? "Find official sources" : "Check my requirements"}
                  </Link>
                  <Link href="/resources" className="btn btn-ghost">
                    Browse guides
                  </Link>
                </>
              }
            >
              Use the list of authorities below to find official information about your business.
            </EmptyState>
          )}
          <Notice className="mt-4" title="What this means for you">
            {hasPublishedGuidance
              ? "Each published guide cites the official source it relies on. Confirm how any rule applies to your business directly with the relevant authority."
              : "Valo cannot yet tell you which rules apply to your business. Please confirm what applies directly with the relevant authority."}
          </Notice>
        </section>

        <aside className="surface p-6 sm:p-7" aria-labelledby="official-sources">
          <h2 className="eyebrow" id="official-sources" tabIndex={-1}>
            Official sources
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Go straight to the authority. These are links, not endorsements, and none of these bodies has
            reviewed Valo.
          </p>
          <ul className="mt-5 divide-y divide-border">
            {OFFICIAL_SOURCES.map((s) => (
              <li key={s.url}>
                <a
                  href={safeExternalHref(s.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start justify-between gap-4 py-3.5"
                  data-testid={"link-source-" + sourceId(s.url)}
                >
                  <span>
                    <span className="block font-medium group-hover:underline">{s.name}</span>
                    <span className="block text-sm text-muted-foreground">{s.topic}</span>
                    {s.note && <span className="block text-sm text-muted-foreground">{s.note}</span>}
                  </span>
                  <ExternalLink className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
                </a>
              </li>
            ))}
          </ul>
          <div className="mt-5 border-t border-border pt-4 text-xs text-muted-foreground">
            Valo does not provide legal, tax or accounting advice.
          </div>
        </aside>
      </div>
    </div>
  );
}
