import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PremiumTemplateCardAction } from "./premium-template-card-action";

test("a guest on a paused card can return to the chosen edition after signing in", () => {
  const html = renderToStaticMarkup(
    <PremiumTemplateCardAction
      item={{ id: "1", title: "Example", slug: "manual-example", priceId: "2" }}
      checkout="closed"
      owned={new Set()}
      signedOut
      paused
    />,
  );
  assert.match(html, /Purchases are paused/);
  assert.match(html, /Already own this edition\? Sign in to download/);
  assert.match(html, /sign-in\?start=template-manual-example/);
  assert.doesNotMatch(html, /card-checkout|card-download/);
});

test("a premium card uses exact edition ownership independently of its current checkout offer", () => {
  const edition = "00000000-0000-4000-8000-000000000001";
  const otherEdition = "00000000-0000-4000-8000-000000000002";
  const priceId = "00000000-0000-4000-8000-000000000003";
  const file = "/api/workspace/manual-premium-templates/" + edition + "/download";
  const card = {
    id: edition,
    slug: "synthetic-agreement",
    title: "Synthetic agreement",
    premiumDownloadPath: file,
  };
  const action = (editions: string[], forSale: boolean) =>
    renderToStaticMarkup(
      <PremiumTemplateCardAction
        item={forSale ? { ...card, priceId } : card}
        checkout="live"
        owned={new Set(editions)}
      />,
    );
  for (const forSale of [true, false]) {
    const owned = action([edition], forSale);
    assert.ok(owned.includes('href="' + file + '"'));
    assert.ok(!owned.includes("card-checkout"));
  }
  for (const editions of [[], [otherEdition], [priceId]]) {
    const unowned = action(editions, true);
    assert.ok(unowned.includes('href="/workspace/purchases?offer=' + priceId + '"'));
    assert.ok(!unowned.includes("card-download"));
    assert.equal(action(editions, false), "");
  }
  const unavailable = renderToStaticMarkup(
    <PremiumTemplateCardAction item={{ ...card, priceId }} owned={new Set()} checkout="closed" />,
  );
  assert.match(unavailable, /href="\/library\/synthetic-agreement#licence-heading"/);
  assert.doesNotMatch(unavailable, /workspace\/purchases/);
  const testing = renderToStaticMarkup(
    <PremiumTemplateCardAction item={{ ...card, priceId }} owned={new Set()} checkout="test" />,
  );
  assert.match(testing, /Open test checkout/);
  assert.ok(testing.includes('href="/workspace/purchases?offer=' + priceId + '"'));
  const downloaded = renderToStaticMarkup(
    <PremiumTemplateCardAction item={{ ...card, priceId }} owned={new Set([edition])} checkout="closed" />,
  );
  assert.ok(downloaded.includes('href="' + file + '"'));
  assert.doesNotMatch(downloaded, /card-licence|card-checkout/);
});
