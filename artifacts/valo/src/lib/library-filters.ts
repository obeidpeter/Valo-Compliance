import type { ListPublicCatalogueParams, ListPublicCatalogueType } from "@workspace/api-client-react";
import { GUIDED_TEMPLATE_IDS } from "@workspace/valo-core/guided";
import {
  begins,
  filedUnder,
  matchingTopics,
  neededWords,
  read,
  sameAs,
  searchWords,
  wantedWords,
} from "@workspace/valo-core/search-words";
import { clippedSearch } from "./page-filters";

/** The kinds of item the library lists, with each filter button's label. */
export const LIBRARY_TYPES: { v: ListPublicCatalogueType; l: string }[] = [
  { v: "all", l: "Everything" },
  { v: "template", l: "Templates" },
  { v: "guidance", l: "Guidance" },
  { v: "article", l: "Articles" },
  { v: "industry", l: "Industry pages" },
  { v: "service", l: "Service enquiries" },
];

/** Every category the public catalogue emits across reviewed, manual and directory items. */
export const LIBRARY_CATEGORIES = [
  "Finance and operations",
  "People",
  "Agreements and sales",
  "Privacy and data",
  "Business management",
  "Business templates",
  "Business guidance",
  "Regulatory guidance",
  "Practical business guides",
  "Industry guidance",
  "Industry introductions",
  "Industry packs",
  "Location guidance",
  "Industry directory",
  "Service enquiries",
] as const;

export type LibraryFilters = {
  q: string;
  type: ListPublicCatalogueType;
  industry: string;
  page: number;
  guided?: "yes";
  category: string;
  access: "all" | "free" | "premium";
  sort: "relevance" | "name" | "recently_checked";
};

/** The library's filters from its address's query, with anything unknown read as its default. */
export function libraryFilters(sp: URLSearchParams): LibraryFilters {
  const typeRaw = sp.get("type") ?? "all";
  const pageValue = Number(sp.get("page"));
  return {
    // As the box shows it and the API reads it, so that the page never has to correct its own address.
    q: clippedSearch(sp.get("q") ?? ""),
    ...(typeRaw === "template" && sp.get("guided") === "yes" ? { guided: "yes" as const } : {}),
    type: (LIBRARY_TYPES.some((t) => t.v === typeRaw) ? typeRaw : "all") as ListPublicCatalogueType,
    industry: sp.get("industry") ?? "",
    page: Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : 1,
    category: sp.get("category") ?? "",
    access: (["free", "premium"].includes(sp.get("access") ?? "") ? sp.get("access") : "all") as
      "all" | "free" | "premium",
    sort: (["name", "recently_checked"].includes(sp.get("sort") ?? "") ? sp.get("sort") : "relevance") as
      "relevance" | "name" | "recently_checked",
  };
}

/** The catalogue request the filters make. */
export function catalogueParams(f: LibraryFilters): ListPublicCatalogueParams {
  return {
    type: f.type,
    page: f.page,
    ...(f.guided && { templateIds: GUIDED_TEMPLATE_IDS.join(",") }),
    ...(f.category ? { category: f.category } : {}),
    access: f.access,
    sort: f.sort,
    ...(f.q ? { q: f.q } : {}),
    ...(f.industry ? { industry: f.industry } : {}),
  };
}

/** The library's address for the filters with `next` applied: it goes back to the first page and
 * leaves out every default. */
export function libraryHref(f: LibraryFilters, next: Record<string, string | number | undefined>) {
  const merged = new URLSearchParams();
  const all = {
    q: f.q,
    type: f.type,
    industry: f.industry,
    category: f.category,
    access: f.access,
    sort: f.sort,
    page: 1,
    guided: f.guided,
    ...next,
  } as Record<string, string | number | undefined>;
  Object.entries(all).forEach(([k, v]) => {
    if (
      (k === "guided" && all.type !== "template") ||
      v === undefined ||
      v === "" ||
      (["type", "access"].includes(k) && v === "all") ||
      (k === "sort" && v === "relevance") ||
      (k === "page" && v === 1)
    )
      return;
    merged.set(k, String(v));
  });
  const s = merged.toString();
  return "/library" + (s ? "?" + s : "");
}

/** What each kind of item is called on a result. */
const TYPE_NAMES: Record<string, string> = {
  template: "Template",
  guidance: "Guidance",
  article: "Article",
  industry: "Industry page",
  service: "Service enquiry",
};
export function typeName(type: string, category?: string) {
  if (category === "Practical business guides") return "Practical guide";
  if (category === "Industry introductions") return "Industry introduction";
  if (category === "Industry packs") return "Industry walkthrough";
  if (category === "Regulatory guidance") return "Regulatory guidance";
  return TYPE_NAMES[type] ?? type;
}

/** An industry's name as a page writes it. The list of industries has them in lower case; a page
 * starts each with a capital, and changes nothing else. */
export const industryName = (title: string) => title.charAt(0).toUpperCase() + title.slice(1);

/**
 * A catalogue item's industries in words. The catalogue gives them as short codes joined by commas,
 * or as "All industries"; a result shows the names as written, never the codes. One or two are
 * named, more are counted, and a code the list of industries does not have is left out. Null when
 * there is no name to show.
 */
export function industryLabel(industry: string, names: ReadonlyMap<string, string>): string | null {
  if (industry === "All industries") return industry;
  const found = industry
    .split(",")
    .map((code) => names.get(code.trim()))
    .filter((name): name is string => !!name)
    .map(industryName);
  if (found.length === 0) return null;
  return found.length <= 2 ? found.join(" · ") : `${found[0]} and ${found.length - 1} more`;
}

export function templateMode(item: { templateNumber?: string; templateId?: string; access?: string }) {
  const id = item.templateNumber ?? item.templateId;
  if (GUIDED_TEMPLATE_IDS.some((key) => key === id)) return "Start from questions";
  return item.access === "premium" ? "File download only" : "Make a copy in Valo";
}

type SearchItem = { title: string; type?: string; summary?: string; category?: string; industry?: string };

function matches(text: ReturnType<typeof read>, word: string) {
  const same = sameAs(word) ?? [word];
  const under = filedUnder(word);
  return (
    begins(text, word) ||
    same.every((w) => text.things.has(w)) ||
    (!!under && under.every((w) => text.things.has(w)))
  );
}

// Preserve the server's ranking and page boundaries. A plural, synonym or prefix
// can be as strong a title match as a literal fragment.
export function relatedStart(query: string, items: readonly SearchItem[]) {
  const required = [...neededWords(wantedWords(searchWords(query)))];
  if (!required.length) return items.length;
  const weaker = items.findIndex((item) => {
    const title = read(item.title);
    return !required.every((word) => matches(title, word));
  });
  return weaker < 0 ? items.length : weaker;
}

/** Explain only public metadata that actually matches, in the same vocabulary as the search. */
export function relatedReason(query: string, item: SearchItem) {
  const words = [...neededWords(wantedWords(searchWords(query)))];
  if (!words.length) return "";
  const title = read(item.title);
  const fields = [
    ["title", title],
    ["description", read(item.summary ?? "")],
    ["category", read(item.category ?? "")],
    ["industry", read(item.industry === "All industries" ? "" : (item.industry ?? ""))],
    ["topic", matchingTopics(item.type ?? "", title)],
    ["resource type", read(item.type ?? "")],
  ] as const;
  const found = new Set<string>();
  for (const word of words) {
    const field = fields.find(([, text]) => matches(text, word));
    if (field) found.add(field[0]);
  }
  return found.size
    ? "Matched by " + [...found].join(" and ") + "."
    : "Matched by related words across this result.";
}
