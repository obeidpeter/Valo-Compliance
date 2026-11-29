import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  refundPolicyLabel,
  refundPolicyTerms,
  refundPolicyTermsId,
  refundPolicyWordsSha256,
} from "./refund-policy";

// Valo's refund policy (docs/architecture/live-payments.md, slice 2c; PAY-008): the owner's terms for a version are
// checked before anything is read or written, and the checksum the owner confirms is of exactly those terms.
const words = "Synthetic refund policy words, as the owner approves them.";
const refused = (input: Parameters<typeof refundPolicyTerms>[0], message: RegExp, label: string) =>
  assert.throws(() => refundPolicyTerms(input), { status: 422, message }, label);

test("a version of Valo's refund policy is checked before anything is read or written: its label, its words and its start", () => {
  for (const version of ["refunds-2026-12", "r2", "refunds.v1", "a".repeat(63)])
    assert.equal(refundPolicyTerms({ version, words }).version, version);
  assert.equal(refundPolicyTerms({ version: "  refunds-2026-12 ", words }).version, "refunds-2026-12");
  // A label never names the test policy's version, nor the legacy one an old request holds, so a request's
  // version always says which policy it was asked under.
  for (const version of [
    "",
    "r",
    "Refunds-2026",
    "-refunds",
    "refunds 2026",
    "refunds_2026",
    "a".repeat(64),
    "test-refund-v1",
    "test-refunds",
    "legacy-unconfirmed",
  ])
    refused({ version, words }, /^Give the version a label of 2 to 63 small letters/, version);
  // The words are 20 to 20,000 characters, counted as characters rather than UTF-16 units, as the database
  // counts them; line breaks and tabs are kept, and no other control character is taken.
  const version = "refunds-2026-12";
  assert.equal(refundPolicyTerms({ version, words: "  " + words + "\n" }).words, words);
  const lines = "Line one of the policy.\nLine two,\twith a tab.";
  assert.equal(refundPolicyTerms({ version, words: lines }).words, lines);
  for (const taken of [
    "x".repeat(20),
    "x".repeat(20_000),
    "\u{1F600}".repeat(20),
    "\u{1F600}".repeat(15_000),
  ])
    assert.equal(refundPolicyTerms({ version, words: taken }).words, taken);
  for (const wrong of [
    "",
    "x".repeat(19),
    "\u{1F600}".repeat(19),
    "x".repeat(20_001),
    "\u{1F600}".repeat(20_001),
    ...["\u0000", "\u0007", "\u001b", "\u007f", "\u0085"].map((control) => words + control + words),
  ])
    refused({ version, words: wrong }, /^Write the refund policy's words in 20 to 20,000 characters/, wrong);
  // It starts now, unless the owner gives a time with its offset.
  assert.equal(refundPolicyTerms({ version, words }).from, "now");
  for (const from of [
    "now",
    "2026-12-01T00:00:00+01:00",
    "2026-12-01T00:00Z",
    "2026-12-01T00:00:00.250-05:00",
  ])
    assert.equal(refundPolicyTerms({ version, words, from }).from, from);
  for (const from of ["2026-12-01", "2026-12-01T00:00:00", "tomorrow", "2026-13-01T00:00:00+01:00", " now"])
    refused({ version, words, from }, /^Give the start as now, or as a time with its offset/, from);
});

test("a refund policy's label names no version of the test policy, nor the legacy one an old request holds", () => {
  for (const version of ["refunds-2026-12", "r2"]) assert.equal(refundPolicyLabel(version), true, version);
  for (const version of ["test-refund-v1", "test-anything", "legacy-unconfirmed", "R2", "x", ""])
    assert.equal(refundPolicyLabel(version), false, version);
});

test("the checksum the owner confirms changes with the label, every word and the start of a version, and the words' checksum is the SHA-256 of their UTF-8 bytes", () => {
  const terms = refundPolicyTerms({ version: "refunds-2026-12", words, from: "2026-12-01T00:00:00+01:00" });
  const id = refundPolicyTermsId(terms);
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(refundPolicyTermsId({ ...terms }), id);
  for (const changed of [
    { ...terms, version: "refunds-2026-13" },
    { ...terms, words: words.replace("owner", "Owner") },
    { ...terms, words: words + " More." },
    { ...terms, from: "2026-12-01T00:00:01+01:00" },
    { ...terms, from: "now" },
  ])
    assert.notEqual(refundPolicyTermsId(changed), id, JSON.stringify(changed));
  assert.equal(
    refundPolicyWordsSha256("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  const text = "A refund of ₦500 is paid within 5 days \u{1F600}";
  assert.equal(
    refundPolicyWordsSha256(text),
    createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex"),
  );
});
