import type { ResourceSummary } from "@workspace/api-client-react";
import { ListResourceSummariesResponse } from "@workspace/api-zod";
import { BreadcrumbsView } from "@/components/breadcrumbs-view";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { basePath } from "@/lib/env";
import { formatDay } from "@/lib/format";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/updates");

const link = "inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4";

export default async function Updates() {
  const read = await readForPage<ResourceSummary[]>(
    "/public/resource-summaries",
    ListResourceSummariesResponse,
  );
  // Only dated public notes are changes. A source check or a first publication is a different event.
  const notes = (read.ok ? read.data : [])
    .flatMap(({ id, slug, title, change }) =>
      change?.note.trim() && Number.isFinite(Date.parse(change.on)) ? [{ id, slug, title, ...change }] : [],
    )
    .sort((a, b) => Date.parse(b.on) - Date.parse(a.on));
  return (
    <div className="mx-auto max-w-6xl px-5 py-10 sm:py-14 lg:px-8">
      <BreadcrumbsView
        linkComponent={PublicLink}
        className="mb-6"
        items={[
          { label: "Home", href: "/" },
          { label: "Guides", href: "/resources" },
          { label: "Guide updates and corrections" },
        ]}
      />
      <PageHeader eyebrow="Editorial record" title="Guide updates and corrections">
        See what changed in the current edition of a guide. Only published guides with a dated change note
        appear here. A new source check alone does not count as an edit.
      </PageHeader>
      <div className="grid items-start gap-10 lg:grid-cols-[1.5fr_1fr]">
        <section aria-labelledby="recent-edits">
          <h2 className="font-display text-3xl" id="recent-edits">
            Latest changes
          </h2>
          {!read.ok ? (
            <div className="mt-4" role="alert">
              We couldn’t load the changes.{" "}
              <a className={link} href={basePath + "/updates"}>
                Try again
              </a>
            </div>
          ) : notes.length ? (
            <ol className="mt-4 divide-y divide-border border-y border-border" data-testid="guide-changes">
              {notes.map((item) => (
                <li key={item.id} className="py-5 [overflow-wrap:anywhere]">
                  <time className="text-sm text-muted-foreground" dateTime={item.on}>
                    {formatDay(item.on)}
                  </time>
                  <h3 className="mt-1 text-lg">
                    <PublicLink href={"/resources/" + encodeURIComponent(item.slug)} className={link}>
                      {item.title}
                    </PublicLink>
                  </h3>
                  <p className="mt-1 whitespace-pre-line leading-relaxed">{item.note}</p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3">There are no published change notes to show yet.</p>
          )}
          <PublicLink href="/resources" className={link + " mt-4"}>
            Browse all guides
          </PublicLink>
        </section>
        <aside className="surface p-5 leading-relaxed sm:p-7">
          <h2 className="font-display text-3xl">How to check a guide</h2>
          <ol className="mt-3 list-decimal space-y-3 pl-5">
            <li>
              Read the scope and check that the topic and place match your business. Practical examples help
              organise your work.
            </li>
            <li>
              On regulatory articles, compare the cited passages with the official source. Several citations
              can point to one document.
            </li>
            <li>
              Check the date and the review note. A check records what the editor saw at the time. Confirm the
              current position with the authority before you act.
            </li>
          </ol>
          <h3 className="mt-6 font-semibold">Found something wrong?</h3>
          <p className="mt-2">
            Choose “Report an error” on the guide or send us its title and the official source. Staff can
            review the report and pause publication while they check.
          </p>
          <PublicLink href="/contact?topic=content_issue" className={link + " mt-2"}>
            Suggest a correction
          </PublicLink>
        </aside>
      </div>
    </div>
  );
}
