import type { Metadata } from "next";
import type { PublicCoverage, ReleasedResource, ReleasedTemplate } from "@workspace/api-client-react";
import {
  GetPublicCoverageResponse,
  GetReleasedResourceResponse,
  GetReleasedTemplateResponse,
} from "@workspace/api-zod";
import { launchedSite } from "@/lib/launch";
import { pageTitle, UNAVAILABLE_TITLE } from "@/lib/page-titles";
import { metadataOrigin, publicPages } from "@/lib/public-metadata";
import { publicDiscovery, readForPage } from "./page-api";
import { segment } from "./public-api";

/** A public page's own robots: out of search engines until the owner's approval of the launch is in the
 * code (docs/architecture/launch-change.md); then the page may be indexed. An unavailable page stays out. */
const publicRobots = (): Metadata["robots"] => (launchedSite() ? undefined : { index: false, follow: false });

const OG_IMAGE_ALT = "Valo — Business documents and source-backed guidance for Nigerian small businesses";
const INDUSTRY_DIRECTORY_DESCRIPTION =
  "Browse this industry’s coverage page. Only currently released guidance is shown; coverage gaps are not exemptions.";

function socialImages(origin: string | null | undefined) {
  if (!origin) return undefined;
  return [{ url: `${origin}/og-image.png`, width: 1200, height: 630, alt: OG_IMAGE_ALT }];
}

function unavailableMetadata(): Metadata {
  return { title: UNAVAILABLE_TITLE, robots: { index: false, follow: false } };
}

function buildDetailMetadata(path: string, rawTitle: string, description: string): Metadata {
  const origin = metadataOrigin();
  // An industry is listed under its name in lower case; its page, like its heading, starts it with
  // a capital. Every other title already does.
  const title = pageTitle(rawTitle.charAt(0).toUpperCase() + rawTitle.slice(1));
  const url = origin ? origin + path : undefined;
  const images = socialImages(origin);
  return {
    ...(origin ? { metadataBase: new URL(origin) } : {}),
    title,
    description,
    alternates: url ? { canonical: url } : undefined,
    openGraph: {
      title,
      description,
      type: "article",
      siteName: "Valo",
      locale: "en_NG",
      ...(url ? { url } : {}),
      ...(images ? { images } : {}),
    },
    twitter: {
      card: origin ? "summary_large_image" : "summary",
      title,
      description,
      ...(origin ? { images: [`${origin}/og-image.png`] } : {}),
    },
    robots: publicRobots(),
  };
}

/** The metadata of a fixed public page: its title and description from the list the sitemap and the
 * browser app also use, and its canonical address on the configured origin. Every page stays out of
 * search engines while launch is not approved. */
export function fixedPageMetadata(path: string): Metadata {
  const page = publicPages[path];
  if (!page) return unavailableMetadata();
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

/** Reuses the request-cached template detail read instead of scanning /public/discovery. */
export async function templatePageMetadata(slug: string): Promise<Metadata> {
  const read = await readForPage<ReleasedTemplate>(
    `/public/templates/${segment(slug)}`,
    GetReleasedTemplateResponse,
  );
  if (!read.ok) return unavailableMetadata();
  return buildDetailMetadata(`/library/${encodeURIComponent(slug)}`, read.data.title, read.data.summary);
}

/** Reuses the request-cached resource detail read instead of scanning /public/discovery. */
export async function resourcePageMetadata(slug: string): Promise<Metadata> {
  const read = await readForPage<ReleasedResource>(
    `/public/resources/${segment(slug)}`,
    GetReleasedResourceResponse,
  );
  if (!read.ok) return unavailableMetadata();
  return buildDetailMetadata(`/resources/${encodeURIComponent(slug)}`, read.data.title, read.data.summary);
}

/** Reuses the request-cached public coverage read instead of scanning /public/discovery. */
export async function industryPageMetadata(slug: string): Promise<Metadata> {
  const coverage = await readForPage<PublicCoverage>("/public/coverage", GetPublicCoverageResponse);
  const industry = coverage.ok ? coverage.data.industries.find((item) => item.slug === slug) : undefined;
  if (!industry) return unavailableMetadata();
  return buildDetailMetadata(
    `/industries/${encodeURIComponent(slug)}`,
    industry.title,
    INDUSTRY_DIRECTORY_DESCRIPTION,
  );
}

/** The metadata of a released item's page: its title and description as the API's discovery list
 * gives them, the same list the sitemap uses, or the unavailable title when the API does not list
 * the item. */
export async function detailPageMetadata(path: string): Promise<Metadata> {
  const detail = (await publicDiscovery()).find((item) => item.path === path);
  if (!detail) return unavailableMetadata();
  return buildDetailMetadata(path, detail.title, detail.description);
}
