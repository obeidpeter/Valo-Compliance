import test from "node:test";
import assert from "node:assert/strict";
import { includedVat, orderVat, VAT_BASIS_POINTS_LIMIT, vatBasisPoints, vatRateText } from "./sale-vat";

// docs/architecture/live-payments.md, slice 2b: the VAT a price includes (PAY-009).
test("the owner's VAT percentage is read in basis points, from 0 to 100 with up to two decimals, and nothing else", () => {
  for (const [given, points] of [
    ["0", 0],
    ["0.00", 0],
    ["0.01", 1],
    ["7.5", 750],
    ["7.50", 750],
    [" 7.5 ", 750],
    ["12.25", 1225],
    ["100", 10_000],
  ] as const)
    assert.equal(vatBasisPoints(given), points, given);
  assert.equal(VAT_BASIS_POINTS_LIMIT, 10_000);
  for (const refused of [
    undefined,
    "",
    "-1",
    "7.555",
    "7,5",
    "7.5%",
    "07.5",
    "1e2",
    "7.",
    ".5",
    "100.01",
    "101",
    "abc",
  ])
    assert.throws(() => vatBasisPoints(refused), /VAT the amount includes/, String(refused));
});

test("a rate is written as a percentage with no zeros after the point", () => {
  for (const [points, text] of [
    [0, "0%"],
    [5, "0.05%"],
    [50, "0.5%"],
    [750, "7.5%"],
    [755, "7.55%"],
    [1000, "10%"],
    [10_000, "100%"],
  ] as const)
    assert.equal(vatRateText(points), text, String(points));
});

test("the VAT an amount includes is worked out once in kobo, half a kobo up, and the amount without it is the rest", () => {
  // ₦1,500.00 at 7.5%: 150,000 × 750 ÷ 10,750 is 10,465.1 kobo.
  assert.deepEqual(includedVat(150_000, 750), { vatKobo: 10_465, withoutVatKobo: 139_535 });
  // At 100%, half the amount is VAT: 3 kobo makes 1.5, which goes up to 2; 1 kobo makes 0.5, which goes up to 1.
  assert.deepEqual(includedVat(3, 10_000), { vatKobo: 2, withoutVatKobo: 1 });
  assert.deepEqual(includedVat(1, 10_000), { vatKobo: 1, withoutVatKobo: 0 });
  // Just under half a kobo goes down: 2 kobo at 33.33% is 0.4999… kobo.
  assert.deepEqual(includedVat(2, 3333), { vatKobo: 0, withoutVatKobo: 2 });
  // Nought at a rate of nought, and exact for the largest price, ₦10,000,000.
  assert.deepEqual(includedVat(150_000, 0), { vatKobo: 0, withoutVatKobo: 150_000 });
  assert.deepEqual(includedVat(1_000_000_000, 750), { vatKobo: 69_767_442, withoutVatKobo: 930_232_558 });
  for (const [amount, points] of [
    [0, 750],
    [-1, 750],
    [1.5, 750],
    [150_000, -1],
    [150_000, 10_001],
    [150_000, 7.5],
  ] as const)
    assert.throws(() => includedVat(amount, points), /INVALID/, `${amount} at ${points}`);
});

test("an order's VAT is named only when its amount includes some", () => {
  assert.equal(orderVat({ amountKobo: 150_000, vatBasisPoints: 0 }), null);
  assert.deepEqual(orderVat({ amountKobo: 150_000, vatBasisPoints: 750 }), {
    basisPoints: 750,
    vatKobo: 10_465,
    withoutVatKobo: 139_535,
  });
});
