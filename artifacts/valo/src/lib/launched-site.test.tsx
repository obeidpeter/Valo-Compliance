import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";

// The launched site, as a production build would be once the owner's approval of the launch is in the code
// (docs/architecture/launch-change.md). The code's own approval is null, so this file gives the modules one in
// its place, in a process of its own, and builds nothing.
const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
mock.module("@workspace/valo-core/launch-approval", { namedExports: { LAUNCH_APPROVAL: approval } });
mock.module("next/headers", { namedExports: { headers: async () => new Headers() } });
Object.assign(process.env, { NODE_ENV: "production", VALO_TRUSTED_ORIGIN: "https://valo.example.invalid" });
delete process.env.NEXT_PUBLIC_VALO_ENVIRONMENT;

let launch: typeof import("./launch");
let chrome: typeof import("../components/site-chrome");
let robots: (typeof import("../../app/robots.txt/route"))["GET"];
let middleware: (typeof import("../../middleware"))["middleware"];
let metadata: typeof import("../server/page-metadata");
let Help: (typeof import("../../app/(public)/help/page"))["default"];
let About: (typeof import("../../app/(public)/about/page"))["default"];
let Privacy: (typeof import("../../app/(public)/privacy/page"))["default"];
let Terms: (typeof import("../../app/(public)/terms/page"))["default"];
let Home: (typeof import("../public-screens/home"))["Home"];
before(async () => {
  launch = await import("./launch");
  chrome = await import("../components/site-chrome");
  ({ GET: robots } = await import("../../app/robots.txt/route"));
  ({ middleware } = await import("../../middleware"));
  metadata = await import("../server/page-metadata");
  ({ default: Help } = await import("../../app/(public)/help/page"));
  ({ default: About } = await import("../../app/(public)/about/page"));
  ({ default: Privacy } = await import("../../app/(public)/privacy/page"));
  ({ default: Terms } = await import("../../app/(public)/terms/page"));
  ({ Home } = await import("../public-screens/home"));
});

test("with the owner's approval in the code, a production build that names no other profile is the launched site", () => {
  assert.equal(launch.launchedSite(), true);
  // Staging's build, or development's, is not, whatever the approval.
  assert.equal(launch.launchedSite({ nodeEnv: "production", profile: "staging" }), false);
  assert.equal(launch.launchedSite({ nodeEnv: "development", profile: "" }), false);
});

test("the launched site lets search engines index its public pages and keeps the rest out", async () => {
  const robotsTag = (path: string) =>
    middleware(new NextRequest(`https://valo.example.invalid${path}`)).headers.get("x-robots-tag");
  for (const path of [
    "/",
    "/library",
    "/pricing",
    "/library/synthetic-invoice",
    "/resources/synthetic-guide",
  ])
    assert.equal(robotsTag(path), null, path);
  for (const path of [
    "/workspace",
    "/workspace/drafts",
    "/staff/users",
    "/account",
    "/sign-in",
    "/development",
  ])
    assert.equal(robotsTag(path), launch.NOINDEX, path);
  // Its other headers are as before.
  assert.match(
    middleware(new NextRequest("https://valo.example.invalid/")).headers.get("content-security-policy") ?? "",
    /default-src 'self'/,
  );
  const sent = robots();
  assert.equal(sent.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.match(
    await sent.text(),
    /^User-Agent: \*\nAllow: \/\$\n(?:Allow: \/[a-z-]+\n)+Allow: \/_next\/static\/\nAllow: \/og-image\.png\nAllow: \/favicon\.ico\nAllow: \/favicon\.svg\nAllow: \/logo\.svg\nAllow: \/apple-touch-icon\.png\nAllow: \/icon-192\.png\nAllow: \/icon-512\.png\nAllow: \/icon-512-maskable\.png\nAllow: \/sitemap\.xml\nDisallow: \/\n\nSitemap: https:\/\/valo\.example\.invalid\/sitemap\.xml\n$/,
  );
  // A public page's own metadata lets it be indexed; an unavailable one stays out.
  assert.equal(metadata.fixedPageMetadata("/library").robots, undefined);
  assert.deepEqual(metadata.fixedPageMetadata("/workspace").robots, { index: false, follow: false });
});

test("the launched site shows no development banner and asks no one for made-up details", () => {
  assert.equal(renderToStaticMarkup(<chrome.DevBanner />), "");
  assert.equal(renderToStaticMarkup(<chrome.DevBanner profile="development" />), "");
  const help = renderToStaticMarkup(<Help />);
  assert.doesNotMatch(help, /Should I enter real business information\?/);
  assert.match(help, /How do I get a copy of my data/);
  assert.doesNotMatch(renderToStaticMarkup(<About />), /Still being built|made-up details/);
  assert.doesNotMatch(renderToStaticMarkup(<Privacy />), /Use made-up details only/);
  const terms = renderToStaticMarkup(<Terms />);
  assert.doesNotMatch(terms, /Development notice|not yet approved|during development/i);
  assert.match(terms, /Terms of use/);
  for (const [livePayments, message] of [
    [false, "Online checkout is currently paused."],
    [true, "One-time NGN checkout via Paystack is available."],
    [null, "Check payment availability"],
  ] as const) {
    const home = renderToStaticMarkup(
      <Home
        rules={["Synthetic rule"]}
        templates={undefined}
        livePayments={livePayments}
        sections={{ industries: null, checker: null, featured: null, topics: null, pricing: null }}
      />,
    );
    assert.doesNotMatch(home, /Use made-up business details on this preview/);
    assert.match(home, /Examples with made-up details/);
    assert.ok(home.includes(message));
  }
  assert.equal(
    launch.siteDescription(launch.launchedSite()),
    "Business documents and source-backed guidance for Nigerian small businesses.",
  );
});
