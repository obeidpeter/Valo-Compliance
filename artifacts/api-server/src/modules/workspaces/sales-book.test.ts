import { strict as assert } from "node:assert";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { GetSalesBookResponse } from "@workspace/api-zod";
import { salesSummary, validLogoPixels } from "@workspace/valo-core/sales";
import { renderDocument } from "../../lib/valo-render";
import { planSalesChange } from "./sales-book";
import { buildCustomerStatementDocument } from "./sales-statement-pdf";

const today = "2026-02-11",
  contactId = randomUUID();
const book = GetSalesBookResponse.parse({
  revision: 1,
  contacts: [
    {
      id: contactId,
      name: "Synthetic bakery",
      contact: "",
      address: "",
      archived: false,
      contactType: "customer",
    },
  ],
  items: [],
  sales: [],
  payments: [],
});
const invoice = {
  operation: "new_invoice",
  contactId,
  expectedRevision: 1,
  lines: [{ description: "Carton", quantity: "1.5", unitPriceKobo: "501" }],
  issueDate: "2026-01-31",
  dueDate: "2026-02-10",
};
test("The book uses kobo, applies each date to its own month, and preserves history when a payment is reversed", () => {
  const [write] = planSalesChange(book, invoice, today);
  const issued = GetSalesBookResponse.parse({ ...book, sales: [{ ...write!.details, status: "sent" }] });
  assert.equal(issued.sales[0]!.totalKobo, "752");
  assert.equal(salesSummary(issued, today, "2026-01").invoicedKobo, "752");
  assert.equal(salesSummary(issued, "2026-02-10").overdue, 0);
  const payment = {
    operation: "payment",
    expectedRevision: 1,
    id: write!.id,
    reference: "Synthetic deposit",
    paidOn: "2026-02-01",
    amountKobo: "200",
  };
  const [p] = planSalesChange(issued, payment, today);
  const part = GetSalesBookResponse.parse({ ...issued, payments: [p!.details] });
  assert.equal(part.payments[0]!.balanceAfterKobo, "552");
  const [last] = planSalesChange(part, { ...payment, amountKobo: "552", reference: "Final transfer" }, today);
  const complete = GetSalesBookResponse.parse({ ...part, payments: [...part.payments, last!.details] });
  assert.equal(salesSummary(complete, today).outstandingKobo, "0");
  assert.deepEqual(
    complete.payments.map((p) => p.balanceAfterKobo),
    ["552", "0"],
  );
  assert.throws(() => planSalesChange(part, { ...payment, reference: "New", balanceAfterKobo: "0" }, today));
  assert.deepEqual(salesSummary(part, today), {
    month: "2026-02",
    invoicedKobo: "0",
    receivedKobo: "200",
    outstandingKobo: "552",
    overdueKobo: "552",
    overdue: 1,
    unpaid: 1,
    openQuotes: 0,
  });
  assert.throws(() => planSalesChange(part, payment, today), /already recorded/);
  assert.throws(
    () => planSalesChange(part, { ...payment, amountKobo: "553", reference: "new" }, today),
    /balance/,
  );
  assert.throws(() => planSalesChange(part, { ...payment, paidOn: "2026-02-30" }, today), /date/);
  assert.throws(
    () => planSalesChange(part, { ...payment, operation: "void_sale", reason: "wrong" }, today),
    /Reverse/,
  );
  const [reverse] = planSalesChange(
    part,
    { operation: "reverse", expectedRevision: 1, id: p!.id, reason: "Entered twice" },
    today,
  );
  const restored = GetSalesBookResponse.parse({ ...issued, payments: [reverse!.details] });
  assert.equal(salesSummary(restored, today).outstandingKobo, "752");
  assert.equal(restored.payments[0]!.voidReason, "Entered twice");
});
test("No borrowed workspace, unknown stock, impossible dates, forged statuses, invalid logos or stale writes", () => {
  for (const invalid of [
    { workspaceId: randomUUID() },
    { contactId: randomUUID() },
    { issueDate: "2026-02-29" },
    { dueDate: "2025-01-01" },
    { status: "paid" },
    { expectedRevision: 0 },
    { lines: [{ ...invoice.lines[0], itemId: randomUUID() }] },
    { lines: [{ ...invoice.lines[0], quantity: "0" }] },
    { lines: [{ ...invoice.lines[0], unitPriceKobo: "999999999999999999" }] },
  ])
    assert.throws(() => planSalesChange(book, { ...invoice, ...invalid }, today));
  assert.ok(validLogoPixels("a".repeat(20736)));
  assert.ok(!validLogoPixels("https://example.invalid/icon.svg"));
  assert.ok(!validLogoPixels("x".repeat(20735) + "="));
});
test("document links stay 1:1 and stationery text is trimmed", () => {
  const [first] = planSalesChange(book, invoice, today);
  const [second] = planSalesChange(
    GetSalesBookResponse.parse({ ...book, sales: [first!.details] }),
    { ...invoice, reference: "INV-2026-0002" },
    today,
  );
  const docId = randomUUID();
  const withTwo = GetSalesBookResponse.parse({
    ...book,
    sales: [{ ...(first!.details as object), documentId: docId }, second!.details],
  });
  assert.throws(
    () =>
      planSalesChange(
        withTwo,
        {
          operation: "link_document",
          expectedRevision: 1,
          id: (second!.details as { id: string }).id,
          documentId: docId,
        },
        today,
      ),
    /already linked/,
  );
  const [styled] = planSalesChange(
    book,
    {
      operation: "stationery",
      expectedRevision: 1,
      stationery: {
        layout: "classic",
        colour: "forest",
        heading: "  Abena Foods  ",
        address: "  14 Broad St  ",
        signatory: "  A. Okafor  ",
        logoRgb: "",
      },
    },
    today,
  );
  assert.deepEqual(styled!.details, {
    layout: "classic",
    colour: "forest",
    heading: "Abena Foods",
    address: "14 Broad St",
    signatory: "A. Okafor",
    logoRgb: "",
  });
});

test("draft sales support editing, user-supplied discount/tax/notes, and quote-to-invoice carryover", () => {
  const [quoteWrite] = planSalesChange(
    book,
    {
      operation: "new_quote",
      contactId,
      expectedRevision: 1,
      lines: [{ description: "Catering trays", quantity: "2", unitPriceKobo: "50000" }],
      discountKobo: "10000",
      taxLabel: "VAT (user supplied)",
      taxAmountKobo: "6750",
      notes: "Deliver before noon.",
      issueDate: "2026-02-01",
      dueDate: "2026-02-15",
    },
    today,
  );
  const withDraft = GetSalesBookResponse.parse({ ...book, sales: [quoteWrite!.details] });
  const draft = withDraft.sales[0]!;
  assert.equal(draft.subtotalKobo, "100000");
  assert.equal(draft.discountKobo, "10000");
  assert.equal(draft.taxLabel, "VAT (user supplied)");
  assert.equal(draft.taxAmountKobo, "6750");
  assert.equal(draft.totalKobo, "96750");
  assert.equal(draft.notes, "Deliver before noon.");

  // Edit draft preserves id & reference when reference is omitted
  const [editedWrite] = planSalesChange(
    withDraft,
    {
      operation: "edit_sale",
      expectedRevision: 1,
      id: draft.id,
      contactId,
      lines: [{ description: "Catering trays (large)", quantity: "2", unitPriceKobo: "60000" }],
      discountKobo: "20000",
      taxLabel: "VAT",
      taxAmountKobo: "7500",
      notes: "Updated tray size.",
      issueDate: "2026-02-02",
      dueDate: "2026-02-16",
    },
    today,
  );
  const editedBook = GetSalesBookResponse.parse({ ...book, sales: [editedWrite!.details] });
  assert.equal(editedBook.sales[0]!.id, draft.id);
  assert.equal(editedBook.sales[0]!.reference, draft.reference);
  assert.equal(editedBook.sales[0]!.totalKobo, "107500");

  // Reject editing a non-draft sale
  const sentBook = GetSalesBookResponse.parse({
    ...book,
    sales: [{ ...editedBook.sales[0]!, status: "sent" }],
  });
  assert.throws(
    () =>
      planSalesChange(
        sentBook,
        {
          operation: "edit_sale",
          expectedRevision: 1,
          id: draft.id,
          contactId,
          lines: [{ description: "Edited", quantity: "1", unitPriceKobo: "1000" }],
          issueDate: "2026-02-02",
        },
        today,
      ),
    /Only a draft/,
  );

  // Reject discount >= subtotal or tax without label
  assert.throws(() => planSalesChange(book, { ...invoice, discountKobo: "752" }, today), /discount/);
  assert.throws(() => planSalesChange(book, { ...invoice, taxAmountKobo: "50" }, today), /label/);

  // Quote-to-invoice carries over discount, tax and notes
  const acceptedBook = GetSalesBookResponse.parse({
    ...book,
    sales: [{ ...editedBook.sales[0]!, status: "accepted" }],
  });
  const [, invWrite] = planSalesChange(
    acceptedBook,
    { operation: "invoice_quote", expectedRevision: 1, id: draft.id, issueDate: "2026-02-05" },
    today,
  );
  const inv = GetSalesBookResponse.parse({ ...book, sales: [invWrite!.details] }).sales[0]!;
  assert.equal(inv.kind, "invoice");
  assert.equal(inv.subtotalKobo, "120000");
  assert.equal(inv.discountKobo, "20000");
  assert.equal(inv.taxLabel, "VAT");
  assert.equal(inv.taxAmountKobo, "7500");
  assert.equal(inv.totalKobo, "107500");
  assert.equal(inv.notes, "Updated tray size.");
});

test("draft edits require the exact old document link and leave the updated sale ready for a new document", () => {
  for (const operation of ["new_invoice", "new_quote"]) {
    const [created] = planSalesChange(book, { ...invoice, operation }, today);
    const documentId = randomUUID();
    const linked = GetSalesBookResponse.parse({ ...book, sales: [{ ...created!.details, documentId }] });
    const edit = {
      ...invoice,
      operation: "edit_sale",
      id: created!.id,
      reference: "Updated",
      notes: "New terms",
    };
    assert.throws(() => planSalesChange(linked, edit, today), /unlink/);
    assert.throws(() => planSalesChange(linked, { ...edit, documentId: randomUUID() }, today), /unlink/);
    const writes = planSalesChange(linked, { ...edit, documentId }, today);
    assert.equal(writes.length, 1);
    assert.equal(writes[0]!.kind, "sale");
    const updated = GetSalesBookResponse.parse({ ...book, sales: [writes[0]!.details] });
    assert.equal(updated.sales[0]!.id, created!.id);
    assert.equal(updated.sales[0]!.reference, "Updated");
    assert.equal(updated.sales[0]!.notes, "New terms");
    assert.equal(updated.sales[0]!.documentId, undefined);
    const replacement = randomUUID();
    const [relink] = planSalesChange(
      updated,
      { operation: "link_document", expectedRevision: 1, id: created!.id, documentId: replacement },
      today,
    );
    assert.deepEqual(relink!.details, { ...updated.sales[0], documentId: replacement });
  }
});

test("an edited converted invoice keeps its quotation date floor and its own line items", () => {
  const [quote] = planSalesChange(book, { ...invoice, operation: "new_quote" }, today);
  const accepted = GetSalesBookResponse.parse({
    ...book,
    sales: [{ ...quote!.details, status: "accepted" }],
  });
  const convert = { operation: "invoice_quote", expectedRevision: 1, id: quote!.id };
  assert.throws(() => planSalesChange(accepted, { ...convert, issueDate: "2026-01-30" }, today), /predate/);
  const writes = planSalesChange(accepted, { ...convert, issueDate: "2026-02-04" }, today);
  const converted = GetSalesBookResponse.parse({ ...book, sales: writes.map((w) => w.details) });
  const edit = {
    ...invoice,
    operation: "edit_sale",
    id: writes[1]!.id,
    lines: [{ description: "More cartons", quantity: "2", unitPriceKobo: "501" }],
  };
  assert.throws(() => planSalesChange(converted, { ...edit, issueDate: "2026-01-30" }, today), /predate/);
  const [updated] = planSalesChange(converted, edit, today);
  const result = GetSalesBookResponse.parse({ ...book, sales: [updated!.details] }).sales[0]!;
  assert.equal(result.issueDate, invoice.issueDate);
  assert.equal(result.quoteId, quote!.id);
  assert.deepEqual(result.lines, edit.lines);
  assert.equal(result.totalKobo, "1002");
});

test("a WHT-only credit settles the balance without issuing or linking a cash receipt and can be reversed", () => {
  const [write] = planSalesChange(book, { ...invoice, reference: "WHT-2026-0001" }, today);
  const issued = GetSalesBookResponse.parse({ ...book, sales: [{ ...write!.details, status: "sent" }] });
  const credit = {
    operation: "payment",
    expectedRevision: 1,
    id: write!.id,
    reference: "Credit only",
    amountKobo: "0",
    whtWithheldKobo: "752",
    paidOn: today,
  };
  assert.throws(() => planSalesChange(issued, { ...credit, paymentMethod: "cash" }, today), /payment method/);
  assert.throws(() => planSalesChange(issued, { ...credit, whtWithheldKobo: "0" }, today), /positive amount/);
  const [entry] = planSalesChange(issued, credit, today);
  const credited = GetSalesBookResponse.parse({ ...issued, payments: [entry!.details] });
  assert.equal(credited.payments[0]!.receipt, "WHT-2026-0002");
  const summary = salesSummary(credited, today);
  assert.equal(summary.outstandingKobo, "0");
  assert.equal(summary.receivedKobo, "0");
  assert.equal(summary.whtWithheldKobo, "752");
  assert.throws(
    () =>
      planSalesChange(
        credited,
        { operation: "link_document", expectedRevision: 1, id: entry!.id, documentId: randomUUID() },
        today,
      ),
    /cannot have a payment receipt/,
  );
  const [reversed] = planSalesChange(
    credited,
    { operation: "reverse", expectedRevision: 1, id: entry!.id, reason: "Correction" },
    today,
  );
  const corrected = GetSalesBookResponse.parse({ ...issued, payments: [reversed!.details] });
  assert.equal(salesSummary(corrected, today).outstandingKobo, "752");
  assert.equal(salesSummary(corrected, today).receivedKobo, "0");
});

test("B2B payments with paymentMethod and WHT withheld settle invoices cleanly alongside supplier expenses", () => {
  const supplierId = randomUUID();
  const baseBook = GetSalesBookResponse.parse({
    ...book,
    contacts: [
      ...book.contacts,
      {
        id: supplierId,
        name: "Synthetic Flour Mill",
        contact: "",
        address: "",
        archived: false,
        contactType: "supplier",
      },
    ],
    expenses: [],
  });
  const [invWrite] = planSalesChange(
    baseBook,
    {
      ...invoice,
      lines: [{ description: "Consulting", quantity: "1", unitPriceKobo: "100000" }],
      taxLabel: "VAT",
      taxAmountKobo: "7500",
      issueDate: "2026-02-01",
      dueDate: "2026-02-20",
    },
    today,
  );
  const issued = GetSalesBookResponse.parse({
    ...baseBook,
    sales: [{ ...invWrite!.details, status: "sent" }],
  });

  // Customer pays ₦975.00 cash + deducts ₦100.00 WHT = ₦1,075.00 settled
  const [payWrite] = planSalesChange(
    issued,
    {
      operation: "payment",
      expectedRevision: 1,
      id: invWrite!.id,
      amountKobo: "97500",
      whtWithheldKobo: "10000",
      whtCreditRef: "WHT-2026-884",
      paymentMethod: "transfer",
      paidOn: "2026-02-05",
      reference: "NIP-00921",
    },
    today,
  );
  const paidBook = GetSalesBookResponse.parse({ ...issued, payments: [payWrite!.details] });
  assert.equal(paidBook.payments[0]!.balanceAfterKobo, "0");
  assert.equal(paidBook.payments[0]!.paymentMethod, "transfer");
  assert.equal(paidBook.payments[0]!.whtWithheldKobo, "10000");
  assert.equal(paidBook.payments[0]!.whtCreditRef, "WHT-2026-884");

  // Reject WHT credit ref without WHT amount
  assert.throws(
    () =>
      planSalesChange(
        issued,
        {
          operation: "payment",
          expectedRevision: 1,
          id: invWrite!.id,
          amountKobo: "50000",
          whtCreditRef: "WHT-ORPHAN",
          paidOn: "2026-02-05",
          reference: "NIP-00922",
        },
        today,
      ),
    /withholding tax/,
  );

  // Add and void supplier expense
  const [expWrite] = planSalesChange(
    paidBook,
    {
      operation: "add_expense",
      expectedRevision: 1,
      vendorId: supplierId,
      expenseCategory: "inventory",
      expenseDate: "2026-02-06",
      amountKobo: "40000",
      taxAmountKobo: "3000",
      notes: "50kg bags",
    },
    today,
  );
  const withExpense = GetSalesBookResponse.parse({ ...paidBook, expenses: [expWrite!.details] });
  assert.equal(withExpense.expenses![0]!.reference, "EXP-2026-0001");
  assert.equal(withExpense.expenses![0]!.vendorName, "Synthetic Flour Mill");
  assert.equal(withExpense.expenses![0]!.totalKobo, "43000");

  const summary = salesSummary(withExpense, today, "2026-02");
  assert.equal(summary.outstandingKobo, "0");
  assert.equal(summary.receivedKobo, "97500");
  assert.equal(summary.whtWithheldKobo, "10000");
  assert.equal(summary.taxCollectedKobo, "7500");
  assert.equal(summary.expensesKobo, "43000");
  assert.equal(summary.expenseCount, 1);

  const [voidExp] = planSalesChange(
    withExpense,
    { operation: "void_expense", expectedRevision: 1, id: expWrite!.id, reason: "Duplicate bill" },
    today,
  );
  const voidedExpenseBook = GetSalesBookResponse.parse({ ...paidBook, expenses: [voidExp!.details] });
  const afterVoid = salesSummary(voidedExpenseBook, today, "2026-02");
  assert.equal(afterVoid.expensesKobo, "0");
  assert.equal(afterVoid.expenseCount, 0);
});

test("extended stationery identity fields, item default units, and branded customer statement PDF render cleanly", async () => {
  const [itemWrite] = planSalesChange(
    book,
    {
      operation: "save_item",
      expectedRevision: 1,
      itemType: "service",
      name: "Advisory hour",
      unitPriceKobo: "2500000",
      defaultUnit: "hour",
    },
    today,
  );
  const [otherItemWrite] = planSalesChange(
    book,
    {
      operation: "save_item",
      expectedRevision: 1,
      itemType: "product",
      name: "Cement bags",
      unitPriceKobo: "950000",
      defaultUnit: "other",
      defaultOtherUnit: "50kg bag",
    },
    today,
  );
  assert.throws(
    () =>
      planSalesChange(
        book,
        {
          operation: "save_item",
          expectedRevision: 1,
          itemType: "product",
          name: "Missing custom unit",
          unitPriceKobo: "100",
          defaultUnit: "other",
        },
        today,
      ),
    /custom unit/,
  );

  const [brandWrite] = planSalesChange(
    book,
    {
      operation: "stationery",
      expectedRevision: 1,
      stationery: {
        layout: "band",
        colour: "navy",
        heading: "  Abena Foods Ltd  ",
        address: "  14 Broad St, Lagos  ",
        phone: "  0803 000 0000 ",
        email: " billing@abena.example ",
        registrationNumber: " RC-123456 ",
        taxId: " 12345678-0001 ",
        bankInstructions: " First Bank · 0123456789 ",
        signatory: " A. Okafor ",
        logoRgb: "",
      },
    },
    today,
  );
  const [invWrite] = planSalesChange(book, invoice, today);
  const issuedBook = GetSalesBookResponse.parse({
    ...book,
    items: [itemWrite!.details, otherItemWrite!.details],
    sales: [{ ...invWrite!.details, status: "sent" }],
    stationery: brandWrite!.details,
  });
  assert.equal(issuedBook.items[0]!.defaultUnit, "hour");
  assert.equal(issuedBook.items[1]!.defaultOtherUnit, "50kg bag");
  assert.equal(issuedBook.stationery!.registrationNumber, "RC-123456");

  const [payWrite] = planSalesChange(
    issuedBook,
    {
      operation: "payment",
      expectedRevision: 1,
      id: invWrite!.id,
      amountKobo: "500",
      whtWithheldKobo: "100",
      whtCreditRef: "WHT-55",
      paidOn: "2026-02-05",
      reference: "NIP-10",
    },
    today,
  );
  const settledBook = GetSalesBookResponse.parse({ ...issuedBook, payments: [payWrite!.details] });
  const model = buildCustomerStatementDocument(
    settledBook,
    "Abena Foods Ltd",
    { customerId: contactId, from: "2026-01-01", until: today },
    today,
  );
  assert.equal(model.filename, "statement-synthetic-bakery-2026-02-11.pdf");
  assert.equal(model.content.formatting.stationery?.signatory, "");
  assert.equal(model.content.fields.notes, "");
  assert.ok(JSON.stringify(model.content.blocks).includes("WHT credit WHT-55"));
  assert.ok(JSON.stringify(model.content.blocks).includes("First Bank"));
  assert.equal(model.content.blocks.at(-1)?.id, "statement-disclaimer");
  assert.ok(model.content.blocks.some((b) => b.id === "statement-summary" && b.type === "table"));
  const pdf = await renderDocument(
    { title: model.title, content: model.content },
    "pdf",
    1,
    "customer_statement",
  );
  assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
  assert.ok(pdf.length > 5000);
});
