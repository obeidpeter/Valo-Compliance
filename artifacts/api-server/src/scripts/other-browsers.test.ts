import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { expect, type Page } from "@playwright/test";
import { paginateReleasedItems } from "../modules/catalogue/valo-catalogue";
import { overflowing, ready } from "../test-support/app-in-browser";
import { industry, items, resources, serverAnswer } from "../test-support/public-answers";
import { HYDRATION, startWebServer, type Engine } from "../test-support/web-server";

/**
 * NFR-007: "Latest and preceding major Chrome, Edge, Firefox and Safari at release; Android Chrome/iOS
 * Safari; no horizontal page overflow at 360px", verified by "Document supported-version matrix,
 * real-device checks and touch interaction tests".
 *
 * The other browser tests run in Chromium, the engine of Chrome and Edge. These run the public pages
 * the compiled web server renders (decision 0011) in the two other engines Playwright ships: Firefox,
 * and WebKit, the engine of Safari. Each is Playwright's own build of the engine on Linux, not the
 * browser a visitor installs, and each phone is emulated: WebKit with an iPhone's Safari settings,
 * Firefox as a window as narrow as a phone with a touch screen, since it has no phone mode. No real
 * device is used. docs/valo/supported-browsers.md lists what is supported, what these checks cover,
 * and what is checked by hand on real devices before a release. The API is answered by synthetic data
 * the contract's schemas accept.
 */
const ENGINES: { engine: Engine; name: string }[] = [
  { engine: "firefox", name: "Firefox" },
  { engine: "webkit", name: "WebKit" },
];

// The web app's list of the pages it server-renders, read from its source at run time, since this
// package's build cannot import another package's source.
const { SERVER_PAGES } = (await import(
  pathToFileURL(resolve(import.meta.dirname, "../../../valo/src/lib/server-pages.ts")).href
)) as { SERVER_PAGES: readonly string[] };
/** Every page the server renders, and one released item's page of each kind. */
const PAGES = [
  ...SERVER_PAGES,
  items[0]!.href,
  `/resources/${resources[0]!.slug}`,
  `/industries/${industry.slug}`,
];

/** The library's cards, one for each item it lists. */
const CARDS = 'li[data-testid^="card-item-"]';

/** The synthetic answers, with the catalogue filtered, sorted and paged as the API's own code does,
 * so that a search finds what it asks for. */
function answerFor(method: string, url: URL) {
  if (url.pathname === "/api/public/catalogue")
    return {
      status: 200,
      body: paginateReleasedItems(items, {
        ...Object.fromEntries(url.searchParams),
        page: Number(url.searchParams.get("page") ?? 1),
      }),
    };
  return serverAnswer(method, url);
}

let web: Awaited<ReturnType<typeof startWebServer>>;
before(async () => {
  web = await startWebServer(answerFor);
});
after(() => web.close());

/** The title the web server gives the page in its HTML, before any script runs. */
async function servedTitle(path: string) {
  const html = await (await fetch(web.origin + path)).text();
  return (/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? "")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

/** Whether the page scrolls sideways on its screen. A window with a scroll bar leaves the page less
 * than the screen's width, and a phone widens its layout to fit a page that is too wide, so the page
 * must fit both the screen and the width the browser lays it out in. */
async function sideways(page: Page, where: string) {
  const screen = page.viewportSize()!.width;
  const [scroll, client] = await page.evaluate<[number, number]>(
    "[document.documentElement.scrollWidth, document.documentElement.clientWidth]",
  );
  return scroll > Math.min(screen, client)
    ? [`${where}: ${scroll} pixels wide on a ${screen}-pixel screen (${await overflowing(page)})`]
    : [];
}

test("the supported-browser list names the browser builds these checks run, as the locked Playwright pins them", async () => {
  const playwright = dirname(createRequire(import.meta.url).resolve("playwright/package.json"));
  const core = dirname(
    createRequire(resolve(playwright, "package.json")).resolve("playwright-core/package.json"),
  );
  const { browsers } = JSON.parse(await readFile(resolve(core, "browsers.json"), "utf8")) as {
    browsers: { name: string; browserVersion?: string }[];
  };
  const { version } = JSON.parse(await readFile(resolve(playwright, "package.json"), "utf8")) as {
    version: string;
  };
  const list = await readFile(
    resolve(import.meta.dirname, "../../../../docs/valo/supported-browsers.md"),
    "utf8",
  );
  assert.ok(list.includes(`Playwright ${version}`), `the list names Playwright ${version}`);
  for (const [name, label] of [
    ["chromium", "Chromium"],
    ["firefox", "Firefox"],
    ["webkit", "WebKit"],
  ] as const) {
    const build = browsers.find((browser) => browser.name === name)?.browserVersion;
    assert.ok(build, `Playwright pins a ${label} build`);
    assert.ok(list.includes(`${label} ${build}`), `the list names ${label} ${build}`);
  }
});

// Each engine's checks are tests of their own, so a run shows which engine a failure is in.
for (const { engine, name } of ENGINES) {
  test(`in ${name}, on a phone 360 pixels wide with touch, each server-rendered public page shows its heading, opens and closes its menu at a tap and then still has the server's title, with no page error or hydration mismatch, and scrolls sideways neither at 360 nor at 320 pixels wide`, async () => {
    const problems: string[] = [];
    for (const path of PAGES) {
      const where = `${name} ${path}`;
      const served = await servedTitle(path);
      assert.match(served, /\bValo\b/, `${path} has a title in the server's HTML`);
      const { page, unknown, errors, messages, close } = await web.phone(path, engine);
      try {
        // The page is in the engine named, on a screen 360 pixels wide. Its touch screen is the taps'
        // to show: Firefox takes them, though it tells the page of no touch points.
        assert.equal(page.context().browser()?.browserType().name(), engine);
        assert.equal(page.viewportSize()?.width, 360, `${where}: the screen is 360 pixels wide`);
        await ready(page);
        if (!(await page.locator("main h1").first().textContent())?.trim())
          problems.push(`${where}: the heading is empty`);
        // The menu opens only once the page's scripts have run, and React runs the effects of the
        // page's first render before it renders a tap's change. So the title read once the menu has
        // opened and closed is the page's title after its scripts and its menu have run, and a
        // hydration mismatch has been reported by then.
        const menu = page.getByRole("navigation", { name: "Mobile" });
        await page.getByRole("button", { name: "Open menu" }).tap();
        await expect(menu, `${where}: a tap opens the menu`).toBeVisible();
        await page.getByRole("button", { name: "Close menu" }).tap();
        await expect(menu, `${where}: a tap closes the menu`).toBeHidden();
        const title = await page.title();
        if (title !== served) problems.push(`${where}: titled "${title}", not "${served}"`);
        problems.push(...(await sideways(page, `${where} at 360 pixels`)));
        await page.setViewportSize({ width: 320, height: 640 });
        await delay(300);
        problems.push(...(await sideways(page, `${where} at 320 pixels`)));
        problems.push(
          ...[...errors, ...messages].filter((m) => HYDRATION.test(m)).map((m) => `${where}: ${m}`),
        );
        problems.push(...errors.map((error) => `${where}: page error ${error}`));
        problems.push(...unknown.map((call) => `${where}: no test answer for ${call}`));
      } finally {
        await close();
      }
    }
    assert.deepEqual(problems, []);
  });

  test(`in ${name}, on a phone with touch, a tap opens the menu and another closes it, and a tap on one of its links opens that page, whose menu opens and leads on in turn`, async () => {
    const { page, errors, close } = await web.phone("/", engine);
    try {
      await ready(page);
      const menu = page.getByRole("navigation", { name: "Mobile" });
      await page.getByRole("button", { name: "Open menu" }).tap();
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("link")).toHaveText([
        "Templates",
        "Check requirements",
        "Guides & industries",
        "Pricing",
        "Help",
      ]);
      await page.getByRole("button", { name: "Close menu" }).tap();
      await expect(menu).toBeHidden();

      await page.getByRole("button", { name: "Open menu" }).tap();
      await menu.getByRole("link", { name: "Templates" }).tap();
      await expect(page).toHaveURL(web.origin + "/library?type=template");
      await expect(page).toHaveTitle("Document templates — Valo");
      await ready(page);
      await expect(menu, "the next page opens with its menu closed").toBeHidden();
      await page.getByRole("button", { name: "Open menu" }).tap();
      await menu.getByRole("link", { name: "Help" }).tap();
      await expect(page).toHaveURL(web.origin + "/help");
      await expect(page).toHaveTitle("Help — Valo");
      const home = page.locator("header").getByRole("link", { name: /^valo$/i });
      await expect(home.locator("svg use")).toBeVisible();
      await home.tap();
      await expect(page).toHaveURL(web.origin + "/");
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  });

  test(`in ${name}, on a phone with touch, one tap on either of the home page's hero links opens its journey`, async () => {
    const { page, errors, close } = await web.phone("/", engine);
    try {
      await ready(page);
      await page.getByTestId("link-hero-documents").tap();
      await expect(page).toHaveURL(web.origin + "/library?type=template");
      await expect(page).toHaveTitle("Document templates — Valo");
      await page.goBack();
      await ready(page);
      await page.getByTestId("link-hero-create").tap();
      await expect(page).toHaveURL(web.origin + "/sign-up?start=document");
      await expect(page).toHaveTitle("Create account — Valo");
      await page.goBack();
      await ready(page);
      await page.getByTestId("link-hero-compliance").tap();
      await expect(page).toHaveURL(web.origin + "/checker");
      await expect(page).toHaveTitle("Check your requirements — Valo");
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  });

  test(`in ${name}, on a phone with touch, the library's search lists only what the words typed into it find, and a tap on that card opens its page`, async () => {
    // The one released template whose own page the synthetic API answers; no other has its number.
    const wanted = items[0]!;
    const { page, unknown, errors, close } = await web.phone("/library", engine);
    try {
      await ready(page);
      await expect(page.locator(CARDS)).toHaveCount(items.length);
      // The box puts what is typed in the page's address a moment after typing stops.
      await page.getByTestId("input-search").fill(wanted.title);
      await page.waitForURL((url) => url.searchParams.get("q") === wanted.title);
      await expect(page.locator(CARDS)).toHaveCount(1);
      await page.getByTestId(`link-item-${wanted.slug}`).tap();
      await expect(page).toHaveURL(web.origin + wanted.href);
      await ready(page);
      await expect(page.locator("main h1").first()).toHaveText(wanted.title);
      assert.deepEqual(unknown, [], "every API call the page made has a test answer");
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  });

  test(`in ${name}, at desktop width, each server-rendered page shows the header's five links in place of the menu button and does not scroll sideways`, async () => {
    const problems: string[] = [];
    for (const path of PAGES) {
      const where = `${name} ${path}`;
      const { page, errors, close } = await web.desktop(path, engine);
      try {
        assert.equal(page.context().browser()?.browserType().name(), engine);
        await ready(page);
        const links = page.getByRole("navigation", { name: "Primary" }).getByRole("link");
        await expect(links, where).toHaveText([
          "Templates",
          "Check requirements",
          "Guides & industries",
          "Pricing",
          "Help",
        ]);
        for (const link of await links.all())
          if (!(await link.isVisible())) problems.push(`${where}: ${await link.textContent()} is hidden`);
        if (await page.getByRole("button", { name: "Open menu" }).isVisible())
          problems.push(`${where}: the menu button shows beside the header's links`);
        problems.push(...(await sideways(page, where)));
        problems.push(...errors.map((error) => `${where}: page error ${error}`));
      } finally {
        await close();
      }
    }
    assert.deepEqual(problems, []);
  });
}
