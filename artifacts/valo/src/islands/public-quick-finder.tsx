"use client";

import { useRouter } from "next/navigation";
import { basePath } from "@/lib/env";
import { QuickFinderDialog } from "@/islands/quick-finder";

/**
 * Public-page wrapper for QuickFinderDialog that uses Next.js App Router navigation for
 * server-rendered public pages while keeping QuickFinderDialog itself router-agnostic for the
 * Wouter workspace shell.
 */
export function PublicQuickFinderDialog({ browseOnly = false }: { browseOnly?: boolean }) {
  const router = useRouter();
  return (
    <QuickFinderDialog
      mode="public"
      browseOnly={browseOnly}
      onNavigate={(href, serverPage) => {
        if (serverPage) {
          router.push(href);
        } else {
          window.location.assign(basePath + href);
        }
      }}
    />
  );
}
