import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { LAUNCH_APPROVAL } from "@workspace/valo-core/launch-approval";
import {
  indexablePath,
  LAUNCHED_CRAWLER_ASSET_PATHS,
  launchedSite,
  NOINDEX,
  robotsText,
  siteDescription,
  siteRobots,
} from "./launch";
import { publicPages } from "./public-pages";

/** An approval as the owner's would read, for the tests of what the launch opens; the code's own is null. */
const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
const origin = "https://valo.example.invalid";

test("only a production build that names no other profile is the launched site, and only with the owner's approval", () => {
  for (const [build, launched] of [
    [{ nodeEnv: "production", profile: "" }, true],
    [{ nodeEnv: "production", profile: undefined }, true],
    [{ nodeEnv: "production", profile: "production" }, true],
    [{ nodeEnv: "production", profile: "development" }, false],
    [{ nodeEnv: "production", profile: "unrecognised" }, false],
    [{ nodeEnv: "production", profile: "staging" }, false],
    [{ nodeEnv: "development", profile: "" }, false],
    [{ nodeEnv: "test", profile: "" }, false],
    [{ nodeEnv: undefined, profile: undefined }, false],
  ] as const) {
    assert.equal(launchedSite(build, approval), launched, JSON.stringify(build));
    assert.equal(launchedSite(build, null), false, JSON.stringify(build));
    // The site reads the approval in the code, which is null until the owner approves the launch.
    assert.equal(launchedSite(build), launchedSite(build, LAUNCH_APPROVAL), JSON.stringify(build));
  }
  assert.equal(LAUNCH_APPROVAL, null);
  assert.equal(launchedSite(), false);
});

test("a launched site lets search engines index the public pages and the released items' pages, and nothing else", () => {
  for (const path of Object.keys(publicPages)) assert.equal(indexablePath(path), true, path);
  for (const path of [
    "/library/synthetic-invoice",
    "/industries/retail-shops",
    "/resources/synthetic-guide-2",
  ])
    assert.equal(indexablePath(path), true, path);
  for (const path of [
    "/workspace",
    "/workspace/drafts",
    "/staff/users",
    "/account",
    "/sign-in",
    "/sign-up",
    "/development",
    "/unsubscribe",
    "/api/healthz",
    "/library/",
    "/library/a/b",
    "/library/Synthetic",
    "/robots.txt",
  ])
    assert.equal(indexablePath(path), false, path);
});

test("robots.txt keeps every page out until the launch, and then lets in the public pages and names the sitemap", () => {
  assert.deepEqual(siteRobots(false, origin), { rules: { userAgent: "*", disallow: "/" } });
  assert.deepEqual(siteRobots(false, undefined), { rules: { userAgent: "*", disallow: "/" } });
  const launched = siteRobots(true, origin);
  assert.deepEqual(launched, {
    rules: {
      userAgent: "*",
      allow: [
        ...Object.keys(publicPages).map((path) => (path === "/" ? "/$" : path)),
        ...LAUNCHED_CRAWLER_ASSET_PATHS,
      ],
      disallow: "/",
    },
    sitemap: `${origin}/sitemap.xml`,
  });
  assert.ok(
    launched.rules.allow.includes("/$") &&
      launched.rules.allow.includes("/library") &&
      launched.rules.allow.includes("/_next/static/") &&
      launched.rules.allow.includes("/og-image.png") &&
      launched.rules.allow.includes("/sitemap.xml"),
  );
  assert.equal("sitemap" in siteRobots(true, undefined), false);
  // Its text, one field a line, as search engines read it.
  assert.equal(robotsText(siteRobots(false, origin)), "User-Agent: *\nDisallow: /\n");
  assert.equal(
    robotsText(launched),
    [
      "User-Agent: *",
      ...launched.rules.allow.map((path) => `Allow: ${path}`),
      "Disallow: /",
      "",
      `Sitemap: ${origin}/sitemap.xml`,
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(robotsText(siteRobots(true, undefined)), /Sitemap/);
  // The robots file is the route's, not a static file that would say the same whatever the launch.
  const site = fileURLToPath(new URL("../..", import.meta.url));
  assert.deepEqual(
    readdirSync(join(site, "public")).filter((name) => name === "robots.txt"),
    [],
  );
});

test("until the launch every page stays out of search engines, and the pages ask for made-up details", async () => {
  const { middleware } = await import("../../middleware");
  for (const path of ["/", "/library", "/library/synthetic-invoice", "/workspace", "/staff/users"])
    assert.equal(
      middleware(new NextRequest(`https://valo.example.invalid${path}`)).headers.get("x-robots-tag"),
      NOINDEX,
      path,
    );
  const { GET: robots } = await import("../../app/robots.txt/route");
  const sent = robots();
  assert.equal(sent.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(await sent.text(), "User-Agent: *\nDisallow: /\n");
  const { default: Help } = await import("../../app/(public)/help/page");
  const { default: About } = await import("../../app/(public)/about/page");
  const { default: Privacy } = await import("../../app/(public)/privacy/page");
  assert.match(renderToStaticMarkup(<Help />), /Should I enter real business information\?/);
  assert.match(renderToStaticMarkup(<About />), /Still being built/);
  assert.match(renderToStaticMarkup(<Privacy />), /Use made-up details only/);
  const { Home } = await import("../public-screens/home");
  const home = renderToStaticMarkup(
    <Home
      rules={[]}
      templates={undefined}
      livePayments={false}
      sections={{ industries: null, checker: null, featured: null, topics: null, pricing: null }}
    />,
  );
  assert.match(home, /Use made-up business details on this preview/);
});

test("the paths the middleware does not see stay out of search engines, and the pages' header is the middleware's", () => {
  // A process of its own reads the build's configuration as the build does.
  const config = new URL("../../next.config.mjs", import.meta.url).href;
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { default: c } = await import(${JSON.stringify(config)}); console.log(JSON.stringify(await c.headers()));`,
    ],
    { env: { NODE_ENV: "production", PATH: process.env.PATH ?? "" }, encoding: "utf8", timeout: 10000 },
  );
  assert.equal(child.status, 0, child.stderr);
  const rules = JSON.parse(child.stdout) as { source: string; headers: { key: string; value: string }[] }[];
  const robots = (source: string) =>
    rules
      .filter((rule) => rule.source === source)
      .flatMap((rule) => rule.headers)
      .filter((header) => header.key === "X-Robots-Tag")
      .map((header) => header.value);
  for (const source of [
    "/api/:path*",
    "/_next/:path*",
    "/favicon.ico",
    "/favicon.svg",
    "/logo.svg",
    "/og-image.png",
    "/apple-touch-icon.png",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-512-maskable.png",
    "/manifest.webmanifest",
  ])
    assert.deepEqual(robots(source), [NOINDEX], source);
  assert.deepEqual(robots("/:path*"), []);
  // The root layout describes the site as this build is.
  assert.match(
    readFileSync(fileURLToPath(new URL("../../app/layout.tsx", import.meta.url)), "utf8"),
    /description: siteDescription\(launchedSite\(\)\),/,
  );
});

test("the site describes itself as not launched until it is", () => {
  assert.equal(
    siteDescription(false),
    "Business documents and source-backed guidance for Nigerian small businesses. In development; not launched.",
  );
  assert.equal(
    siteDescription(true),
    "Business documents and source-backed guidance for Nigerian small businesses.",
  );
});

test("every development notice in the web app's own words is kept from the launched site", () => {
  const site = fileURLToPath(new URL("../..", import.meta.url));
  const files: string[] = [];
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) files.push(path);
    }
  };
  walk(join(site, "src"));
  walk(join(site, "app"));
  // A notice that asks for made-up details, or says the site is not launched or is still being built, is
  // in a file that asks whether this is the launched site. The examples' own labels, which say their
  // details are made up, stay on the launched site, as does a development-only template's label, which only
  // development's catalogue lists.
  const notice = /made-up details only|use made-up (?:business )?details|not launched|still being built/i;
  const gated: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const path = relative(site, file).split(sep).join("/");
    if (!notice.test(text) || path === "src/lib/launch.ts") continue;
    gated.push(path);
    assert.match(text, /launchedSite\(\)/, path);
  }
  assert.deepEqual(gated.sort(), [
    "app/(public)/about/page.tsx",
    "app/(public)/help/page.tsx",
    "app/(public)/pricing/page.tsx",
    "app/(public)/privacy/page.tsx",
    "src/App.tsx",
    "src/components/site-chrome.tsx",
    "src/public-screens/home.tsx",
    "src/screens/new-document.tsx",
    "src/screens/sales.tsx",
  ]);
});
