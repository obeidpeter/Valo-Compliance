import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { publicPages } from "./public-pages";

/** The build a page is part of: its NODE_ENV and the profile next.config.mjs carries to its pages. */
export type SiteBuild = { readonly nodeEnv: string | undefined; readonly profile: string | undefined };
const THIS_BUILD: SiteBuild = {
  nodeEnv: process.env.NODE_ENV,
  profile: process.env.NEXT_PUBLIC_VALO_ENVIRONMENT,
};

/**
 * Whether this is the launched production site (docs/architecture/launch-change.md, slice 3): a production
 * build that names no other profile, once the owner's approval of the launch is in the code. Development,
 * staging and an unlaunched production keep every search-engine block and every development notice. Only a
 * test passes a build or an approval; the site reads its own and the one in the code.
 */
export function launchedSite(
  build: SiteBuild = THIS_BUILD,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
): boolean {
  return (
    approval !== null && build.nodeEnv === "production" && (!build.profile || build.profile === "production")
  );
}

/** The site's own description, which says it is not launched until it is. */
export const siteDescription = (launched: boolean) =>
  "Business documents and source-backed guidance for Nigerian small businesses." +
  (launched ? "" : " In development; not launched.");

/** What tells search engines to leave a page out, on every page until the launch. */
export const NOINDEX = "noindex, nofollow, noarchive";

/** A released item's page, which the web server renders from the API's reads for that item. */
const ITEM_PAGE = /^\/(library|industries|resources)\/[a-z0-9][a-z0-9-]*$/;

/** Whether a path is one of the public pages a launched site lets search engines index: a fixed public page
 * or a released item's. The browser app's own pages, the API and everything else stay out. */
export function indexablePath(path: string): boolean {
  return Object.hasOwn(publicPages, path) || ITEM_PAGE.test(path);
}

/** Static rendering, social preview, icon and sitemap paths crawlers need once the site launches. */
export const LAUNCHED_CRAWLER_ASSET_PATHS = [
  "/_next/static/",
  "/og-image.png",
  "/favicon.ico",
  "/favicon.svg",
  "/logo.svg",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-512-maskable.png",
  "/sitemap.xml",
] as const;

/** The site's robots.txt: every page kept out until the launch; then the public pages, which the sitemap
 * lists, each with the released items' pages under it, plus the static rendering/social assets crawlers
 * need, and nothing else. The home page is allowed alone. */
export function siteRobots(launched: boolean, origin: string | null | undefined) {
  if (!launched) return { rules: { userAgent: "*", disallow: "/" } };
  return {
    rules: {
      userAgent: "*",
      allow: [
        ...Object.keys(publicPages).map((path) => (path === "/" ? "/$" : path)),
        ...LAUNCHED_CRAWLER_ASSET_PATHS,
      ],
      disallow: "/",
    },
    ...(origin ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}

/** The robots file's text for these rules, one field a line, as search engines read it: the agent, each path
 * allowed, the one disallowed, and the sitemap after a blank line where there is one. */
export function robotsText(robots: ReturnType<typeof siteRobots>): string {
  const lines = [`User-Agent: ${robots.rules.userAgent}`];
  if ("allow" in robots.rules) for (const path of robots.rules.allow) lines.push(`Allow: ${path}`);
  lines.push(`Disallow: ${robots.rules.disallow}`);
  if ("sitemap" in robots) lines.push("", `Sitemap: ${robots.sitemap}`);
  return lines.join("\n") + "\n";
}
