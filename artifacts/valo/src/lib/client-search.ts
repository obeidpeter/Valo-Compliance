import {
  begins,
  filedUnder,
  neededWords,
  read,
  sameAs,
  searchWords,
  wantedWords,
} from "@workspace/valo-core/search-words";

/**
 * Multi-word, plural-aware, Nigerian synonym client search shared by `/help`, `/resources`,
 * and `/industries`. Uses the same word and business-type tables as server-side `/library` search
 * (`@workspace/valo-core/search-words`) so queries like "FIRS", "TIN", "NAFDAC", "bakery",
 * "salon", "hotel", "clinic", "shop", or "download pdf" find matching entries.
 */
export function matchesClientSearch(haystack: string, query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return true;
  if (haystack.toLowerCase().includes(trimmed.toLowerCase())) return true;
  const queryWords = wantedWords(searchWords(trimmed));
  if (!queryWords.length) return true;
  const required = [...neededWords(queryWords)];
  const parsed = read(haystack);
  return required.every((word) => {
    const candidates = [word, ...(sameAs(word) ?? []), ...(filedUnder(word) ?? [])];
    return candidates.some((candidate) => parsed.things.has(candidate) || begins(parsed, candidate));
  });
}
