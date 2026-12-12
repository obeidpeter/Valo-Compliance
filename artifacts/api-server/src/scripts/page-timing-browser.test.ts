import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { expect, type Page } from "@playwright/test";
import { ready } from "../test-support/app-in-browser";
import { items, serverAnswer } from "../test-support/public-answers";
import { startWebServer, type Engine } from "../test-support/web-server";

/**
 * NFR-002, "real-user measurements when a sufficient sample exists" (docs/architecture/page-timing.md):
 * with page timing on, a page the compiled web server renders sends one report of the visit that opened
 * it, when the visitor moves to another page in the site or the page is hidden; with it off, no page
 * sends one. The report goes to a stand-in for the API here; the API's own counting is tested apart
 * (modules/operations/page-timings.integration.test.ts). Each engine is Playwright's build on Linux, and
 * each phone is emulated; no real device or real visit is measured.
 */
type Report = Record<string, unknown>;
const reports: Report[] = [];
function answerFor(method: string, url: URL, from: "server" | "browser", body?: string | null) {
  if (from === "browser" && method === "POST" && url.pathname === "/api/public/page-timing") {
    reports.push(JSON.parse(body ?? "null") as Report);
    return { status: 204, body: null };
  }
  return serverAnswer(method, url);
}

let on: Awaited<ReturnType<typeof startWebServer>>, off: Awaited<ReturnType<typeof startWebServer>>;
before(async () => {
  [on, off] = await Promise.all([startWebServer(answerFor, { pageTiming: true }), startWebServer(answerFor)]);
});
after(() => Promise.all([on.close(), off.close()]));

/** The reports sent, once they number `count`, and after a moment more for any that should not come. */
async function sent(count: number) {
  await expect.poll(() => reports.length, { timeout: 10_000 }).toBe(count);
  await delay(750);
  return reports.splice(0);
}

/** Tells the page it is hidden, as a visitor switching away tells it: a browser here is never hidden. */
const hide = (page: Page) =>
  page.evaluate(
    `Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
     document.dispatchEvent(new Event("visibilitychange"));`,
  );

/** Opens the phone's menu with a tap and taps its link to another page. */
async function moveOn(page: Page, link: string) {
  await page.getByRole("button", { name: "Open menu" }).tap();
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: link }).tap();
}

const ENGINES: { engine: Engine; name: string; shifts: boolean }[] = [
  { engine: "chromium", name: "Chromium", shifts: true },
  { engine: "firefox", name: "Firefox", shifts: false },
  { engine: "webkit", name: "WebKit", shifts: false },
];

for (const { engine, name, shifts } of ENGINES)
  test(`with page timing on, in ${name} on a phone, a public page sends one report of its own load when the visitor moves to another page: its place in the site, a phone, and the measures ${name} reports, ${shifts ? "layout shifts among them" : "which hold no layout shift"}`, async () => {
    reports.length = 0;
    const { page, unknown, errors, close } = await on.phone("/pricing", engine);
    try {
      await ready(page);
      // A tap that opens and closes the menu: the report's slowest response.
      await page.getByRole("button", { name: "Open menu" }).tap();
      await expect(page.getByRole("navigation", { name: "Mobile" })).toBeVisible();
      await page.getByRole("button", { name: "Close menu" }).tap();
      await delay(500);
      assert.deepEqual(reports, [], "nothing is sent while the visitor stays on the page");

      await moveOn(page, "Help");
      await expect(page).toHaveURL(on.origin + "/help");
      const [report] = await sent(1);
      assert.deepEqual(
        Object.keys(report!).sort(),
        shifts ? ["cls", "device", "inp", "lcp", "page"] : ["device", "inp", "lcp", "page"],
      );
      assert.equal(report!.page, "/pricing", "the page the visit opened on");
      assert.equal(report!.device, "phone");
      assert.ok(Number.isInteger(report!.lcp) && (report!.lcp as number) > 0, `LCP ${String(report!.lcp)}`);
      assert.ok(Number.isInteger(report!.inp) && (report!.inp as number) >= 0, `INP ${String(report!.inp)}`);
      if (shifts) assert.ok((report!.cls as number) >= 0, `CLS ${String(report!.cls)}`);

      // The page moved to is not timed, and the visit's report goes once: a move to a third page sends
      // nothing more.
      await moveOn(page, "Guides & industries");
      await expect(page).toHaveURL(on.origin + "/compliance");
      assert.deepEqual(await sent(0), []);
      assert.deepEqual(unknown, []);
      assert.deepEqual(errors, []);
    } finally {
      await close();
    }
  });

test("with page timing on, a released item's page is named by its section and never by the item, a computer's window says so, and hiding the page sends its report as moving on does", async () => {
  reports.length = 0;
  const { page, errors, close } = await on.desktop(items[0]!.href);
  try {
    await ready(page);
    await hide(page);
    const [report] = await sent(1);
    assert.equal(report!.page, "/library/*");
    assert.equal(report!.device, "computer");
    assert.ok(!JSON.stringify(report).includes(items[0]!.slug), "the item is not named");
    // No tap, so no response to time.
    assert.deepEqual(Object.keys(report!).sort(), ["cls", "device", "lcp", "page"]);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});

test("with page timing off, a public page sends no report, whether the visitor moves on or the page is hidden", async () => {
  reports.length = 0;
  const { page, unknown, errors, close } = await off.phone("/pricing");
  try {
    await ready(page);
    await moveOn(page, "Help");
    await expect(page).toHaveURL(off.origin + "/help");
    await hide(page);
    assert.deepEqual(await sent(0), []);
    assert.deepEqual(unknown, []);
    assert.deepEqual(errors, []);
  } finally {
    await close();
  }
});
