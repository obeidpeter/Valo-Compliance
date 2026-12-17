import { test } from "node:test";
import assert from "node:assert/strict";
import type { BusinessPayment, BusinessSale, DocumentStationery } from "@workspace/api-client-react";
import {
  compileGuidedContent,
  guidedDataFromBlocks,
  guidedContentConsistent,
  guidedRenderableBlocks,
} from "@workspace/valo-core/guided-runtime";
import { documentComplete, documentGaps } from "@workspace/valo-core/document-completeness";
import { anotherLike, anotherTitle } from "./document-copy";
import { convertGuidedDocument } from "./document-conversions";
import {
  paymentReminderDraft,
  paymentReminderFormAnswers,
  salesDraft,
  salesFormAnswers,
} from "./sales-drafts";

const style: DocumentStationery = {
  heading: "Example Studio",
  address: "Synthetic street",
  signatory: "Only on the first copy",
  colour: "forest",
  layout: "band",
  logoRgb: "",
};
const invoice: BusinessSale = {
  id: "example",
  kind: "invoice",
  reference: "INV-7",
  contactId: "example-contact",
  customer: "Synthetic market",
  issueDate: "2026-12-01",
  dueDate: "2026-12-31",
  lines: [{ description: "Boxes", quantity: "1.5", unitPriceKobo: "50001" }],
  status: "sent",
  totalKobo: "75002",
};
const deposit: BusinessPayment = {
  id: "example-payment",
  invoiceId: invoice.id,
  paidOn: "2026-12-02",
  reference: "Example deposit",
  receipt: "RCT-8",
  amountKobo: "50000",
  balanceAfterKobo: "25002",
};

test("a sales quotation or invoice can become a finished document after the missing answers are supplied", () => {
  for (const kind of ["quotation", "invoice"] as const) {
    const draft = salesDraft({ ...invoice, kind }, undefined, style.heading, style);
    assert.equal(guidedContentConsistent(draft.content), true);
    const guided = guidedDataFromBlocks(draft.content.blocks);
    assert.ok(guided);
    const quote = kind === "quotation";
    assert.equal(guided.templateId, quote ? "TPL-02" : "TPL-01");
    assert.equal(guided.values[quote ? "validUntil" : "dueDate"], invoice.dueDate);
    assert.equal(guided.values.documentNumber, invoice.reference);
    assert.equal(guided.values.recipientName, invoice.customer);
    assert.equal(guided.values.issuerAddress, style.address);
    assert.equal(guided.tables.items![0]!.unitPriceKobo, "50001");
    assert.equal(guided.tables.items![0]!.quantity, "1.5");
    assert.ok(JSON.stringify(guidedRenderableBlocks(draft.content)).includes("₦750.02"));
    assert.equal(draft.content.formatting.stationery?.signatory, "");
    assert.equal(documentComplete(documentGaps(draft.content)), false);
    guided.values.issuerAddress = "Example address";
    if (quote) {
      guided.values.scope = "Delivery of boxes";
      guided.values.acceptance = "Reply to accept";
    } else guided.values.billingBasis = "Boxes supplied";
    const filled = compileGuidedContent(guided, draft.content);
    assert.equal(documentComplete(documentGaps(filled)), true);
    assert.equal(filled.formatting.stationery?.heading, style.heading);
    assert.equal(anotherTitle(draft), quote ? "Quotation" : "Invoice");
    assert.equal(anotherTitle({ ...draft, title: "Customer order" }), "Customer order");
  }
});

test("a deposit gives the receipt its exact allocation, leaving the method, acknowledgement and sign-off to the user", () => {
  const draft = salesDraft(invoice, deposit, style.heading, style);
  const guided = guidedDataFromBlocks(draft.content.blocks);
  assert.ok(guided);
  assert.equal(guided.templateId, "TPL-03");
  assert.equal(guided.values.documentNumber, deposit.receipt);
  assert.equal(guided.values.paymentDate, deposit.paidOn);
  assert.equal(guided.values.receivedKobo, "50000");
  assert.equal(guided.values.paymentReference, deposit.reference);
  assert.match(guided.values.purpose!, /INV-7/);
  assert.match(guided.values.notes!, /when this payment was recorded ₦250.02/);
  assert.equal(guided.values.paymentMethod, "");
  assert.equal(guided.values.acknowledgement, "");
  assert.equal(draft.content.formatting.stationery?.signatory, "");
  assert.equal(documentComplete(documentGaps(draft.content)), false);
  Object.assign(guided.values, {
    issuerAddress: "Example address",
    issueDate: "2026-12-03",
    paymentMethod: "cash",
  });
  assert.equal(documentComplete(documentGaps(compileGuidedContent(guided))), false);
  guided.values.acknowledgement = "yes";
  const finished = compileGuidedContent(guided, draft.content);
  assert.equal(documentComplete(documentGaps(finished)), true);
  const copy = anotherLike(finished)!;
  const next = guidedDataFromBlocks(copy.blocks)!;
  assert.equal(next.values.recipientName, invoice.customer);
  for (const key of [
    "paymentReference",
    "receivedKobo",
    "paymentMethod",
    "acknowledgement",
    "purpose",
    "notes",
    "paymentDate",
    "documentNumber",
  ])
    assert.equal(next.values[key], "", key);
  assert.equal(documentComplete(documentGaps(copy)), false);
  assert.equal(anotherTitle(draft), "Payment receipt");
  assert.equal(style.signatory, "Only on the first copy");
});

test("converting a signed quotation or invoice preserves the design and leaves the new sign-off empty", () => {
  for (const kind of ["quotation", "invoice"] as const) {
    const { content } = salesDraft({ ...invoice, kind }, undefined, style.heading, style);
    content.formatting.stationery = { ...style };
    const converted = convertGuidedDocument(content, kind === "quotation" ? "TPL-01" : "TPL-03");
    assert.ok(converted);
    assert.deepEqual(converted.content.formatting.stationery, { ...style, signatory: "" });
    assert.deepEqual(content.formatting.stationery, style);
  }
});

test("WHT alone is a credit in a reminder and cannot generate a receipt, including legacy records", () => {
  for (const receipt of ["WHT-2026-01", "RCT-2026-01"]) {
    const credit = { ...deposit, receipt, amountKobo: "0", whtWithheldKobo: "7500", whtCreditRef: "Note-1" };
    assert.throws(() => salesDraft(invoice, credit, style.heading), /cannot have a payment receipt/);
    const reminder = paymentReminderDraft(invoice, [credit], style.heading, "2027-01-05", style);
    const data = guidedDataFromBlocks(reminder.content.blocks)!;
    assert.deepEqual(data.tables.payments, [
      { reference: `WHT credit Note-1 (${receipt})`, amountKobo: "7500" },
    ]);
  }
});

test("user-supplied discount, tax, notes, payment method and WHT flow into guided drafts", () => {
  const adjustedInvoice: BusinessSale = {
    ...invoice,
    subtotalKobo: "75002",
    discountKobo: "5000",
    taxLabel: "VAT",
    taxAmountKobo: "5250",
    totalKobo: "75252",
    notes: "Deliver to Ikeja store.",
  };
  const invDraft = salesDraft(adjustedInvoice, undefined, style.heading, style);
  const invGuided = guidedDataFromBlocks(invDraft.content.blocks)!;
  assert.equal(invGuided.values.discountMode, "supplied");
  assert.equal(invGuided.values.discountKobo, "5000");
  assert.equal(invGuided.values.taxMode, "supplied");
  assert.equal(invGuided.values.taxLabel, "VAT");
  assert.equal(invGuided.values.taxAmountKobo, "5250");
  assert.equal(invGuided.values.notes, "Deliver to Ikeja store.");

  const whtPayment: BusinessPayment = {
    ...deposit,
    paymentMethod: "transfer",
    whtWithheldKobo: "7500",
    whtCreditRef: "WHT-2026-09",
    balanceAfterKobo: "17752",
  };
  const rcptDraft = salesDraft(adjustedInvoice, whtPayment, style.heading, style);
  const rcptGuided = guidedDataFromBlocks(rcptDraft.content.blocks)!;
  assert.equal(rcptGuided.values.paymentMethod, "transfer");
  assert.match(rcptGuided.values.notes!, /Withholding tax deducted by customer: ₦75\.00/);
  assert.match(rcptGuided.values.notes!, /WHT-2026-09/);

  const reminder = paymentReminderDraft(adjustedInvoice, [whtPayment], style.heading, "2027-01-05", style);
  assert.equal(guidedContentConsistent(reminder.content), true);
  const remGuided = guidedDataFromBlocks(reminder.content.blocks)!;
  assert.equal(remGuided.templateId, "TPL-12");
  assert.equal(remGuided.values.documentNumber, "REM-INV-7");
  assert.equal(remGuided.values.invoiceAmountKobo, "75252");
  assert.equal(remGuided.values.paymentsKnown, "listed");
  assert.equal(remGuided.tables.payments!.length, 2);
  assert.equal(reminder.content.formatting.stationery?.signatory, "");

  const v2Receipt = salesFormAnswers(adjustedInvoice, whtPayment, style.heading, {
    ...style,
    phone: "0803 000 0000",
    bankInstructions: "GTBank 0123456789",
  });
  assert.ok(v2Receipt);
  assert.equal(v2Receipt!.templateId, "TPL-03");
  assert.equal(v2Receipt!.formAnswers.values.relatedReference, adjustedInvoice.reference);
  assert.match(v2Receipt!.formAnswers.values.issuerAddress ?? "", /0803 000 0000/);

  const v2Reminder = paymentReminderFormAnswers(adjustedInvoice, [whtPayment], style.heading, "2027-01-05", {
    ...style,
    email: "accounts@example.test",
    bankInstructions: "GTBank 0123456789",
  });
  assert.ok(v2Reminder);
  assert.equal(v2Reminder!.formAnswers.values.invoiceReference, adjustedInvoice.reference);
  assert.equal(v2Reminder!.formAnswers.values.replyContact, "accounts@example.test");
  assert.equal(v2Reminder!.formAnswers.values.paymentInstructions, "GTBank 0123456789");
});
