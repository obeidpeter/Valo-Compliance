import {
  baseWord,
  filedUnder,
  neededWords,
  plainText,
  sameAs,
  searchWords,
  wantedWords,
} from "./search-words";

/** Public metadata only. Callers supply currently eligible releases or shipped
 * public directory pages, never candidate bodies or customer drafts. */
export type ReleasedLibraryItem = {
  id: string;
  slug: string;
  title: string;
  type: string;
  industry: string;
  summary: string;
  templateId?: string;
  /** The template's number in the specification's list, when it is known (`TPL-29`). */
  templateNumber?: string;
  category?: string;
  access?: "free" | "premium";
  amountKobo?: number;
  priceId?: string;
  freeDownloadPath?: string;
  downloadFormat?: "docx" | "pdf";
  premiumDownloadPath?: string;
  reviewedAt?: string;
  href?: string;
};
/** A template's number in the specification's list. */
export const TEMPLATE_NUMBER = /^TPL-\d{2}$/;
export type CatalogueQuery = {
  q?: string | undefined;
  type?: string | undefined;
  industry?: string | undefined;
  category?: string | undefined;
  access?: string | undefined;
  sort?: string | undefined;
  page?: number | undefined;
  /** Only the templates with these numbers, comma-separated, as the route validated them. */
  templateIds?: string | undefined;
};
/** What a search compares of a text: its words as typed, for a word still being typed; its words as a
 * search reads them; and those with every other word for the same thing. */
function read(text: string) {
  const words = searchWords(text);
  return {
    typed: plainText(text).split(" ").filter(Boolean),
    words,
    things: new Set(words.flatMap((word) => [word, ...(sameAs(word) ?? [])])),
  };
}
/** Everyday names for topics when a guide's published heading describes the work.
 * The topic is searchable alongside the original title and never overrides a filter. */
const guideTopics: readonly (readonly [readonly string[], string])[] = (
  [
    ["transaction details", "customer receipts"],
    ["collecting customer information", "customer privacy notices"],
    ["organise business records", "document filing"],
    ["customer data goes outside nigeria", "sharing personal information abroad"],
  ] as const
).map(([heading, topic]) => [searchWords(heading), topic] as const);

type TokenizedLibraryItem = {
  title: ReturnType<typeof read>;
  topics: ReturnType<typeof read>;
  whole: ReturnType<typeof read>;
};
const TOKENIZED_CACHE_MAX = 500;
const tokenizedItems = new Map<string, TokenizedLibraryItem>();
function tokenizeItem(item: ReleasedLibraryItem): TokenizedLibraryItem {
  const key = `${item.id}\0${item.title}\0${item.summary}\0${item.industry}\0${item.type}\0${item.category ?? ""}`;
  let cached = tokenizedItems.get(key);
  if (cached) return cached;
  const title = read(item.title);
  const topics = read(
    item.type === "article" || item.type === "guidance"
      ? guideTopics
          .filter(([headingWords]) => runAt(title.words, headingWords) >= 0)
          .map(([, topic]) => topic)
          .join(" ")
      : "",
  );
  const whole = read(
    [
      item.title,
      ...topics.typed,
      item.summary,
      item.category ?? "",
      item.industry === "All industries" ? "" : item.industry,
      item.type,
    ].join(" "),
  );
  cached = { title, topics, whole };
  if (tokenizedItems.size >= TOKENIZED_CACHE_MAX) {
    const oldest = tokenizedItems.keys().next().value;
    if (oldest !== undefined) tokenizedItems.delete(oldest);
  }
  tokenizedItems.set(key, cached);
  return cached;
}
/** Whether a text has a word that begins with this one, or with the word it comes from. */
function begins(text: ReturnType<typeof read>, word: string) {
  const starts = [word, baseWord(word)].filter((start): start is string => start !== null);
  return starts.some(
    (start) => text.typed.some((w) => w.startsWith(start)) || text.words.some((w) => w.startsWith(start)),
  );
}
/** A text's words with each written as the one word the lists have for it, and without the small
 * words when it has others: two texts that say the same thing in other words read the same. */
const said = (words: readonly string[], same = true) =>
  wantedWords(words).flatMap((word) => (same ? (sameAs(word) ?? [word]) : [word]));
/** Where a title has the words of a search next to each other and in order: 0 at its start, and -1
 * when it does not. Whole words only, so that "hospital" is not found in "hospitality". */
function runAt(title: readonly string[], run: readonly string[]) {
  for (let at = 0; at + run.length <= title.length; at++)
    if (run.every((word, i) => title[at + i] === word)) return at;
  return -1;
}
/**
 * How well an item answers a search (docs/architecture/public-search.md): how many of the words it
 * must have it has and lacks, and a score that is more the more of the wanted words its title has,
 * and most when its title is the search, begins with it or has its words together. When two items
 * tie on matched-word score, a title with a higher share of its words matched ranks ahead of a
 * longer title that happens to contain one matched word.
 *
 * A word is found where the item has a word that begins with it, another word for the same thing, or
 * the word the site files it under. An item's title, description, category, industry and kind are all
 * read; "All industries" is not, since it names no industry. A word that says only that the searcher
 * is a business rules no item out when the search has other words.
 */
export function searchScore(q: string) {
  const all = searchWords(q),
    wanted = wantedWords(all),
    needed = neededWords(wanted);
  const phrases = [said(all), said(all, false)];
  return (item: ReleasedLibraryItem) => {
    const { title, topics, whole } = tokenizeItem(item);
    let score = 0,
      has = 0,
      lacks = 0,
      titleHits = 0;
    for (const word of wanted) {
      const same = sameAs(word) ?? [word],
        filed = filedUnder(word);
      const sameIn = (text: typeof whole) => same.every((w) => text.things.has(w)),
        filedIn = (text: typeof whole) => !!filed && filed.every((w) => text.things.has(w));
      if (!begins(whole, word) && !sameIn(whole) && !filedIn(whole)) {
        if (needed.has(word)) lacks++;
        continue;
      }
      if (needed.has(word)) has++;
      if (sameIn(title)) {
        score += 30;
        titleHits++;
      } else if (filedIn(title)) {
        score += 20;
        titleHits++;
      } else if (begins(title, word)) {
        score += 10;
        titleHits++;
      } else if (sameIn(topics)) {
        score += 8;
      } else {
        score += 1;
      }
    }
    if (titleHits > 0) {
      const titleLength = Math.max(1, wantedWords(title.words).length);
      score += Math.round((Math.min(titleHits, titleLength) / titleLength) * 100) / 1000;
    }
    const names = [said(title.words), said(title.words, false)];
    const together = Math.max(
      ...phrases.map((phrase, i) => {
        const name = names[i]!,
          at = runAt(name, phrase);
        return at < 0 ? 0 : at > 0 ? 100 : name.length === phrase.length ? 1000 : 200;
      }),
    );
    return { has, lacks, score: score + together };
  };
}
/** An item's score for a search, or -1 when it lacks a word it must have. */
export function relevance(item: ReleasedLibraryItem, q: string) {
  const found = searchScore(q)(item);
  return found.lacks ? -1 : found.score;
}
export function paginateReleasedItems(released: ReleasedLibraryItem[], query: CatalogueQuery = {}) {
  const page = Number.isSafeInteger(query.page) && query.page! > 0 ? query.page! : 1;
  const q = query.q?.trim().slice(0, 120) ?? "";
  const numbers = query.templateIds ? new Set(query.templateIds.split(",")) : undefined;
  const found = q ? searchScore(q) : () => ({ has: 0, lacks: 0, score: 0 });
  const within = released
    .map((item, index) => ({ item, index, ...found(item) }))
    .filter(
      ({ item }) =>
        (!query.type || query.type === "all" || item.type === query.type) &&
        (!query.industry ||
          item.industry === "All industries" ||
          item.industry.split(",").includes(query.industry)) &&
        (!query.category || item.category === query.category) &&
        (!query.access || query.access === "all" || item.access === query.access) &&
        (!numbers || (item.templateNumber !== undefined && numbers.has(item.templateNumber))),
    );
  const every = within.filter((row) => row.lacks === 0);
  // Nothing has every word it must have: the closest items are those that have at least one of them
  // and lack the fewest (docs/architecture/public-search.md).
  const some = every.length ? [] : within.filter((row) => row.has > 0);
  const fewest = Math.min(...some.map((row) => row.lacks));
  const ranked = every.length ? every : some.filter((row) => row.lacks === fewest);
  ranked.sort((a, b) => {
    if (query.sort === "name")
      return a.item.title.localeCompare(b.item.title, "en-NG") || a.item.id.localeCompare(b.item.id);
    if (query.sort === "recently_checked")
      return (
        (Date.parse(b.item.reviewedAt ?? "") || 0) - (Date.parse(a.item.reviewedAt ?? "") || 0) ||
        a.index - b.index
      );
    return b.score - a.score || a.index - b.index;
  });
  return {
    items: ranked.slice((page - 1) * 20, page * 20).map((r) => r.item),
    total: ranked.length,
    page,
    heldTemplates: Math.max(0, 40 - released.filter((i) => i.type === "template").length),
    ...(some.length ? { closest: true } : {}),
  };
}
export function templateCategory(id: string) {
  const n = Number(id.replace(/^TPL-/, ""));
  if ([1, 2, 3, 4, 5, 6, 7, 12].includes(n)) return "Finance and operations";
  if ([10, 11, 16, 17, 26, 27, 28].includes(n)) return "People";
  if ([13, 14, 15, 18, 19, 20, 21, 22, 23, 39].includes(n)) return "Agreements and sales";
  if ([29, 30, 31, 32].includes(n)) return "Privacy and data";
  return "Business management";
}
export function templateSummary(id: string) {
  const summaries: Record<string, string> = {
    "TPL-01": "Prepare an invoice showing items, prices and payment details supplied by your business.",
    "TPL-02": "Prepare a quotation with proposed prices and scope for a customer.",
    "TPL-03":
      "Record a payment received using details you confirm; a draft receipt does not verify a payment.",
    "TPL-04": "Record goods or services ordered from a supplier in a purchase order.",
    "TPL-05": "Record goods dispatched or delivered and the details supplied by your business.",
    "TPL-06": "Record staff expenses, amounts and reimbursement details for internal review.",
    "TPL-07": "Record stock movements, inventory receipts, issues and physical counts.",
    "TPL-08": "Record meeting discussions, decisions, action owners and minutes.",
    "TPL-09": "Record a customer complaint, reported problem and follow-up actions.",
    "TPL-10": "Record an employee leave or holiday request and internal approval details.",
    "TPL-11": "Organise staff onboarding and new employee induction tasks.",
    "TPL-12": "Prepare a payment reminder from an invoice balance and dates you supply.",
    "TPL-13": "Prepare service agreement details, responsibilities and commercial scope for review.",
    "TPL-14": "Prepare consultancy engagement details, deliverables and proposed fees for review.",
    "TPL-15": "Prepare confidentiality and non-disclosure agreement details for review.",
    "TPL-16": "Prepare employment contract details from the role and terms you supply.",
    "TPL-17": "Prepare a job offer letter from confirmed role and pay details.",
    "TPL-18": "Prepare supplier agreement details and purchasing arrangements for review.",
    "TPL-19": "Prepare sales agreement details from supplied goods, prices and terms.",
    "TPL-20": "Prepare partnership agreement details and proposed responsibilities for review.",
    "TPL-21": "Prepare independent contractor engagement details and deliverables for review.",
    "TPL-22": "Organise a business proposal with your objectives, scope and costs.",
    "TPL-23": "Define a statement of work with project scope and deliverables for review.",
    "TPL-24": "Record procurement bids, evaluation criteria and supplier comparisons.",
    "TPL-25": "Record a proposed board resolution and supplied decision details.",
    "TPL-26": "Organise an employee handbook with supplied workplace policies for review.",
    "TPL-27": "Prepare a staff leave policy from the rules your business supplies.",
    "TPL-28": "Organise a disciplinary procedure and internal staff process for review.",
    "TPL-29": "Prepare a privacy notice describing the personal data practices you supply.",
    "TPL-30": "Prepare website terms and conditions from supplied service details for review.",
    "TPL-31": "Prepare a data processing agreement describing supplied processing roles.",
    "TPL-32": "Organise a data retention policy and supplied record disposal schedule.",
    "TPL-33": "Record health and safety checks, workplace hazards and follow-up actions.",
    "TPL-34": "Record an incident, accident details and actions using confirmed facts.",
    "TPL-35": "Document a standard operating procedure with work steps and responsibilities.",
    "TPL-36": "Organise a product recall plan with supplied contacts and response steps.",
    "TPL-37": "Record food hygiene checks and cleaning observations.",
    "TPL-38": "Record equipment maintenance, servicing dates and repair notes.",
    "TPL-39": "Organise a commercial lease checklist for premises review.",
    "TPL-40": "Organise a compliance evidence checklist from the records your business identifies.",
  };
  return (
    summaries[id] ??
    "Prepare this business document using your own information. Check its scope and required inputs before use."
  );
}
export function recommendTemplates(items: ReleasedLibraryItem[], savedIds: string[], activities: unknown) {
  const selected = new Set(savedIds),
    saved = items.filter((i) => i.templateId && selected.has(i.templateId));
  const categories = new Set(saved.map((i) => i.category).filter(Boolean));
  const supplied = Array.isArray(activities)
    ? activities.filter((x): x is string => typeof x === "string")
    : [];
  return items
    .filter((i) => i.type === "template" && i.templateId && !selected.has(i.templateId))
    .map((item) => {
      const industry = item.industry.split(",").some((s) => supplied.includes(s));
      const related = !!item.category && categories.has(item.category);
      return {
        ...item,
        reason: industry
          ? "Matches an activity in your business profile"
          : related
            ? "In a category you saved"
            : "General business template",
        score: (industry ? 20 : 0) + (related ? 10 : 0),
      };
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, "en-NG"))
    .slice(0, 6)
    .map(({ score, ...item }) => item);
}
