"use client";

import { useBrowseOnly } from "@/islands/public-providers";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Clock, ExternalLink, FileX, Printer, Scale } from "lucide-react";
import {
  useGetReleasedResource,
  getGetReleasedResourceQueryKey,
  useListPublicCatalogue,
  getListPublicCatalogueQueryKey,
  type ReleasedResource,
  type CataloguePage,
} from "@workspace/api-client-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { PublicLink as Link } from "@/components/public-link";
import { SharePageButton } from "@/components/share-page-button";
import { EmptyState, ErrorState, Notice, Skel } from "@/components/states";
import { safeExternalHref } from "@/lib/safe-href";
import {
  KIND_LABEL,
  PlainText,
  citationLabel,
  estimateReadingMinutes,
  plainTextHeadings,
  resourceCheckLabel,
  liveContent,
} from "@/components/resource-parts";
import { describeError } from "@/lib/describe-error";
import { formatCount, formatDay } from "@/lib/format";
import { formatIndustrySlug } from "@/lib/industry-display";
import { useIdentity } from "@/islands/identity-store";
import { practicalGuideJourney, guideFileParams, type PracticalJourney } from "@/lib/practical-guide-journey";
import { startPath } from "@/lib/landing-tasks";
import { fromServer } from "@/lib/server-data";
import { filteredHref, pickedFilter, typedSearch } from "@/lib/page-filters";
import { signUpFor } from "@/lib/start";
import { updatedLine } from "@/lib/library-change";
import { pageHeadings, relatedTemplatesHint, sourceLine } from "@/lib/guidance-record";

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

/** A released resource, starting from what the server read. When the server found none, the page says
 * so at once while the browser checks again. */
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
              label: industryOrigin ? formatIndustrySlug(originIndustry) : "Guides",
              href: backHref,
              testId: "link-resources",
            },
            ...(r ? [{ label: r.title }] : []),
          ]}
        />
        {r && (
          <div className="flex flex-wrap items-center gap-2">
            <SharePageButton title={r.title} />
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => window.print()}
              data-testid="button-print-guide"
            >
              <Printer className="h-4 w-4" aria-hidden="true" /> Print guide
            </button>
          </div>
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
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      More for {formatIndustrySlug(industry)}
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
                  className="surface no-print hidden p-5 lg:block"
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
