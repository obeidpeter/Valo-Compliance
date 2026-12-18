import test from "node:test";
import assert from "node:assert/strict";
import { purchaseReceiptDocument } from "./purchase-receipt-document";
import { businessDetails, sellerLine } from "../../platform/business-details";

const order = {
  reference: "valo-synthetic-order",
  providerTransactionId: "synthetic-transaction",
  amountKobo: 150000,
  vatBasisPoints: 0,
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
  document.content.blocks.filter((block) => block.type === "paragraph").map((block) => block.text);

// docs/architecture/live-payments.md, slice 2a: a live receipt names its seller (PAY-009).
test("with Valo's business details a receipt names them as its seller and issuer, and without them Valo issues it and names no seller", () => {
  const named = purchaseReceiptDocument(order, false, seller);
  assert.equal(named.content.fields.issuerName, "Synthetic Receipts Ltd");
  assert.equal(named.content.fields.issueDate, "2026-11-29");
  assert.equal(paragraphs(named)[0], sellerLine(seller));
  assert.equal(named.title, "Valo purchase receipt");
  // The order's own lines follow with comma-formatted NGN and Lagos timestamp.
  assert.deepEqual(paragraphs(named).slice(1, 5), [
    "Order reference: valo-synthetic-order",
    "Provider transaction: synthetic-transaction",
    "Original purchase: Synthetic premium template",
    "Original amount: NGN 1,500.00",
  ]);
  assert.ok(paragraphs(named).includes("Recorded on: 29 Nov 2026, 09:00 (Lagos time)"));
  const summaryTable = named.content.blocks.find((block) => block.type === "table");
  assert.ok(summaryTable);
  assert.deepEqual(summaryTable.rows, [
    ["Item", "Amount"],
    ["Synthetic premium template", "NGN 1,500.00"],
    ["Total paid", "NGN 1,500.00"],
  ]);
  const unnamed = purchaseReceiptDocument(order, false, null);
  assert.equal(unnamed.content.fields.issuerName, "Valo");
  assert.equal(paragraphs(unnamed)[0], "Order reference: valo-synthetic-order");
  assert.ok(!paragraphs(unnamed).some((text) => text.startsWith("Sold by")));
  // Null provider transaction never prints "null", and bundle editions are listed cleanly.
  const bundle = purchaseReceiptDocument(
    {
      ...order,
      providerTransactionId: null,
      line: {
        ...order.line,
        editions: [{ title: "Employment Contract" }, { title: "Offer Letter" }],
      },
    },
    false,
    null,
  );
  assert.ok(paragraphs(bundle).includes("Provider transaction: Not recorded"));
  assert.ok(paragraphs(bundle).includes("Included templates: Employment Contract; Offer Letter"));
  // A test order's receipt says it is one, with a seller or without.
  for (const receipt of [
    purchaseReceiptDocument(order, true, seller),
    purchaseReceiptDocument(order, true, null),
  ]) {
    assert.equal(receipt.title, "Valo purchase receipt — development");
    assert.ok(paragraphs(receipt).includes("Provider test transaction: synthetic-transaction"));
    assert.ok(
      paragraphs(receipt).includes("No customer name, delivery date or proof of fulfilment is inferred."),
    );
  }
});

// docs/architecture/live-payments.md, slice 2b: when the amount includes VAT, the receipt gives the VAT and the
// amount without it, worked out once in kobo from the rate the order recorded (PAY-009).
test("a receipt whose amount includes VAT gives the rate, the VAT and the amount without it, and one with none gives neither", () => {
  const taxedDoc = purchaseReceiptDocument({ ...order, vatBasisPoints: 750 }, false, null);
  const taxed = paragraphs(taxedDoc);
  const at = taxed.indexOf("Original amount: NGN 1,500.00");
  assert.deepEqual(taxed.slice(at, at + 3), [
    "Original amount: NGN 1,500.00",
    // 150,000 kobo × 750 ÷ 10,750 is 10,465.1 kobo, so 10,465.
    "VAT included at 7.5%: NGN 104.65",
    "Amount without VAT: NGN 1,395.35",
  ]);
  const none = paragraphs(purchaseReceiptDocument(order, false, null));
  assert.ok(!none.some((text) => text.includes("VAT")));
  // Live receipts carry clean customer-facing wording without test-only phrasing.
  for (const receipt of [taxed, none]) {
    assert.ok(receipt.some((line) => line.includes("Payment confirmed by Paystack")));
    assert.ok(!receipt.some((line) => /\btest\b/i.test(line)));
  }
});
