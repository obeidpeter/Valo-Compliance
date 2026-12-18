"use client";

import { useEffect, useRef, useState } from "react";
import { PublicLink } from "@/components/public-link";
import { matchesClientSearch } from "@/lib/client-search";
import { formatCount } from "@/lib/format";
import { BUSINESS_TERMS, glossaryTermId } from "@/lib/glossary-terms";

export function BusinessTerms() {
  const [query, setQuery] = useState("");
  const syncedUrl = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const initial = new URLSearchParams(window.location.search).get("q")?.slice(0, 80) ?? "";
    if (initial) setQuery(initial);
    syncedUrl.current = true;
  }, []);

  function updateQuery(next: string) {
    setQuery(next);
    if (!syncedUrl.current) return;
    const url = new URL(window.location.href);
    const trimmed = next.trim();
    if (trimmed) url.searchParams.set("q", trimmed);
    else url.searchParams.delete("q");
    history.replaceState(history.state, "", url.pathname + url.search + url.hash);
  }

  const found = BUSINESS_TERMS.filter(([term, definition]) =>
    matchesClientSearch(term + " " + definition, query),
  );
  return (
    <>
      <label htmlFor="terms-search" className="font-medium">
        Find a term or abbreviation
      </label>
      <div className="mt-2 flex gap-2">
        <input
          ref={inputRef}
          className="field min-w-0"
          id="terms-search"
          type="search"
          maxLength={80}
          placeholder="Try CAC, deposit or invoice"
          value={query}
          onChange={(e) => updateQuery(e.target.value)}
        />
        {query && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              updateQuery("");
              inputRef.current?.focus();
            }}
          >
            Clear
          </button>
        )}
      </div>
      <p role="status" className="mt-3 text-sm text-muted-foreground">
        {found.length === 0
          ? "No matches. Try fewer words or clear the search."
          : formatCount(found.length) + (found.length === 1 ? " term" : " terms")}
      </p>
      {found.length > 0 && (
        <dl
          className="mt-5 grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2"
          data-testid="glossary-terms"
        >
          {found.map(([term, definition, action, href]) => (
            <div className="flex flex-col bg-card p-5" key={term} id={glossaryTermId(term)}>
              <dt className="font-display text-2xl">{term}</dt>
              <dd className="mt-1 flex grow flex-col items-start gap-3">
                <p className="grow leading-relaxed text-muted-foreground">{definition}</p>
                <PublicLink
                  className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4"
                  href={href}
                >
                  {action}
                </PublicLink>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
