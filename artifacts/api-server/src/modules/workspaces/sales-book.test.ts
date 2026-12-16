import { strict as assert } from "node:assert";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { GetSalesBookResponse } from "@workspace/api-zod";
import { salesSummary, validLogoPixels } from "@workspace/valo-core/sales";
import { planSalesChange } from "./sales-book";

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
