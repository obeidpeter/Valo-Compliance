import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { emptyFormData } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import { reusableCustomerChoices, reusableIssuerSources } from "./guided-reuse";

test("reusableIssuerSources offers, in their order, the earlier documents whose saved sender details fill a question of the form, each with the questions it fills", () => {
  const label = (id: string) => GUIDED_SPECS_V1["TPL-01"].fields.find((field) => field.id === id)!.label;
  const named = {
    doc: { id: "synthetic-named" },
    issuer: { issuerName: "Synthetic Trading Ltd", issuerAddress: "14 Synthetic Way, Ikeja, Lagos" },
  };
  const none = { doc: { id: "synthetic-none" }, issuer: {} };
  const marker = { doc: { id: "synthetic-marker" }, issuer: { issuerName: "UNANSWERED" } };
  const paying = {
    doc: { id: "synthetic-paying" },
    issuer: { paymentInstructions: "Bank transfer to Synthetic Bank, 0000000000" },
  };
  const candidates = [named, none, marker, paying];
  assert.deepEqual(reusableIssuerSources(emptyGuidedData("TPL-01"), candidates), [
    { doc: named.doc, details: named.issuer, applicable: [label("issuerName"), label("issuerAddress")] },
    { doc: paying.doc, details: paying.issuer, applicable: [label("paymentInstructions")] },
  ]);
  // A receipt asks for no payment instructions, so the document that holds only those is left out.
  assert.deepEqual(
    reusableIssuerSources(emptyGuidedData("TPL-03"), candidates).map((entry) => entry.doc.id),
    ["synthetic-named"],
  );
  // An invoice started from its form is offered the same documents.
  assert.deepEqual(
    reusableIssuerSources(emptyFormData(GUIDED_SPECS_V2["TPL-01"]!), candidates).map((entry) => entry.doc.id),
    ["synthetic-named", "synthetic-paying"],
  );
  assert.deepEqual(reusableIssuerSources(emptyGuidedData("TPL-01"), []), []);
});

test("reusableCustomerChoices offers each earlier customer the form can take once for each name and address, named with the first line of the address", () => {
  const first = {
    customer: {
      recipientName: "Synthetic Customer Enterprises",
      recipientAddress: "9 Sample Crescent, Yaba, Lagos\nPO Box 1",
    },
  };
  // The same customer again, in capitals and with spaces around: offered once.
  const again = {
    customer: {
      recipientName: "  SYNTHETIC CUSTOMER ENTERPRISES ",
      recipientAddress: " 9 sample crescent, yaba, lagos\nPO Box 1 ",
    },
  };
  const unnamed = { customer: { recipientAddress: "5 Fixture Road, Apapa, Lagos" } };
  const marker = { customer: { recipientName: "UNANSWERED" } };
  const plain = { customer: { recipientName: "Beta Logistics Ltd" } };
  const long = {
    customer: {
      recipientName: "Gamma Foods Ltd",
      recipientAddress: "Plot 12, Synthetic Industrial Estate, Agbara, Ogun State",
    },
  };
  const candidates = [first, again, unnamed, marker, plain, long];
  assert.deepEqual(reusableCustomerChoices(emptyGuidedData("TPL-01"), candidates), [
    {
      key: "synthetic customer enterprises|9 sample crescent, yaba, lagos\npo box 1",
      label: "Synthetic Customer Enterprises — 9 Sample Crescent, Yaba, Lagos",
      details: first.customer,
    },
    { key: "beta logistics ltd|", label: "Beta Logistics Ltd", details: plain.customer },
    {
      key: "gamma foods ltd|plot 12, synthetic industrial estate, agbara, ogun state",
      label: "Gamma Foods Ltd — Plot 12, Synthetic Industrial Estate, Ag",
      details: long.customer,
    },
  ]);
  // An invoice started from its form is offered the same customers.
  assert.deepEqual(
    reusableCustomerChoices(emptyFormData(GUIDED_SPECS_V2["TPL-01"]!), candidates).map(
      (choice) => choice.label,
    ),
    [
      "Synthetic Customer Enterprises — 9 Sample Crescent, Yaba, Lagos",
      "Beta Logistics Ltd",
      "Gamma Foods Ltd — Plot 12, Synthetic Industrial Estate, Ag",
    ],
  );
  assert.deepEqual(reusableCustomerChoices(emptyGuidedData("TPL-01"), []), []);
});
