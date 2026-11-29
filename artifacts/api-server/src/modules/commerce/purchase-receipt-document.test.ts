import test from "node:test";
import assert from "node:assert/strict";
import { purchaseReceiptDocument } from "./purchase-receipt-document";
import { businessDetails, sellerLine } from "../../platform/business-details";

const order = {
  reference: "valo-synthetic-order",
  providerTransactionId: "synthetic-transaction",
  amountKobo: 150000,
  createdAt: new Date("2026-11-29T08:00:00Z"),
  line: {
    title: "Synthetic premium template",
    licenceVersion: "synthetic-licence-v1",
    licenceText: "Synthetic licence text.",
  },
};
const seller = businessDetails({
  VALO_BUSINESS_NAME: "Synthetic Receipts Ltd",
  VALO_BUSINESS_REGISTRATION: "RC 0000000 (synthetic)",
  VALO_BUSINESS_ADDRESS: "1 Synthetic Way, Lagos (synthetic)",
  VALO_BUSINESS_CONTACT: "receipts@valo.example.test",
})!;
const paragraphs = (document: ReturnType<typeof purchaseReceiptDocument>) =>
  document.content.blocks.map((block) => block.text);

// docs/architecture/live-payments.md, slice 2a: a live receipt names its seller (PAY-009).
test("with Valo's business details a receipt names them as its seller and issuer, and without them Valo issues it and names no seller", () => {
  const named = purchaseReceiptDocument(order, false, seller);
  assert.equal(named.content.fields.issuerName, "Synthetic Receipts Ltd");
  assert.equal(paragraphs(named)[0], sellerLine(seller));
  assert.equal(named.title, "Valo purchase receipt");
  // The order's own lines follow, as before.
  assert.deepEqual(paragraphs(named).slice(1, 5), [
    "Order reference: valo-synthetic-order",
    "Provider transaction: synthetic-transaction",
    "Original purchase: Synthetic premium template",
    "Original amount NGN 1500.00",
  ]);
  const unnamed = purchaseReceiptDocument(order, false, null);
  assert.equal(unnamed.content.fields.issuerName, "Valo");
  assert.equal(paragraphs(unnamed)[0], "Order reference: valo-synthetic-order");
  assert.ok(!paragraphs(unnamed).some((text) => text.startsWith("Sold by")));
  // A test order's receipt says it is one, with a seller or without.
  for (const receipt of [
    purchaseReceiptDocument(order, true, seller),
    purchaseReceiptDocument(order, true, null),
  ]) {
    assert.equal(receipt.title, "Valo purchase receipt — development");
    assert.ok(paragraphs(receipt).includes("Provider test transaction: synthetic-transaction"));
  }
});
