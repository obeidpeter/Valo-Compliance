import ClientApp from "@/client-app";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { launchedSite } from "@/lib/launch";
import { fixedPageMetadata } from "@/server/page-metadata";

const SPA_PREFIXES = new Set([
  "sign-in",
  "sign-up",
  "workspace",
  "staff",
  "support",
  "account-access",
  "unsubscribe",
]);

/** The browser app's pages: a fixed public page the browser still renders gets its own title and
 * description; every other page, private or unknown, is described as neither. Released items' pages
 * have their own routes (decision 0011). */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug?: string[] }>;
}): Promise<Metadata> {
  const { slug = [] } = await params;
  const path = "/" + slug.map(encodeURIComponent).join("/");
  if (slug[0] === "sign-in") {
    return { title: "Sign in — Valo", robots: { index: false, follow: false } };
  }
  if (slug[0] === "sign-up") {
    return { title: "Create account — Valo", robots: { index: false, follow: false } };
  }
  return fixedPageMetadata(path);
}

export default async function Page({ params }: { params: Promise<{ slug?: string[] }> }) {
  const { slug = [] } = await params;
  const first = slug[0] ?? "";
  const allowed = SPA_PREFIXES.has(first) || (!launchedSite() && first === "development");
  if (!allowed) notFound();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  return <ClientApp nonce={nonce} />;
}
