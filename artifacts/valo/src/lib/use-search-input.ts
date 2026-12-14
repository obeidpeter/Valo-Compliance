"use client";

import { useLayoutEffect, useRef } from "react";
import { clippedSearch, SEARCH_LENGTH, typedSearch } from "./page-filters";

/**
 * The search box is editable as soon as the HTML arrives. React can preserve an early edit in
 * the input without calling onChange. Adopt it once, before the first repaint, so that typing
 * (or clearing an existing search) also updates the results and the address.
 */
export function useSearchInput(setDraft: (value: string) => void) {
  const ref = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const input = ref.current;
    if (input && input.value !== input.defaultValue) setDraft(input.value.slice(0, SEARCH_LENGTH));

    // In WebKit, Back can arrive before the router has committed the previous search. If that
    // commit overwrites the restored URL, repair this entry without replacing the Forward list.
    const path = window.location.pathname;
    let frame = 0;
    const restore = () => {
      window.cancelAnimationFrame(frame);
      if (window.location.pathname !== path) return;
      const { href, search, hash } = window.location;
      const previous = clippedSearch(ref.current?.value ?? "");
      const query = typedSearch(new URLSearchParams(search));
      setDraft(query);
      if (previous === query) return;
      frame = window.requestAnimationFrame(() => {
        if (window.location.pathname !== path || window.location.hash !== hash) return;
        if (typedSearch(new URLSearchParams(window.location.search)) === previous)
          window.history.replaceState(null, "", href);
      });
    };
    window.addEventListener("popstate", restore);
    return () => {
      window.removeEventListener("popstate", restore);
      window.cancelAnimationFrame(frame);
    };
  }, [setDraft]);
  return ref;
}
