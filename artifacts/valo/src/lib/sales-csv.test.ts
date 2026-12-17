import { test } from "node:test";
import assert from "node:assert/strict";
import type { BusinessExpense, BusinessPayment, BusinessSale } from "@workspace/api-client-react";
import { csvCell, expensesToCsv, koboDecimal, paymentsToCsv, salesToCsv, statementToCsv } from "./sales-csv";

test("csvCell neutralizes formula triggers and quotes special characters", () => {
  assert.equal(csvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(csvCell("  +SUM(A1:A2)"), "'  +SUM(A1:A2)");
  assert.equal(csvCell("-1+1"), "'-1+1");
  assert.equal(csvCell("@HYPERLINK"), "'@HYPERLINK");
  assert.equal(csvCell("\t=1+1"), "'\t=1+1");
  assert.equal(csvCell('Abena "Foods", Ltd'), '"Abena ""Foods"", Ltd"');
  assert.equal(csvCell("1075.00"), "1075.00");
});

test("koboDecimal preserves exact integer kobo precision", () => {
  assert.equal(koboDecimal("0"), "0.00");
  assert.equal(koboDecimal("752"), "7.52");
  assert.equal(koboDecimal("123456789012345678"), "1234567890123456.78");
  assert.equal(koboDecimal(-500n), "-5.00");
});

test("salesToCsv, paymentsToCsv, expensesToCsv and statementToCsv emit structured formula-safe rows", () => {
  const sale: BusinessSale = {
    id: "sale-1",
    kind: "invoice",
    reference: "INV-2026-0001",
    contactId: "c-1",
    customer: "=Evil Customer, Ltd",
    issueDate: "2026-02-01",
    dueDate: "2026-02-10",
    lines: [{ description: "Service", quantity: "1", unitPriceKobo: "100000" }],
    subtotalKobo: "100000",
    discountKobo: "10000",
    taxLabel: "VAT",
    taxAmountKobo: "6750",
    totalKobo: "96750",
    notes: "Net 10",
    status: "sent",
  };
  const payment: BusinessPayment = {
    id: "pay-1",
    invoiceId: "sale-1",
    paidOn: "2026-02-05",
    reference: "NIP-100",
    receipt: "RCT-2026-0001",
    amountKobo: "87750",
    paymentMethod: "transfer",
    whtWithheldKobo: "9000",
    whtCreditRef: "WHT-88",
    balanceAfterKobo: "0",
  };
  const expense: BusinessExpense = {
    id: "exp-1",
    date: "2026-02-06",
    vendorName: "+Vendor Co",
    category: "supplies",
    reference: "EXP-2026-0001",
    amountKobo: "25000",
    taxAmountKobo: "1875",
    totalKobo: "26875",
    note: "Paper",
  };

  const salesCsv = salesToCsv({ sales: [sale], payments: [payment] }, "2026-02-12");
  assert.match(salesCsv, /Issue Date,Type,Reference,Customer/);
  assert.match(salesCsv, /"'=Evil Customer, Ltd"/);
  assert.match(salesCsv, /,1000\.00,100\.00,VAT,67\.50,967\.50,967\.50,0\.00,Net 10,/);

  const payCsv = paymentsToCsv({ sales: [sale], payments: [payment] });
  assert.match(payCsv, /Receipt or WHT credit number/);
  const creditCsv = paymentsToCsv({
    sales: [sale],
    payments: [{ ...payment, receipt: "WHT-2026-0001", amountKobo: "0" }],
  });
  assert.match(creditCsv, /WHT-2026-0001,/);
  assert.match(creditCsv, /,,0\.00,90\.00,WHT-88,/);
  assert.doesNotMatch(creditCsv, /Bank transfer/);
  assert.match(payCsv, /Bank transfer,877\.50,90\.00,WHT-88,NIP-100,0\.00,Active/);

  const expCsv = expensesToCsv([expense]);
  assert.match(expCsv, /EXP-2026-0001,'\+Vendor Co,Supplies & materials,250\.00,18\.75,268\.75,Paper,Active/);

  const stmtCsv = statementToCsv(
    "Abena",
    "2026-02-01",
    "2026-02-12",
    0n,
    [
      { day: "2026-02-01", label: "Invoice INV-2026-0001", amount: 96750n, running: 96750n },
      { day: "2026-02-05", label: "Receipt RCT-2026-0001", amount: -87750n, running: 9000n },
      { day: "2026-02-05", label: "WHT credit WHT-88", amount: -9000n, running: 0n },
    ],
    0n,
  );
  assert.match(stmtCsv, /Invoice INV-2026-0001,967\.50,,967\.50/);
  assert.match(stmtCsv, /WHT credit WHT-88,,90\.00,0\.00/);
});
