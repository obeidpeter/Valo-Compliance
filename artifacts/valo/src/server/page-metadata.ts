import type { Metadata } from "next";
import { launchedSite } from "@/lib/launch";
import { pageTitle, UNAVAILABLE_TITLE } from "@/lib/page-titles";
import { metadataOrigin, publicPages } from "@/lib/public-metadata";
import { publicDiscovery } from "./page-api";

/** A public page's own robots: out of search engines until the owner's approval of the launch is in the
 * code (docs/architecture/launch-change.md); then the page may be indexed. An unavailable page stays out. */
const publicRobots = (): Metadata["robots"] => (launchedSite() ? undefined : { index: false, follow: false });

const OG_IMAGE_ALT = "Valo — Business documents and source-backed guidance for Nigerian small businesses";

function socialImages(origin: string | null | undefined) {
  if (!origin) return undefined;
  return [{ url: `${origin}/og-image.png`, width: 1200, height: 630, alt: OG_IMAGE_ALT }];
}

/** The metadata of a fixed public page: its title and description from the list the sitemap and the
 * browser app also use, and its canonical address on the configured origin. Every page stays out of
 * search engines while launch is not approved. */
export function fixedPageMetadata(path: string): Metadata {
  const page = publicPages[path];
  if (!page) return { title: UNAVAILABLE_TITLE, robots: { index: false, follow: false } };
  const origin = metadataOrigin();
  const title = pageTitle(page.title);
  const url = origin ? origin + path : undefined;
  const images = socialImages(origin);
  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title,
    description: page.description,
    alternates: url ? { canonical: url } : undefined,
    openGraph: {
      title,
      description: page.description,
      type: "website",
      siteName: "Valo",
      locale: "en_NG",
      ...(url ? { url } : {}),
      ...(images ? { images } : {}),
    },
    twitter: {
      card: origin ? "summary_large_image" : "summary",
      title,
      description: page.description,
      ...(origin ? { images: [`${origin}/og-image.png`] } : {}),
    },
    robots: publicRobots(),
  };
}

/** The metadata of a released item's page: its title and description as the API's discovery list
 * gives them, the same list the sitemap uses, or the unavailable title when the API does not list
 * the item. */
export async function detailPageMetadata(path: string): Promise<Metadata> {
  const detail = (await publicDiscovery()).find((item) => item.path === path);
  if (!detail) return { title: UNAVAILABLE_TITLE, robots: { index: false, follow: false } };
  const origin = metadataOrigin();
  // An industry is listed under its name in lower case; its page, like its heading, starts it with
  // a capital. Every other title already does.
  const title = pageTitle(detail.title.charAt(0).toUpperCase() + detail.title.slice(1));
  const url = origin ? origin + path : undefined;
  const images = socialImages(origin);
  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title,
    description: detail.description,
    alternates: url ? { canonical: url } : undefined,
    openGraph: {
      title,
      description: detail.description,
      type: "article",
      siteName: "Valo",
      locale: "en_NG",
      ...(url ? { url } : {}),
      ...(images ? { images } : {}),
    },
    twitter: {
      card: origin ? "summary_large_image" : "summary",
      title,
      description: detail.description,
      ...(origin ? { images: [`${origin}/og-image.png`] } : {}),
    },
    robots: publicRobots(),
  };
}
