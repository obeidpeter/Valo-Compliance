import type { CanonicalDocument } from "@workspace/api-client-react";
import { sampleDepositKobo, type SamplePayment } from "./sample-payment";
import type { GuidedTemplateId } from "@workspace/valo-core/guided";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";

export type SampleDocumentPreviewItem = {
  id: GuidedTemplateId;
  taskId: "invoice" | "quotation" | "receipt";
  label: string;
  title: string;
  caption: string;
  content: CanonicalDocument;
};

/** The same made-up entries drive both the homepage illustration and the finished invoice viewer. */
export function publicSampleInvoiceData(cartons = 3) {
  const data = emptyGuidedData("TPL-01");
  data.values.issuerName = "Adaeze Foods Ltd";
  data.values.issuerAddress = "14 Example Way, Ikeja, Lagos";
  data.values.recipientName = "Bright Mart";
  data.values.recipientAddress = "8 Sample Crescent, Yaba, Lagos";
  data.values.documentNumber = "INV-2026-014";
  data.values.issueDate = "2026-11-18";
  data.values.dueDate = "2026-12-02";
  data.values.billingBasis = "Supply and delivery of packaged household supplies as agreed.";
  data.values.taxMode = "none";
  data.values.discountMode = "none";
  data.values.paymentInstructions = "Use the invoice number when paying Adaeze Foods Ltd. Example only.";
  data.tables.items = [
    {
      description: "Packaged retail cartons (20-pack)",
      quantity: String(cartons),
      unit: "each",
      otherUnit: "",
      unitPriceKobo: "2500000",
    },
    {
      description: "Same-day Ikeja to Yaba delivery",
      quantity: "1",
      unit: "each",
      otherUnit: "",
      unitPriceKobo: "850000",
    },
  ];
  return data;
}

function buildSampleQuotation(): CanonicalDocument {
  const data = emptyGuidedData("TPL-02");
  data.values.issuerName = "Synthetic Studio Services Ltd";
  data.values.issuerAddress = "22 Sample Road, Surulere, Lagos";
  data.values.recipientName = "Synthetic Hospitality Group";
  data.values.documentNumber = "QUO-2026-009";
  data.values.issueDate = "2026-11-18";
  data.values.validUntil = "2026-12-02";
  data.values.scope = "Menu photography, print-ready layout, and social-media image pack.";
  data.values.exclusions = "Physical printing and third-party courier fees.";
  data.values.taxMode = "none";
  data.values.discountMode = "none";
  data.values.acceptance = "Reply in writing to confirm scope; 50% deposit before shoot day.";
  data.tables.items = [
    {
      description: "Half-day on-site photography session",
      quantity: "1",
      unit: "each",
      otherUnit: "",
      unitPriceKobo: "12000000",
    },
    {
      description: "Edited print & web deliverables",
      quantity: "1",
      unit: "each",
      otherUnit: "",
      unitPriceKobo: "4500000",
    },
  ];
  return compileGuidedContent(data) as CanonicalDocument;
}

function linkedQuotation(invoice: ReturnType<typeof publicSampleInvoiceData>): CanonicalDocument {
  const data = emptyGuidedData("TPL-02");
  const { issuerName, issuerAddress, recipientName, issueDate, dueDate } = invoice.values;
  Object.assign(data.values, {
    issuerName,
    issuerAddress,
    recipientName,
    issueDate,
    validUntil: dueDate,
    documentNumber: "QUO-2026-009",
    scope: "Supply and deliver the cartons listed below to Yaba, Lagos.",
    exclusions: "Extra drop-off locations and unloading services.",
    taxMode: "none",
    discountMode: "none",
    acceptance: "Confirm the quantity and delivery address in writing before the quotation expires.",
  });
  data.tables.items = invoice.tables.items!;
  return compileGuidedContent(data) as CanonicalDocument;
}

function buildSampleReceipt(fullAmount = 8350000, deposit = false): CanonicalDocument {
  const data = emptyGuidedData("TPL-03");
  data.values.issuerName = "Adaeze Foods Ltd";
  data.values.issuerAddress = "14 Synthetic Way, Ikeja, Lagos";
  data.values.recipientName = "Bright Mart";
  data.values.documentNumber = "RCP-2026-041";
  data.values.issueDate = "2026-11-18";
  data.values.paymentDate = "2026-11-18";
  data.values.receivedKobo = String(deposit ? sampleDepositKobo : fullAmount);
  data.values.paymentMethod = "transfer";
  data.values.paymentReference = "SYNTH-TRF-0014";
  data.values.purpose = deposit
    ? "Deposit towards invoice INV-2026-014."
    : "Full settlement for invoice INV-2026-014.";
  data.values.acknowledgement = "yes";
  return compileGuidedContent(data) as CanonicalDocument;
}

/** Clearly labeled synthetic Nigerian SME samples so visitors can see finished layouts before signing up. */
export function buildPublicSampleDocuments(cartons = 3, sale?: SamplePayment): SampleDocumentPreviewItem[] {
  const invoice = publicSampleInvoiceData(cartons);
  const total = invoice.tables.items!.reduce(
    (sum, item) => sum + Number(item.quantity) * Number(item.unitPriceKobo),
    0,
  );
  return [
    {
      id: "TPL-01",
      taskId: "invoice",
      label: "Invoice",
      title: "Sample invoice",
      caption: "Itemised charges, automatic totals, and your own payment instructions.",
      content: compileGuidedContent(invoice) as CanonicalDocument,
    },
    {
      id: "TPL-02",
      taskId: "quotation",
      label: "Quotation",
      title: "Sample quotation",
      caption: "Clear scope, exclusions, expiry date, and acceptance terms.",
      content: sale === undefined ? buildSampleQuotation() : linkedQuotation(invoice),
    },
    {
      id: "TPL-03",
      taskId: "receipt",
      label: "Receipt",
      title: "Sample payment receipt",
      caption:
        sale === "none"
          ? "Here is how a receipt would look if this invoice were paid in full."
          : sale === "deposit"
            ? "Receipt for the sample deposit. The remaining balance is still due."
            : "Payment date, method and reference for a full payment.",
      content: sale === undefined ? buildSampleReceipt() : buildSampleReceipt(total, sale === "deposit"),
    },
  ];
}
