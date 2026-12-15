import type { ReactNode } from "react";
import { headers } from "next/headers";
import { PublicShell } from "@/components/public-shell";
import { PublicProviders } from "@/islands/public-providers";
import { PageTiming } from "@/islands/page-timing";
import { checkerAvailability } from "@/server/page-api";

// Every response carries its own nonce, so every public page renders per request; none is generated
// ahead of time or kept in Next's caches (decision 0011, point 5).
export const dynamic = "force-dynamic";

export default async function PublicLayout({ children }: { children: ReactNode }) {
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  const topics = await checkerAvailability();
  const browseOnly = !topics?.length;
  return (
    <PublicShell nonce={nonce} browseOnly={browseOnly} topics={topics}>
      <PublicProviders browseOnly={browseOnly}>{children}</PublicProviders>
      {/* The visit's timings, only where the owner has turned page timing on (docs/architecture/page-timing.md). */}
      {process.env.VALO_PAGE_TIMING === "on" && <PageTiming />}
    </PublicShell>
  );
}
