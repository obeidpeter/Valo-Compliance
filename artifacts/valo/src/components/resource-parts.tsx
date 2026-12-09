import { SiteLinkTo as Link } from "./site-link";
import { Fragment } from "react";
import type { ReleasedResource, ReleasedResourceKind } from "@workspace/api-client-react";
import { formatDay } from "@/lib/format";
import { safeExternalHref } from "@/lib/safe-href";

export const KIND_LABEL: Record<ReleasedResourceKind, string> = {
  guidance: "Regulatory guidance",
  guide: "Practical guide",
  industry_introduction: "Industry introduction",
  industry_pack: "Industry walkthrough",
  location_pack: "Location pack",
};

export const liveContent = { refetchInterval: 60000, refetchOnWindowFocus: true } as const;

function referenceLinks(text: string, urls: readonly string[]) {
  return text.split(/(\[[^\]\n]+\]\(https:\/\/[^\s)]+\))/g).map((part, index) => {
    const link = /^\[([^\]\n]+)\]\((https:\/\/[^\s)]+)\)$/.exec(part);
    if (!link) return part;
    const safeUrl = urls.includes(link[2]!) ? safeExternalHref(link[2]) : undefined;
    return safeUrl ? (
      <a key={index} href={safeUrl} target="_blank" rel="noopener noreferrer" className="underline">
        {link[1]}
      </a>
    ) : (
      part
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
  sections?: readonly (readonly [string, string])[] | undefined,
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
              <li key={j}>{line.slice(2)}</li>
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

export function resourceCheckLabel(r: ReleasedResource) {
  if (r.publicationMethod === "manual") return r.kind === "guidance" ? "Sources checked" : "Published";
  return r.kind === "guide" && r.sources.length === 0 ? "Draft and evidence checked" : "Sources checked";
}

export function ResourceCard({ r, context = "" }: { r: ReleasedResource; context?: string }) {
  return (
    <Link
      href={"/resources/" + encodeURIComponent(r.slug) + context}
      className="surface group flex h-full flex-col p-5 sm:p-6 transition-colors hover:bg-secondary/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      data-testid={"link-resource-" + r.slug}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="pill pill-forest">{KIND_LABEL[r.kind] ?? r.kind}</span>
        {r.sources.length > 0 && (
          <span className="pill pill-ink">
            {r.sources.length} source{r.sources.length === 1 ? "" : "s"}
          </span>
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
