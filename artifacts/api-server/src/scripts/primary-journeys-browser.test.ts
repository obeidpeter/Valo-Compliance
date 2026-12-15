import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { expect, type Locator, type Page } from "@playwright/test";
import { serverAnswer, industries, resources } from "../test-support/public-answers";
import { startWebServer } from "../test-support/web-server";

/**
 * WEB-001: "The homepage and primary navigation must give documents and compliance guidance
 * comparable visibility", accepted with "both journeys are reachable within one deliberate action
 * from the hero and mobile menu."
 *
 * The home page as the compiled web server renders it (decision 0011), on an emulated phone, for a
 * signed-out visitor, the person the hero is for: the identity provider cannot load in a test, so
 * the page keeps the signed-out links it was rendered with. The API is answered by synthetic data
 * the contract's schema accepts.
 */
let web: Awaited<ReturnType<typeof startWebServer>>;
let coverage: "active" | "empty" | "failed" = "active";
before(async () => {
  web = await startWebServer((method, url) => {
    if (url.pathname === "/api/checker/questions" && coverage !== "active")
      return coverage === "empty"
        ? { status: 200, body: { asOfDate: "2026-11-18", rules: [] } }
        : { status: 503, body: { error: "Synthetic outage." } };
    return serverAnswer(method, url);
  });
});
after(() => web.close());

/** The title of each page a journey opens. */
const TITLES: Record<string, string> = {
  "/sign-up": "Create account — Valo",
  "/checker": "Check your requirements — Valo",
  "/library?type=template": "Document templates — Valo",
};

/** Opens the home page on a fresh emulated phone and runs the checks, then fails on any page error. */
async function onPhoneHome(checks: (page: Page) => Promise<void>) {
  const { page, errors, unknown, close } = await web.phone("/");
  try {
    await expect(page.getByTestId("text-headline")).toBeVisible();
    await checks(page);
  } finally {
    await close();
  }
  assert.deepEqual(errors, [], "the page reported no error");
  assert.deepEqual(unknown, [], "every API call the page made has a test answer");
}

/** One tap on the link opens the page at this address, which is titled for its path. */
async function tapOpens(page: Page, link: Locator, address: string) {
  await link.tap();
  await expect(page).toHaveURL(web.origin + address);
  await expect(page).toHaveTitle((TITLES[address] ?? TITLES[address.split("?")[0]!])!);
}

for (const failures of [1, 2]) {
  test(`a phone opening sign-up recovers from ${failures === 1 ? "one interrupted download" : "two interrupted downloads"} without an unhandled error`, () =>
    onPhoneHome(async (page) => {
      // Interrupt only a dynamically loaded application chunk, never a bootstrap
      // script, API call, browser navigation or identity provider request.
      let interrupted = "";
      let attempts = 0;
      await page.route(/\/_next\/static\/chunks\/\d+\.[a-f0-9]+\.js$/, async (route) => {
        const request = route.request();
        if (
          new URL(request.frame().url()).pathname === "/sign-up" &&
          (!interrupted || request.url() === interrupted)
        ) {
          interrupted = request.url();
          if (++attempts <= failures) return route.abort();
        }
        return route.continue();
      });
      await tapOpens(page, page.getByTestId("link-hero-create"), "/sign-up?start=document");
      if (failures === 2) {
        await expect(page.getByRole("heading", { name: "Valo couldn’t finish loading" })).toBeVisible();
        assert.equal(attempts, 2);
        await page.getByRole("button", { name: "Reload this page" }).tap();
      }
      await expect(page.getByTestId("link-auth-privacy")).toBeVisible();
      await expect(page).toHaveURL(web.origin + "/sign-up?start=document");
      assert.equal(attempts, failures + 1);
    }));
}

test("on a phone, the home page's hero links to both journeys, and one tap on either opens it", () =>
  onPhoneHome(async (page) => {
    const documents = page.getByTestId("link-hero-documents");
    const compliance = page.getByTestId("link-hero-compliance");
    await expect(documents).toHaveText("Browse templates");
    await expect(documents).toHaveAttribute("href", "/library?type=template");
    await expect(compliance).toHaveText("Check my requirements");
    await expect(compliance).toHaveAttribute("href", "/checker");
    // The two buttons are the same size, one under the other with documents first, and nothing but
    // the headline and its opening sentence comes before them.
    const first = await documents.boundingBox(),
      second = await compliance.boundingBox();
    assert.ok(first && second, "both buttons are laid out");
    assert.deepEqual([second.width, second.height, second.x], [first.width, first.height, first.x]);
    assert.ok(first.y < second.y, "documents comes first");
    assert.equal(
      await page.evaluate(
        `[...document.querySelectorAll("main a")].slice(0, 2).map((a) => a.getAttribute("data-testid")).join()`,
      ),
      "link-hero-documents,link-hero-compliance",
      "the hero's two buttons are the page's first links",
    );
    // The page fits a 360-pixel-wide screen without scrolling sideways.
    assert.equal(await page.evaluate("document.documentElement.scrollWidth"), 360);

    await tapOpens(page, documents, "/library?type=template");
    await page.goBack();
    await tapOpens(page, compliance, "/checker");
    await page.goBack();
    await tapOpens(page, page.getByTestId("link-hero-create"), "/sign-up?start=document");
  }));

test("industry and article pages never promise a check when the rule list is empty", async () => {
  try {
    for (const available of [true, false]) {
      coverage = available ? "active" : "empty";
      for (const [path, marker] of [
        ["/industries/" + industries[0]!.slug, "ind-templates"],
        ["/resources/" + resources[0]!.slug, resources[0]!.title],
      ] as const) {
        const { page, close, errors, unknown } = await web.phone(path);
        try {
          const main = page.locator("main");
          if (marker === "ind-templates") await expect(main.locator("#ind-templates")).toBeVisible();
          else await expect(main).toContainText(marker);
          const link = main.locator('a[href^="/checker"]');
          if (available) await expect(link.first()).toBeVisible();
          else {
            await expect(link).toHaveCount(0);
            await expect(main).not.toContainText("Check my requirements");
          }
          assert.deepEqual(errors, []);
          assert.deepEqual(unknown, []);
        } finally {
          await close();
        }
      }
    }
  } finally {
    coverage = "active";
  }
});

test("empty and failed coverage replace the homepage, menu and dock actions without promising an example", async () => {
  try {
    for (const state of ["empty", "failed"] as const) {
      coverage = state;
      await onPhoneHome(async (page) => {
        const fallback = page.getByTestId("link-hero-compliance");
        await expect(fallback).toHaveText("Browse business requirements");
        await expect(fallback).toHaveAttribute("href", "/compliance");
        await expect(page.getByTestId("link-dock-compliance")).toHaveAttribute("href", "/compliance");
        await expect(page.locator('a[href^="/checker"]')).toHaveCount(0);
        await expect(page.getByTestId("figure-examples")).not.toContainText("May apply");
        const note = page.getByTestId("home-check-availability");
        if (state === "empty") await expect(note).toContainText("Personalised checks are being prepared");
        else {
          coverage = "active";
          await note.getByRole("link", { name: "Try again" }).click();
          await expect(fallback).toHaveAttribute("href", "/checker");
          // Wait for the new document's interactive navigation before simulating a tab return.
          await page.getByRole("button", { name: "Open menu" }).tap();
          await expect(page.getByRole("navigation", { name: "Mobile" })).toBeVisible();
          await page.keyboard.press("Escape");
          coverage = "empty";
          await page.evaluate("document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))");
          await expect(fallback).toHaveAttribute("href", "/compliance");
          await expect(page.locator('a[href^="/checker"]')).toHaveCount(0);
        }
      });
    }
  } finally {
    coverage = "active";
  }
});

test("an example quotation, part-payment and receipt stay on the phone without sign-in", () =>
  onPhoneHome(async (page) => {
    const sample = page.getByTestId("figure-examples");
    await sample.getByRole("button", { name: "Quotation", exact: true }).tap();
    await sample.getByRole("button", { name: "Add a carton" }).tap();
    await sample.getByRole("button", { name: "Turn into a sample invoice" }).tap();
    await expect(sample).toContainText("₦108,500.00");
    await sample.getByLabel("Sample payment").selectOption("deposit");
    await expect(sample).toContainText("₦78,500.00");
    await sample.getByRole("button", { name: "Preview sample receipt" }).tap();
    await expect(sample).toContainText("Amount received");
    await expect(sample).toContainText("₦30,000.00");
    await expect(sample).toContainText("₦78,500.00");
    await expect(page).toHaveURL(web.origin + "/");
    await expect(page.getByTestId("link-sales-signin")).toHaveAttribute(
      "href",
      "/sign-in?returnTo=%2Fworkspace%2Fsales",
    );
    await sample.getByTestId("link-hero-sample-preview").tap();
    await expect(page.getByTestId("tab-sample-receipt")).toHaveAttribute("aria-pressed", "true");
    const receipt = page.getByTestId("preview-doc");
    await expect(receipt).toContainText("30,000");
    await expect(receipt).toContainText("Deposit towards invoice");
    await expect(receipt).not.toContainText("Full settlement");
    await page.getByTestId("tab-sample-quotation").tap();
    await expect(receipt).toContainText("108,500");
    await expect(receipt).toContainText("Bright Mart");
    await expect(page.getByTestId("link-start-from-sample")).toHaveAttribute(
      "href",
      "/sign-up?start=quotation",
    );
  }));
test("try an invoice opens the guided example before registration and updates its total", () =>
  onPhoneHome(async (page) => {
    await page.getByRole("link", { name: "Try an invoice" }).tap();
    const slider = page.getByRole("slider", { name: "Try changing the number of cartons" });
    const total = page.getByTestId("sample-total");
    await expect(total).toContainText("₦83,500");
    await slider.press("ArrowRight");
    await expect(total).toContainText("₦108,500");
    await expect(page.getByTestId("preview-doc")).toContainText("108,500");
    await expect(page.getByTestId("link-start-from-sample")).toHaveAttribute(
      "href",
      "/sign-up?start=invoice",
    );
    assert.equal(await page.evaluate("document.documentElement.scrollWidth"), 360);
  }));

test("with scripts off, the home page disclosures and library search work on the narrowest phone", async () => {
  const { page, close } = await web.open("/", {
    javaScriptEnabled: false,
    viewport: { width: 320, height: 640 },
  });
  try {
    const questions = page.getByTestId("list-questions").locator("details");
    await expect(questions).toHaveCount(6);
    for (const row of await questions.all()) {
      const toggle = row.locator("summary");
      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(row.locator("p")).toBeVisible();
      await page.keyboard.press("Enter");
      await expect(row.locator("p")).toBeHidden();
    }
    const search = page.getByRole("search", { name: "Search templates and guidance" });
    await expect(search.getByRole("link")).toHaveCount(6);
    const term = "invoice & receipt";
    await search.getByRole("searchbox").fill(term);
    await search.getByRole("button", { name: "Search", exact: true }).click();
    const result = new URL(page.url());
    assert.equal(result.pathname, "/library");
    assert.equal(result.searchParams.get("q"), term);
    assert.equal(await page.evaluate("document.documentElement.scrollWidth"), 320);
  } finally {
    await close();
  }
});

test("on a phone, the opened mobile menu and the bottom dock each link to both journeys, and one tap on any of them opens it", () =>
  onPhoneHome(async (page) => {
    // At phone width the header's own links are hidden, so the menu carries the navigation.
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();
    const menu = page.getByRole("navigation", { name: "Mobile" });
    const openMenu = async () => {
      await page.getByRole("button", { name: "Open menu" }).tap();
      await expect(menu).toBeVisible();
    };
    await openMenu();
    // The menu's panel: its navigation, then the sign-in and account buttons.
    const panel = menu.locator("..");
    const menuLinks = [
      [panel.getByRole("link", { name: "Templates", exact: true }), "/library?type=template"],
      [panel.getByRole("link", { name: "Check requirements", exact: true }), "/checker"],
      [panel.getByRole("link", { name: "Create account", exact: true }), "/sign-up"],
    ] as const;
    for (const [link, path] of menuLinks) await expect(link).toHaveAttribute("href", path);
    for (const [link, path] of menuLinks) {
      await tapOpens(page, link, path);
      // Opening a page closes the menu, so the next journey starts from a closed menu.
      await expect(menu).toBeHidden();
      await page.goBack();
      await expect(page.getByTestId("text-headline")).toBeVisible();
      await openMenu();
    }

    // Scroll beyond the introductory actions to use the two fixed shortcuts.
    const documents = page.getByTestId("link-dock-documents");
    const compliance = page.getByTestId("link-dock-compliance");
    await expect(documents).toHaveText("Create a document");
    await expect(documents).toHaveAttribute("href", "/sign-up?start=document");
    await expect(compliance).toHaveText("Check requirements");
    await expect(compliance).toHaveAttribute("href", "/checker");
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await expect(documents).toBeInViewport();
    await expect(compliance).toBeInViewport();
    await tapOpens(page, compliance, "/checker");
    await page.goBack();
    await expect(page.getByTestId("text-headline")).toBeVisible();
    await page.getByRole("contentinfo").scrollIntoViewIfNeeded();
    await tapOpens(page, documents, "/sign-up?start=document");
  }));
