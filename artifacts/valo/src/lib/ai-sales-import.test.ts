import assert from "node:assert/strict";
import { test } from "node:test";
import type { BusinessPayment, BusinessSale, CanonicalDocument } from "@workspace/api-client-react";
import { aiInputsFromSalesInvoice, aiPreviewGuidedTemplate, aiPreviewToGuidedForm } from "./ai-sales-import";

const sampleSale: BusinessSale = {
  id: "sale-1",
  kind: "invoice",
  reference: "INV-2026-0004",
  customer: "Kano Agro Supplies Ltd",
  contactId: "c-1",
  status: "sent",
  issueDate: "2026-11-01",
  dueDate: "2026-11-15",
  lines: [{ description: "Solar inverter installation", quantity: "2", unitPriceKobo: "25000000" }],
  subtotalKobo: "50000000",
  taxAmountKobo: "3750000",
  taxLabel: "VAT",
  totalKobo: "53750000",
  notes: "Bank transfer only.",
};

const samplePayments: BusinessPayment[] = [
  {
    id: "pay-1",
    invoiceId: "sale-1",
    receipt: "REC-2026-0001",
    paidOn: "2026-11-05",
    amountKobo: "15000000",
    whtWithheldKobo: "5000000",
    whtCreditRef: "WHT-2026-01",
    reference: "NIP-9988",
  },
];

test("aiInputsFromSalesInvoice maps invoice lines and tax for invoice tasks", () => {
  const result = aiInputsFromSalesInvoice(sampleSale, samplePayments, "invoice");
  assert.equal(result.fields.recipientName, "Kano Agro Supplies Ltd");
  assert.equal(result.fields.documentNumber, "INV-2026-0004");
  assert.equal(result.fields.issueDate, "2026-11-01");
  assert.equal(result.fields.dueDate, "2026-11-15");
  assert.equal(result.financial.kind, "invoice");
  assert.equal(result.financial.lines.length, 1);
  assert.equal(result.financial.taxAmountKobo, "3750000");
  assert.equal(result.lines[0]?.text, "Bank transfer only.");
});

test("aiInputsFromSalesInvoice maps cash and WHT payments into paymentRecord for payment reminders", () => {
  const result = aiInputsFromSalesInvoice(sampleSale, samplePayments, "payment_reminder");
  assert.equal(result.financial.kind, "payment_reminder");
  assert.equal(result.financial.paymentRecord?.invoiceAmountKobo, "53750000");
  assert.deepEqual(result.financial.paymentRecord?.payments, [
    { reference: "Receipt REC-2026-0001 (NIP-9988)", amountKobo: "15000000" },
    { reference: "WHT credit WHT-2026-01 (REC-2026-0001)", amountKobo: "5000000" },
  ]);
  assert.match(result.lines[0]?.text ?? "", /INV-2026-0004/);
});

test("aiPreviewToGuidedForm converts invoice and payment reminder previews into v2 and v1 guided forms", () => {
  assert.equal(aiPreviewGuidedTemplate("invoice"), "TPL-01");
  assert.equal(aiPreviewGuidedTemplate("quotation"), "TPL-02");
  assert.equal(aiPreviewGuidedTemplate("payment_reminder"), "TPL-12");
  assert.equal(aiPreviewGuidedTemplate("business_proposal"), null);

  const invoiceContent: CanonicalDocument = {
    fields: {
      issuerName: "Zaria Solar Ltd",
      recipientName: "Kano Agro Supplies Ltd",
      documentNumber: "INV-2026-0004",
      issueDate: "2026-11-01",
      dueDate: "2026-11-15",
      notes: "",
    },
    blocks: [{ id: "ai-section-0", type: "paragraph", text: "Includes 12-month warranty.", rows: [] }],
    selectedClauses: [],
    financialInput: {
      kind: "invoice",
      lines: [{ description: "Solar inverter", quantity: "2", unitPriceKobo: "25000000" }],
      taxAmountKobo: "3750000",
      taxLabel: "VAT",
      discountKobo: null,
      amountDueKobo: null,
    },
    formatting: { font: "serif", accent: "forest" },
  };
  const invoiceForm = aiPreviewToGuidedForm(
    "invoice",
    "Invoice INV-2026-0004",
    invoiceContent,
    "2026-11-23",
    {
      heading: "Zaria Solar Ltd",
      bankInstructions: "GTBank 0123456789",
    },
  );
  assert.ok(invoiceForm);
  assert.equal(invoiceForm.templateId, "TPL-01");
  assert.equal(invoiceForm.formAnswers?.values.issuerName, "Zaria Solar Ltd");
  assert.equal(invoiceForm.formAnswers?.values.paymentInstructions, "GTBank 0123456789");
  assert.equal(invoiceForm.formAnswers?.tables.items?.[0]?.unitPriceKobo, "25000000");
  assert.equal(
    invoiceForm.fallbackDocument.content.formatting.stationery?.bankInstructions,
    "GTBank 0123456789",
  );

  const reminderContent: CanonicalDocument = {
    ...invoiceContent,
    financialInput: {
      kind: "payment_reminder",
      lines: [],
      taxAmountKobo: null,
      taxLabel: "VAT",
      discountKobo: null,
      amountDueKobo: null,
      paymentRecord: {
        invoiceAmountKobo: "53750000",
        payments: [{ reference: "Receipt REC-2026-0001", amountKobo: "15000000" }],
      },
    },
  };
  const reminderForm = aiPreviewToGuidedForm(
    "payment_reminder",
    "Payment reminder",
    reminderContent,
    "2026-11-23",
  );
  assert.ok(reminderForm);
  assert.equal(reminderForm.templateId, "TPL-12");
  assert.equal(reminderForm.formAnswers?.values.invoiceReference, "INV-2026-0004");
  assert.equal(reminderForm.formAnswers?.values.invoiceAmountKobo, "53750000");
  assert.equal(reminderForm.formAnswers?.tables.payments?.length, 1);
});
