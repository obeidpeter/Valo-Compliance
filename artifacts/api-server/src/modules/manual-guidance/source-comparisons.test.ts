import { strict as assert } from "node:assert";
import test from "node:test";
import { manualJointTaxIdUrl, manualMinistryLabourUrl } from "@workspace/valo-core";
import {
  AMENDMENT_RECORD_DAYS,
  guideAmendmentRecords,
  guideSourceDecision,
  type GuidePassage,
} from "../publication";
import { compareManualEmployment, manualCheckedPassages } from "./source-comparisons";
import { manualGuideAmendmentRecords, reviewedManualEdition } from "./manual-amendments";

const at = new Date("2026-11-22T18:00:00Z");

test("the December review is scoped to matching editions and never clears a conflicting passage", () => {
  const originals = guideAmendmentRecords.filter((r) => r.instrument !== "NAFDAC-CAP-F33");
  assert.equal(manualGuideAmendmentRecords.length, 13);
  assert.deepEqual(
    manualGuideAmendmentRecords.map((e) => e.instrument),
    originals.map((e) => e.instrument),
  );
  for (const record of originals) {
    const renewed = reviewedManualEdition(record);
    assert.deepEqual({ ...renewed, searches: record.searches }, record);
    assert.ok(renewed.searches.length >= record.searches.length);
    assert.ok(
      renewed.searches.every(
        (s) => s.searchedAt.startsWith("2026-12-13T") && /^[a-f0-9]{64}$/.test(s.rawSha256),
      ),
    );
    for (const changed of [
      { rawSha256: "c".repeat(64) },
      { url: record.url + "/replacement" },
      { instrument: "different" },
    ])
      assert.equal(reviewedManualEdition({ ...record, ...changed }).searches.length, 0);
  }
  const employment = manualGuideAmendmentRecords.find((r) => r.instrument === "NIPC-LABOUR-ACT")!;
  assert.ok(employment.conflicts.some((issue) => issue.open));
  assert.ok(employment.notRead.length);
});

test("a renewed manual search expires at the earliest observation and leaves the other route alone", () => {
  const record = manualGuideAmendmentRecords.find((r) => r.instrument === "NAFDAC-FSAN-GDL-004-03")!;
  const sample: GuidePassage = {
    ...page,
    instrument: {
      ...page.instrument,
      kind: "regulatory_document",
      id: record.instrument,
      url: record.url,
      rawSha256: record.rawSha256,
      effectiveFrom: record.commencement.effectiveFrom,
    },
  };
  const times = record.searches.map((s) => Date.parse(s.searchedAt));
  const end = Math.min(...times) + AMENDMENT_RECORD_DAYS * 86400000;
  assert.equal(guideSourceDecision(sample, new Date(Math.max(...times) - 1), [record]).status, "held");
  assert.equal(guideSourceDecision(sample, new Date(end - 1), [record]).status, "approved");
  assert.equal(guideSourceDecision(sample, new Date(end), [record]).status, "held");
  assert.equal(guideSourceDecision(sample, new Date(end - 1)).status, "held");
});
const page: GuidePassage = {
  id: "TAXID-HOW-IT-WORKS",
  text: "Test page",
  hash: "a".repeat(64),
  sections: [],
  recordedLocator: "How Tax ID Retrieval Works",
  instrument: {
    id: "JRB-TAXID-HOW",
    url: manualJointTaxIdUrl,
    kind: "official_page",
    rawSha256: "b".repeat(64),
    title: "Test page",
    issuingBody: "Joint Revenue Board",
    retrievedAt: at.toISOString(),
    effectiveFrom: at.toISOString(),
  },
};

test("the manual tax permission is confined to one issuer, passage and address", () => {
  assert.equal(guideSourceDecision(page, at).status, "held");
  assert.equal(guideSourceDecision(page, at, undefined, undefined, true).status, "approved");
  for (const other of [
    { ...page, id: "different passage" },
    { ...page, instrument: { ...page.instrument, id: "NRS-TAXID-HOW" } },
    { ...page, instrument: { ...page.instrument, url: manualJointTaxIdUrl + "/elsewhere" } },
  ])
    assert.equal(guideSourceDecision(other, at, undefined, undefined, true).status, "held");
  const altered = {
    leadId: page.instrument.id,
    url: manualJointTaxIdUrl,
    rawChecksum: "a".repeat(64),
    checkedAt: at.toISOString(),
    text: "Different tax instructions.",
    mime: "text/html",
    retrieval: "official_url" as const,
  };
  assert.equal(manualCheckedPassages([altered])(page.id), undefined);
});

test("employment corroboration requires both editions and every cited passage", () => {
  const registered = {
    leadId: "NIPC-LABOUR-ACT",
    url: "https://m.nipc.gov.ng/assets/resources/labour-act/labour-act.pdf",
    rawChecksum: "ee8bf3aa6607d6322327b51cc882f139d3e9a3c5bff9243b360dc122daae3eb6",
    checkedAt: at.toISOString(),
    text: "Synthetic input",
    mime: "application/pdf",
    retrieval: "official_url" as const,
  };
  const ministry = {
    ...registered,
    leadId: "NELEX-LABOUR-ACT",
    url: manualMinistryLabourUrl,
    rawChecksum: "a53b7028b803a6c4a6879df5f63aee2c9abda98bef71de5210e73630bd6fd4bc",
  };
  for (const pair of [
    [registered],
    [ministry],
    [registered, ministry],
    [registered, { ...ministry, rawChecksum: "c".repeat(64) }],
  ]) {
    const evidence = compareManualEmployment("GUD-29", pair, manualCheckedPassages(pair));
    assert.ok(evidence.holds.length);
    assert.equal(evidence.records, undefined);
    assert.deepEqual(evidence.sources, []);
  }
  assert.deepEqual(
    compareManualEmployment("GUD-26", [], () => undefined),
    { sources: [], holds: [] },
  );
});
