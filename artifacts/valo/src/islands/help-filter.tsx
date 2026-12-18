"use client";

import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { matchesClientSearch } from "@/lib/client-search";
import { SEARCH_LENGTH } from "@/lib/page-filters";
import { useAddressFilters } from "@/lib/use-address-filters";
import { useSearchInput } from "@/lib/use-search-input";
import { useSlashFocus } from "@/lib/use-slash-focus";

/**
 * Progressive client-side filter for the server-rendered Help questions. Operates directly on the
 * rendered `<section data-help-group>` and `<details data-testid="faq-N">` elements so the server
 * HTML keeps every question and link intact for non-JS visitors and accessibility checks. The search
 * is kept in the page's address (WEB-002), so a link to a search opens with it applied.
 */
export function HelpFilter({ total }: { total: number }) {
  const address = useAddressFilters("/help");
  const query = address.draft;
  const term = query.trim().toLowerCase();
  const [result, setResult] = useState<{ term: string; matches: number } | null>(null);
  const autoOpenedRef = useRef<Set<HTMLDetailsElement>>(new Set());
  const inputRef = useSearchInput(address.setDraft);

  useSlashFocus(inputRef);

  useEffect(() => {
    const groups = document.querySelectorAll<HTMLElement>("[data-help-group]");
    let visible = 0;
    for (const group of groups) {
      const items = group.querySelectorAll<HTMLDetailsElement>('[data-testid^="faq-"]');
      let groupVisible = 0;
      for (const item of items) {
        const text = item.textContent ?? "";
        const show = !term || matchesClientSearch(text, term);
        item.hidden = !show;
        if (show) {
          groupVisible++;
          visible++;
          if (term) {
            if (!item.open) {
              item.open = true;
              autoOpenedRef.current.add(item);
            }
          } else if (autoOpenedRef.current.has(item)) {
            item.open = false;
            autoOpenedRef.current.delete(item);
          }
        }
      }
      group.hidden = groupVisible === 0;
    }
    setResult({ term, matches: visible });
  }, [term]);

  return (
    <div className="mb-8">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 sm:max-w-md">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            className="field !pl-10"
            aria-label="Filter help questions"
            aria-keyshortcuts="/"
            placeholder="Search questions (press /)"
            value={query}
            maxLength={SEARCH_LENGTH}
            onChange={(e) => address.setDraft(e.target.value)}
            data-testid="input-help-search"
          />
        </div>
        {query.trim() && (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={address.clear}
            data-testid="button-clear-help-search"
          >
            <X className="h-4 w-4" aria-hidden="true" /> Clear
          </button>
        )}
      </div>
      {term && result?.term === term && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-muted-foreground" data-testid="status-help-matches">
            {result.matches === 0
              ? `No questions match "${query.trim()}". Try another word or use the links above.`
              : `Showing ${result.matches} of ${total} questions.`}
          </p>
          {result.matches === 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                address.clear();
                inputRef.current?.focus();
              }}
            >
              Show all questions
            </button>
          )}
        </div>
      )}
    </div>
  );
}
