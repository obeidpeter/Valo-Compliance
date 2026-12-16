import { SiteLinkTo as Link } from "./site-link";
import { Fragment } from "react";
import type { ReleasedResource, ResourceSummary } from "@workspace/api-client-react";
import { formatCount, formatDay } from "@/lib/format";
import { KIND_LABEL } from "@/lib/resource-kind";
import { safeExternalHref } from "@/lib/safe-href";

export { KIND_LABEL };

export const liveContent = {
  refetchInterval: 60000,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const;

function referenceLinks(text: string, urls: readonly string[]) {
  return text.split(/(\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/g).map((part, index) => {
    const link = /^\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)$/.exec(part);
    if (!link) return part;
    const [, label, address] = link;
    const safeUrl = safeExternalHref(address);
    // Navigation references outside the signed citations remain text. Show the address
    // so readers can distinguish the destination from the author's own label.
    if (!safeUrl) return label;
    if (!urls.includes(address!)) return `${label} (${safeUrl})`;
    return (
      <a key={index} href={safeUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {label}
      </a>
    );
  });
}

/** Estimates reading time in whole minutes at 220 words per minute (minimum 1 minute). */
export function estimateReadingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

/** Extracts deterministic section jump links for a guide whose paragraphs match configured sections. */
export function plainTextHeadings(
  text: string,
  sections?: readonly (readonly [string, string])[],
): { id: string; label: string }[] {
  if (!sections?.length) return [];
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const found: { id: string; label: string }[] = [];
  paras.forEach((p, i) => {
    const lines = p.split("\n");
    if (lines.every((line) => /^(?:• |- )/.test(line))) return;
    const section = sections.find(([opening]) => p.startsWith(opening));
    if (section) found.push({ id: `guide-section-${i}`, label: section[1] });
  });
  return found;
}

/** Plaintext paragraphs with optional links to the exact verified sources. */
export function PlainText({
  text,
  className,
  sourceUrls,
  sections,
}: {
  text: string;
  className?: string;
  sourceUrls?: readonly string[] | undefined;
  sections?: readonly (readonly [string, string])[] | undefined;
}) {
  const paras = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  return (
    <div className={className}>
      {paras.map((p, i) => {
        const lines = p.split("\n");
        const section = sections?.find(([opening]) => p.startsWith(opening));
        // A paragraph that is all list lines, written with "• " or with "- ", is a list.
        return lines.every((line) => /^(?:• |- )/.test(line)) ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {lines.map((line, j) => (
              <li key={j}>{sourceUrls ? referenceLinks(line.slice(2), sourceUrls) : line.slice(2)}</li>
            ))}
          </ul>
        ) : (
          <Fragment key={i}>
            {section && (
              <h2 id={`guide-section-${i}`} className="mt-3 scroll-mt-24 font-display text-2xl">
                {section[1]}
              </h2>
            )}
            {(!section || p.replace(/:$/, "") !== section[0]) && (
              <p className="whitespace-pre-line">{sourceUrls ? referenceLinks(p, sourceUrls) : p}</p>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

export function resourceCheckLabel(r: ReleasedResource | ResourceSummary) {
  if (r.publicationMethod === "manual") return r.kind === "guidance" ? "Sources checked" : "Published";
  return r.kind === "guide" && ("sourceCount" in r ? r.sourceCount : r.sources.length) === 0
    ? "Draft and evidence checked"
    : "Sources checked";
}

export function citationLabel(citations: number, documents?: number) {
  if (documents === undefined || !documents || documents >= citations)
    return formatCount(citations) + (citations === 1 ? " source" : " sources");
  return (
    formatCount(documents) +
    (documents === 1 ? " source document" : " source documents") +
    " · " +
    formatCount(citations) +
    " citations"
  );
}
export function ResourceCard({ r, context = "" }: { r: ResourceSummary; context?: string }) {
  return (
    <Link
      href={"/resources/" + encodeURIComponent(r.slug) + context}
      className="surface group flex h-full flex-col p-5 sm:p-6 transition-colors hover:bg-secondary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      data-testid={"link-resource-" + r.slug}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="pill pill-forest">{KIND_LABEL[r.kind] ?? r.kind}</span>
        {r.sourceCount > 0 && (
          <span className="pill pill-ink">{citationLabel(r.sourceCount, r.sourceDocumentCount)}</span>
        )}
      </div>
      <p className="font-display mt-4 text-[1.65rem] leading-tight">{r.title}</p>
      <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{r.summary}</p>
      <p className="mt-auto pt-4 text-xs text-muted-foreground">
        {resourceCheckLabel(r)} {formatDay(r.reviewedAt)}
      </p>
    </Link>
  );
}
