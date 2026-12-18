import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBundleProration,
  bundleTerms,
  bundleTermsId,
  enrichPublicBundleOffers,
  proratedBundlePrice,
} from "./bundles";

// ADM-006 (docs/architecture/commercial-settings.md, slice 4b): a bundle's terms are checked before anything is
// read or written, and the checksum the owner confirms is of exactly those terms.
const licence = "Synthetic licence text for one business's own use.";
const first = "00000000-0000-4000-8000-00000000d001",
  second = "00000000-0000-4000-8000-00000000d002",
  third = "00000000-0000-4000-8000-00000000d003";
const base = {
  bundle: "synthetic-starter",
  title: "Synthetic starter bundle",
  items: [second, first] as string[],
  amount: "4000.00",
  licenceVersion: "bundle-1",
  licenceText: licence,
  taxTreatment: "Synthetic tax treatment",
  vat: "0",
  from: "now",
};

test("a bundle's terms are checked before anything is read or written", () => {
  // The templates are kept in one order, whatever order they were chosen in.
  assert.deepEqual(bundleTerms(base), {
    bundle: "synthetic-starter",
    title: "Synthetic starter bundle",
    items: [first, second],
    amountKobo: 400000,
    licenceVersion: "bundle-1",
    licenceText: licence,
    taxTreatment: "Synthetic tax treatment",
    vatBasisPoints: 0,
    from: "now",
  });
  // The VAT the amount includes, as a price's (docs/architecture/live-payments.md, slice 2b).
  assert.equal(bundleTerms({ ...base, vat: "7.50" }).vatBasisPoints, 750);
  assert.equal(bundleTerms({ ...base, from: undefined }).from, "now");
  assert.equal(
    bundleTerms({ ...base, title: "  Synthetic starter bundle " }).title,
    "Synthetic starter bundle",
  );
  assert.equal(bundleTerms({ ...base, licenceText: `\n${licence}\n` }).licenceText, licence);
  assert.equal(bundleTerms({ ...base, from: "2026-12-01T00:00:00+01:00" }).from, "2026-12-01T00:00:00+01:00");
  const ten = Array.from(
    { length: 10 },
    (_, n) => `00000000-0000-4000-8000-0000000${String(n).padStart(5, "0")}`,
  );
  assert.equal(bundleTerms({ ...base, items: ten }).items.length, 10);
  const refused: [Record<string, unknown>, RegExp][] = [
    [{ bundle: "Synthetic Starter" }, /lower-case letters/],
    [{ bundle: "-starter" }, /lower-case letters/],
    [{ bundle: "s" }, /lower-case letters/],
    [{ bundle: undefined }, /lower-case letters/],
    [{ title: "AB" }, /title on one line/],
    [{ title: "Synthetic\nbundle" }, /title on one line/],
    // A bundle holds two to ten templates, each once, each named by its library item.
    [{ items: [first] }, /2 to 10 templates/],
    [{ items: [...ten, third] }, /2 to 10 templates/],
    [{ items: undefined }, /2 to 10 templates/],
    [{ items: [first, first] }, /each template once/],
    [{ items: [first, "TPL-13"] }, /premium templates from the staff library/],
    [{ licenceVersion: "bundle 1" }, /licence version/],
    [{ licenceText: "Too short." }, /licence text/],
    [{ taxTreatment: "VAT\ninclusive" }, /tax treatment/],
    [{ from: "tomorrow" }, /start/],
    // A time without its offset could be read in two ways.
    [{ from: "2026-12-01T00:00:00" }, /start/],
    [{ amount: "4,000" }, /naira/],
    [{ amount: "0" }, /₦0/],
    [{ vat: undefined }, /VAT/],
    [{ vat: "7.5%" }, /VAT/],
    [{ vat: "100.01" }, /VAT/],
  ];
  for (const [change, message] of refused)
    assert.throws(
      () => bundleTerms({ ...base, ...change } as Parameters<typeof bundleTerms>[0]),
      message,
      JSON.stringify(change),
    );
});

test("the checksum the owner confirms changes with every figure, word and template of a bundle's terms", () => {
  const id = bundleTermsId(bundleTerms(base));
  assert.match(id, /^[0-9a-f]{64}$/);
  // The same templates chosen in another order are the same terms.
  assert.equal(bundleTermsId(bundleTerms({ ...base, items: [first, second] })), id);
  for (const change of [
    { bundle: "synthetic-other" },
    { title: "Synthetic other bundle" },
    { items: [first, third] },
    { items: [first, second, third] },
    { amount: "4000.01" },
    { licenceVersion: "bundle-2" },
    { licenceText: `${licence} More.` },
    { taxTreatment: "Other synthetic treatment" },
    { vat: "7.5" },
    { from: "2026-12-01T00:00:00+01:00" },
  ])
    assert.notEqual(bundleTermsId(bundleTerms({ ...base, ...change })), id, JSON.stringify(change));
});

test("enrichPublicBundleOffers computes retail sum, positive savings and slugs without inventing savings", () => {
  const offer = {
    id: "00000000-0000-4000-8000-00000000b001",
    bundle: "starter-pack",
    title: "Starter pack",
    amountKobo: 400000,
    currency: "NGN",
    licenceVersion: "bundle-1",
    licenceText: licence,
    taxTreatment: "VAT included",
    templates: [
      { edition: first, title: "Template A" },
      { edition: second, title: "Template B" },
    ],
  };
  const slugs = new Map([
    [first, "template-a"],
    [second, "template-b"],
  ]);
  const [withSavings] = enrichPublicBundleOffers(
    [offer],
    slugs,
    new Map([
      [first, 300000],
      [second, 200000],
    ]),
  );
  assert.equal(withSavings!.retailAmountKobo, 500000);
  assert.equal(withSavings!.savingsKobo, 100000);
  assert.equal(withSavings!.savingsPercent, 20);
  assert.equal(withSavings!.templates[0]!.slug, "template-a");

  // When a component template has no individual price, retail sum and savings stay null.
  const [partial] = enrichPublicBundleOffers([offer], slugs, new Map([[first, 300000]]));
  assert.equal(partial!.retailAmountKobo, null);
  assert.equal(partial!.savingsKobo, null);
  assert.equal(partial!.savingsPercent, null);

  // When bundle price is >= retail sum, savings stay null (never negative or 0%).
  const [noDiscount] = enrichPublicBundleOffers(
    [offer],
    slugs,
    new Map([
      [first, 200000],
      [second, 200000],
    ]),
  );
  assert.equal(noDiscount!.retailAmountKobo, 400000);
  assert.equal(noDiscount!.savingsKobo, null);
  assert.equal(noDiscount!.savingsPercent, null);
});

test("proratedBundlePrice and applyBundleProration compute exact integer kobo credits and hide fully owned bundles", () => {
  assert.deepEqual(proratedBundlePrice(600000, 2, 0), { creditKobo: 0, netAmountKobo: 600000 });
  assert.deepEqual(proratedBundlePrice(600000, 2, 1), { creditKobo: 300000, netAmountKobo: 300000 });
  assert.deepEqual(proratedBundlePrice(500000, 3, 1), { creditKobo: 166666, netAmountKobo: 333334 });
  assert.deepEqual(proratedBundlePrice(500000, 3, 2), { creditKobo: 333333, netAmountKobo: 166667 });

  const offer = {
    id: "00000000-0000-4000-8000-00000000b001",
    bundle: "starter-pack",
    title: "Starter pack",
    amountKobo: 600000,
    currency: "NGN",
    licenceVersion: "bundle-1",
    licenceText: licence,
    taxTreatment: "VAT included",
    templates: [
      { edition: first, title: "Template A" },
      { edition: second, title: "Template B" },
      { edition: third, title: "Template C" },
    ],
  };

  assert.equal(applyBundleProration(offer, new Set()), offer);
  const partial = applyBundleProration(offer, new Set([first]));
  assert.ok(partial);
  assert.equal(partial.amountKobo, 400000);
  assert.equal(partial.fullAmountKobo, 600000);
  assert.equal(partial.creditKobo, 200000);
  assert.equal(partial.ownedCount, 1);
  assert.deepEqual(partial.ownedEditions, [first]);
  assert.equal(applyBundleProration(offer, new Set([first, second, third])), null);
});
