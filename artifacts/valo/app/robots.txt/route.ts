import { launchedSite, robotsText, siteRobots } from "@/lib/launch";
import { metadataOrigin } from "@/lib/public-metadata";

/**
 * Every page stays out of search engines until the owner's approval of the launch is in the code
 * (docs/architecture/launch-change.md); then the public pages may be indexed and the sitemap is named. A route of
 * its own rather than Next's robots file, which is sent as `text/plain` with no character set: this one says its
 * character set, as every text file the site sends does (small hardening, part 5). It is made when the site is
 * built, from the build and the approval in the code.
 */
// Evaluate per request so runtime public-origin configuration is always reflected in Sitemap lines.
export const dynamic = "force-dynamic";

export function GET(): Response {
  return new Response(robotsText(siteRobots(launchedSite(), metadataOrigin())), {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
