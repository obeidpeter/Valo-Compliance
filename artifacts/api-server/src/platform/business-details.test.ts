import test from "node:test";
import assert from "node:assert/strict";
import { BUSINESS_DETAIL_SETTINGS, businessDetails, sellerLine } from "./business-details";

/** Business details as the settings would hold them, for the test; none is a real business's. */
const settings = {
  VALO_BUSINESS_NAME: " Synthetic Receipts Ltd ",
  VALO_BUSINESS_REGISTRATION: "RC 0000000 (synthetic)",
  VALO_BUSINESS_ADDRESS: "1 Synthetic Way, Lagos (synthetic)",
  VALO_BUSINESS_CONTACT: "receipts@valo.example.test",
};

// docs/architecture/live-payments.md, slice 2a: a live receipt names its seller (PAY-009).
test("Valo's business details are read from their four settings together, each one line, or not at all", () => {
  assert.deepEqual(BUSINESS_DETAIL_SETTINGS, {
    name: "VALO_BUSINESS_NAME",
    registration: "VALO_BUSINESS_REGISTRATION",
    address: "VALO_BUSINESS_ADDRESS",
    contact: "VALO_BUSINESS_CONTACT",
  });
  // All four, trimmed.
  assert.deepEqual(businessDetails(settings), {
    name: "Synthetic Receipts Ltd",
    registration: "RC 0000000 (synthetic)",
    address: "1 Synthetic Way, Lagos (synthetic)",
    contact: "receipts@valo.example.test",
  });
  // Any one missing, blank, too short or too long, or holding a control character, a format character or a line
  // break, and there are none.
  for (const [label, changed] of [
    ["none set", {}],
    ["no name", { VALO_BUSINESS_NAME: undefined }],
    ["a blank registered number", { VALO_BUSINESS_REGISTRATION: "   " }],
    ["a one-character address", { VALO_BUSINESS_ADDRESS: "x" }],
    ["a contact of 201 characters", { VALO_BUSINESS_CONTACT: "x".repeat(201) }],
    ["a name over two lines", { VALO_BUSINESS_NAME: "Synthetic\nReceipts Ltd" }],
    ["a tab in the address", { VALO_BUSINESS_ADDRESS: "1 Synthetic Way,\tLagos" }],
    ["a hidden format character", { VALO_BUSINESS_NAME: "Synthetic\u200bReceipts Ltd" }],
    ["a line separator", { VALO_BUSINESS_CONTACT: "receipts@valo.example.test\u2028second" }],
  ] as const)
    assert.equal(businessDetails(label === "none set" ? {} : { ...settings, ...changed }), null, label);
  // Exactly 200 characters is one line still.
  assert.equal(businessDetails({ ...settings, VALO_BUSINESS_ADDRESS: "x".repeat(200) })?.address.length, 200);
  // Without settings passed it reads the process's own, which name none here.
  assert.equal(businessDetails(), null);
});

test("a receipt names its seller in one sentence of the four details, and a message the same without the contact", () => {
  assert.equal(
    sellerLine(businessDetails(settings)!),
    "Sold by Synthetic Receipts Ltd, registered number RC 0000000 (synthetic), 1 Synthetic Way, Lagos (synthetic). Contact: receipts@valo.example.test.",
  );
  assert.equal(
    sellerLine(businessDetails(settings)!, false),
    "Sold by Synthetic Receipts Ltd, registered number RC 0000000 (synthetic), 1 Synthetic Way, Lagos (synthetic).",
  );
});
