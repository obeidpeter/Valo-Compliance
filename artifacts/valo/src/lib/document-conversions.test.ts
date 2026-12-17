import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanonicalDocument } from "@workspace/api-client-react";
import {
  compileGuidedContent,
  emptyGuidedData,
  guidedContentConsistent,
  guidedDataFromBlocks,
} from "@workspace/valo-core/guided-runtime";
import { emptyFormData } from "@workspace/valo-core/guided-runtime-v2";
import { GUIDED_SPECS_V2 } from "@workspace/valo-core/guided-specs-v2";
import {
  availableConversions,
  convertGuidedDocument,
  convertGuidedFormAnswers,
} from "./document-conversions";

test("Quotation converts cleanly into an Invoice with items copied and dates/ref blank", () => {
  const quote = emptyGuidedData("TPL-02");
  quote.values.issuerName = "Synthetic Studio Ltd";
  quote.values.issuerAddress = "10 Synthetic Rd, Lagos";
  quote.values.recipientName = "Synthetic Buyer Ltd";
  quote.values.recipientAddress = "5 Sample Ave, Ikeja";
  quote.values.documentNumber = "QUO-01";
  quote.values.issueDate = "2026-11-18";
  quote.values.scope = "Brand design package";
  quote.values.taxMode = "none";
  quote.values.discountMode = "none";
  quote.tables.items = [
    { description: "Logo suite", quantity: "1", unit: "each", otherUnit: "", unitPriceKobo: "5000000" },
  ];
  const quoteDoc = compileGuidedContent(quote) as CanonicalDocument;

  const options = availableConversions(quoteDoc);
  assert.deepEqual(
    options.map((o) => o.targetId),
    ["TPL-01"],
  );

  const converted = convertGuidedDocument(quoteDoc, "TPL-01");
  assert.ok(converted);
  assert.equal(converted!.title, "Invoice — Synthetic Buyer Ltd");
  assert.equal(guidedContentConsistent(converted!.content), true);

  const invoice = guidedDataFromBlocks(converted!.content.blocks)!;
  assert.equal(invoice.templateId, "TPL-01");
  assert.equal(invoice.values.issuerName, "Synthetic Studio Ltd");
  assert.equal(invoice.values.recipientName, "Synthetic Buyer Ltd");
  assert.equal(invoice.values.billingBasis, "Brand design package");
  assert.equal(invoice.values.documentNumber, "");
  assert.equal(invoice.values.issueDate, "");
  assert.equal(invoice.values.dueDate, "");
  assert.equal(invoice.tables.items?.length, 1);
  assert.equal(invoice.tables.items?.[0]?.unitPriceKobo, "5000000");
});

test("Invoice converts cleanly into a Receipt while keeping payment confirmation and amount blank", () => {
  const invoice = emptyGuidedData("TPL-01");
  invoice.values.issuerName = "Synthetic Trading Ltd";
  invoice.values.issuerAddress = "14 Synthetic Way, Lagos";
  invoice.values.recipientName = "Synthetic Payer Ltd";
  invoice.values.documentNumber = "INV-2026-07";
  invoice.values.billingBasis = "Supply of cartons";
  const invoiceDoc = compileGuidedContent(invoice) as CanonicalDocument;

  const options = availableConversions(invoiceDoc);
  assert.deepEqual(
    options.map((o) => o.targetId),
    ["TPL-03", "TPL-12", "TPL-05"],
  );

  const converted = convertGuidedDocument(invoiceDoc, "TPL-03");
  assert.ok(converted);
  assert.equal(converted!.title, "Receipt — Synthetic Payer Ltd");
  assert.equal(guidedContentConsistent(converted!.content), true);

  const receipt = guidedDataFromBlocks(converted!.content.blocks)!;
  assert.equal(receipt.templateId, "TPL-03");
  assert.equal(receipt.values.issuerName, "Synthetic Trading Ltd");
  assert.equal(receipt.values.recipientName, "Synthetic Payer Ltd");
  assert.equal(receipt.values.purpose, "Payment for invoice INV-2026-07: Supply of cartons");
  assert.equal(receipt.values.paymentDate, "");
  assert.equal(receipt.values.receivedKobo, "");
  assert.equal(receipt.values.paymentMethod, "");
  assert.equal(receipt.values.acknowledgement, "");
});

test("an invoice started from its form converts into a Receipt exactly as one started from its questions", () => {
  const given = {
    issuerName: "Synthetic Trading Ltd",
    issuerAddress: "14 Synthetic Way, Lagos",
    recipientName: "Synthetic Payer Ltd",
    documentNumber: "INV-2026-07",
    billingBasis: "Supply of cartons",
  };
  const v1 = emptyGuidedData("TPL-01");
  v1.values = { ...v1.values, ...given };
  const questionsOnly = compileGuidedContent(v1) as CanonicalDocument;
  const answers = emptyFormData(GUIDED_SPECS_V2["TPL-01"]!);
  answers.values = { ...answers.values, ...given };
  // A form document's blocks are its template's wording as the answers fill it; its note and its
  // formatting are its own, here the same as the questions-only invoice's.
  const fromForm = {
    ...questionsOnly,
    blocks: [{ id: "valo-guided-v2:TPL-01:block:0", type: "paragraph", text: "Synthetic wording", rows: [] }],
    selectedClauses: ["taxMode=none"],
    formAnswers: answers,
  } as CanonicalDocument;
  assert.deepEqual(availableConversions(fromForm), availableConversions(questionsOnly));
  const converted = convertGuidedDocument(fromForm, "TPL-03")!;
  assert.deepEqual(converted, convertGuidedDocument(questionsOnly, "TPL-03"));
  // None of the invoice's own parts is carried into the receipt.
  assert.ok(!("formAnswers" in converted.content));
  assert.deepEqual(converted.content.selectedClauses, []);
  assert.ok(converted.content.blocks.every((block) => !block.id.startsWith("valo-guided-v2:")));
  // Answers of a form this site does not have offer no conversion.
  assert.deepEqual(
    availableConversions({
      ...fromForm,
      formAnswers: { ...answers, templateId: "TPL-99" },
    } as CanonicalDocument),
    [],
  );
});

test("expanded lifecycle conversions (TPL-01->03/12/05, TPL-04->05, TPL-17->16) carry facts in v1 and v2 without inventing confirmations", () => {
  const invoice = emptyGuidedData("TPL-01");
  invoice.values.issuerName = "Synthetic Trading Ltd";
  invoice.values.issuerAddress = "14 Synthetic Way, Lagos";
  invoice.values.recipientName = "Synthetic Payer Ltd";
  invoice.values.recipientAddress = "9 Sample Close, Abuja";
  invoice.values.documentNumber = "INV-2026-09";
  invoice.values.issueDate = "2026-11-01";
  invoice.values.dueDate = "2026-11-15";
  invoice.values.billingBasis = "Supply of cartons";
  invoice.values.discountMode = "none";
  invoice.values.taxMode = "none";
  invoice.tables.items = [
    { description: "Cartons", quantity: "4", unit: "each", otherUnit: "", unitPriceKobo: "250000" },
  ];
  const invDoc = compileGuidedContent(invoice) as CanonicalDocument;

  // TPL-01 -> TPL-03 v2 sets relatedReference
  const v2Receipt = convertGuidedFormAnswers(invDoc, "TPL-03");
  assert.ok(v2Receipt);
  assert.equal(v2Receipt!.formAnswers.values.relatedReference, "INV-2026-09");
  assert.equal(v2Receipt!.formAnswers.values.receivedKobo, "");

  // TPL-01 -> TPL-12 (v1 & v2) carries invoice dates, reference and computed total
  const v1Reminder = convertGuidedDocument(invDoc, "TPL-12");
  assert.ok(v1Reminder);
  const remData = guidedDataFromBlocks(v1Reminder!.content.blocks)!;
  assert.equal(remData.templateId, "TPL-12");
  assert.equal(remData.values.invoiceAmountKobo, "1000000");
  assert.equal(remData.values.paymentsKnown, "");
  const v2Reminder = convertGuidedFormAnswers(invDoc, "TPL-12");
  assert.ok(v2Reminder);
  assert.equal(v2Reminder!.formAnswers.values.invoiceReference, "INV-2026-09");
  assert.equal(v2Reminder!.formAnswers.values.invoiceAmountKobo, "1000000");

  // TPL-01 -> TPL-05 copies items and leaves deliveryStatus blank
  const v2Dn = convertGuidedFormAnswers(invDoc, "TPL-05");
  assert.ok(v2Dn);
  assert.equal(v2Dn!.formAnswers.values.relatedOrder, "INV-2026-09");
  assert.equal(v2Dn!.formAnswers.values.deliveryStatus, "");
  assert.equal(v2Dn!.formAnswers.tables.deliveryItems?.[0]?.description, "Cartons");

  // TPL-04 -> TPL-05 carries deliveryLocation into destination
  const po = emptyGuidedData("TPL-04");
  po.values.issuerName = "Buyer Ltd";
  po.values.recipientName = "Supplier Ltd";
  po.values.documentNumber = "PO-2026-03";
  po.values.deliveryLocation = "Ikeja Warehouse";
  po.tables.items = [
    { description: "Flour sacks", quantity: "10", unit: "kg", otherUnit: "", unitPriceKobo: "50000" },
  ];
  const poDoc = compileGuidedContent(po) as CanonicalDocument;
  assert.deepEqual(
    availableConversions(poDoc).map((o) => o.targetId),
    ["TPL-05"],
  );
  const poDn = convertGuidedFormAnswers(poDoc, "TPL-05")!;
  assert.equal(poDn.formAnswers.values.destination, "Ikeja Warehouse");
  assert.equal(poDn.formAnswers.values.relatedOrder, "PO-2026-03");

  // TPL-17 -> TPL-16 copies agreed offer terms while leaving contract review/terms blank
  const offer = emptyGuidedData("TPL-17");
  offer.values.issuerName = "Employer Ltd";
  offer.values.recipientName = "Candidate Name";
  offer.values.role = "Operations Manager";
  offer.values.grossPayKobo = "50000000";
  offer.values.payPeriod = "month";
  const offerDoc = compileGuidedContent(offer) as CanonicalDocument;
  assert.deepEqual(
    availableConversions(offerDoc).map((o) => o.targetId),
    ["TPL-16"],
  );
  const contract = convertGuidedFormAnswers(offerDoc, "TPL-16")!;
  assert.equal(contract.formAnswers.values.role, "Operations Manager");
  assert.equal(contract.formAnswers.values.grossPayKobo, "50000000");
  assert.equal(contract.formAnswers.values.termsReviewed, "");
});
