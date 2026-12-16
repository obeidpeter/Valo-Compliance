"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { PublicLink } from "@/components/public-link";
import type { SiteLink } from "@/components/site-chrome";
import { SiteLinkContext } from "@/components/site-link";
import { keepFocusClearOfBars } from "@/lib/focus-clear";

const BrowseOnly = createContext(true);
export function useBrowseOnly() {
  return useContext(BrowseOnly);
}

/**
 * What the islands of a server-rendered page share: one query client for the reads they make from the
 * browser, which retries a failed read twice unless the API refused it, and the public link for the
 * shared components they render.
 */
export function PublicProviders({
  children,
  browseOnly = true,
}: {
  children: ReactNode;
  browseOnly?: boolean;
}) {
  useEffect(() => {
    keepFocusClearOfBars();
  }, []);
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          mutations: { retry: false, networkMode: "always" },
          queries: {
            refetchOnWindowFocus: false,
            retry: (count, error) => {
              const status = (error as { status?: number })?.status;
              return !(status && status >= 400 && status < 500) && count < 2;
            },
          },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <BrowseOnly.Provider value={browseOnly}>
        <SiteLinkContext.Provider value={PublicLink as SiteLink}>{children}</SiteLinkContext.Provider>
      </BrowseOnly.Provider>
    </QueryClientProvider>
  );
}
