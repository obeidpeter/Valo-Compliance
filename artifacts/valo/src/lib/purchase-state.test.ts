import assert from "node:assert/strict";
import test from "node:test";
import { hasActivePurchaseWork, offerTerms } from "./purchase-state";

test("hasActivePurchaseWork is false when there are no orders or all orders are settled", () => {
  assert.equal(hasActivePurchaseWork(undefined), false);
  assert.equal(hasActivePurchaseWork([]), false);
  assert.equal(
    hasActivePurchaseWork([
      { status: "verified_success", disputeStatus: null, refunds: [{ status: "processed" }] },
      { status: "failed", disputeStatus: "resolved", refunds: [{ status: "rejected" }] },
      { status: "abandoned", disputeStatus: "archived", refunds: [{ status: "failed" }] },
      { status: "reversed", disputeStatus: "declined", refunds: [] },
    ]),
    false,
  );
});

test("hasActivePurchaseWork is true while any order, refund, or dispute is still in progress", () => {
  assert.equal(hasActivePurchaseWork([{ status: "created", disputeStatus: null }]), true);
  assert.equal(hasActivePurchaseWork([{ status: "pending", disputeStatus: null }]), true);
  assert.equal(
    hasActivePurchaseWork([
      { status: "verified_success", disputeStatus: null, refunds: [{ status: "requested" }] },
    ]),
    true,
  );
  assert.equal(
    hasActivePurchaseWork([
      { status: "verified_success", disputeStatus: null, refunds: [{ status: "processing" }] },
    ]),
    true,
  );
  assert.equal(
    hasActivePurchaseWork([{ status: "verified_success", disputeStatus: "awaiting-merchant-feedback" }]),
    true,
  );
});

test("a buyer's acceptance and retry key apply to one exact offer and access rule", () => {
  const product = {
    id: "synthetic-price",
    title: "Synthetic agreement",
    amountKobo: 420000,
    currency: "NGN",
    taxTreatment: "Synthetic treatment",
    licenceVersion: "1",
    licenceText: "Synthetic terms",
  };
  const bundle = {
    ...product,
    bundle: "synthetic-bundle",
    templates: [
      { edition: "A", title: "Synthetic agreement" },
      { edition: "B", title: "Synthetic register" },
    ],
  };
  for (const offer of [product, bundle]) {
    const accepted = offerTerms(offer, true, true);
    assert.equal(offerTerms({ ...offer }, true, true), accepted);
    assert.notEqual(offerTerms(offer, false, true), accepted);
    assert.notEqual(offerTerms(offer, true, false), accepted);
    for (const update of [
      { id: "next" },
      { amountKobo: 421000 },
      { currency: "USD" },
      { taxTreatment: "updated" },
      { licenceVersion: "2" },
      { licenceText: "amended" },
    ]) {
      assert.notEqual(offerTerms({ ...offer, ...update }, true, true), accepted);
    }
  }
  assert.notEqual(offerTerms(product, true, true), offerTerms(bundle, true, true));
  assert.notEqual(
    offerTerms(bundle, true, true),
    offerTerms({ ...bundle, bundle: "another-bundle" }, true, true),
  );
  const swapped = { ...bundle, templates: bundle.templates.map((t) => ({ ...t, edition: t.edition + "2" })) };
  assert.notEqual(offerTerms(swapped, true, true), offerTerms(bundle, true, true));
  const prorated = {
    ...bundle,
    amountKobo: 210000,
    fullAmountKobo: 420000,
    creditKobo: 210000,
    ownedCount: 1,
    ownedEditions: ["A"],
  };
  assert.notEqual(offerTerms(prorated, true, true), offerTerms(bundle, true, true));
});
