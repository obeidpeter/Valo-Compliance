import { strict as assert } from "node:assert";
import test from "node:test";
import {
  AMENDMENT_RECORD_DAYS,
  guideAmendmentRecords,
  guideSourceDecision,
  type AmendmentRecord,
  type GuidePassage,
} from "../modules/publication";
import { searchedTheDayBefore } from "./current-amendment-records";

const DAY = 86_400_000;
// A day long after every search the repository's records describe.
const now = new Date("2027-03-01T09:00:00.000Z");

/** A passage read from the file a record describes. Its words are made up, and it names no section. */
const passageOf = (record: AmendmentRecord): GuidePassage => ({
  id: `${record.instrument}-SAMPLE`,
  text: "Made up for a test.",
  hash: "a".repeat(64),
  sections: [],
  recordedLocator: "Made up for a test",
  instrument: {
    id: record.instrument,
    kind: "act",
    url: record.url,
    rawSha256: record.rawSha256,
    title: record.title,
    issuingBody: "Made up for a test",
    retrievedAt: now.toISOString(),
    effectiveFrom: record.commencement.effectiveFrom,
  },
});

test("the stand-in for a test on today's date changes nothing of a record but the date of each search", () => {
  const standIns = searchedTheDayBefore(guideAmendmentRecords, now);
  assert.equal(standIns.length, guideAmendmentRecords.length);
  for (const [i, record] of guideAmendmentRecords.entries()) {
    const standIn = standIns[i]!;
    assert.ok(record.searches.length > 0, record.instrument);
    assert.ok(
      standIn.searches.every((search) => search.searchedAt === "2027-02-28T09:00:00.000Z"),
      record.instrument,
    );
    const datedAsWritten = standIn.searches.map((search, n) => ({
      ...search,
      searchedAt: record.searches[n]!.searchedAt,
    }));
    assert.deepEqual({ ...standIn, searches: datedAsWritten }, record, record.instrument);
  }
  // The repository's records are left as they were.
  assert.ok(guideAmendmentRecords.every((r) => r.searches.every((s) => s.searchedAt < "2027-01-01")));
});

test("a stand-in record counts for a record's 30 days, and holds whatever the repository's record holds for another reason", () => {
  const outcomes = new Set<string>();
  for (const record of guideAmendmentRecords) {
    const standIn = searchedTheDayBefore([record], now);
    const sample = passageOf(record);
    // A moment the repository's record covers: that of its latest search.
    const covered = new Date(Math.max(...record.searches.map((s) => Date.parse(s.searchedAt))));
    const asWritten = guideSourceDecision(sample, covered, [record]);
    assert.ok(!asWritten.reasons.some((r) => /days old|dated in the future/.test(r)), record.instrument);
    outcomes.add(asWritten.status);

    // On its own day the stand-in decides exactly as the record does on a day the record covers.
    assert.deepEqual(guideSourceDecision(sample, now, standIn), asWritten, record.instrument);
    // By then the repository's record has run out, and it says so.
    assert.match(guideSourceDecision(sample, now, [record]).reasons.join(" "), /more than 30 days old/);
    // The stand-in runs out in its turn, 30 days after the date it carries.
    const end = +now - DAY + AMENDMENT_RECORD_DAYS * DAY;
    assert.deepEqual(guideSourceDecision(sample, new Date(end - 1), standIn), asWritten, record.instrument);
    assert.match(
      guideSourceDecision(sample, new Date(end), standIn).reasons.join(" "),
      /more than 30 days old/,
    );
    // And it is never dated ahead of the day it stands in on.
    assert.match(
      guideSourceDecision(sample, new Date(+now - DAY - 1), standIn).reasons.join(" "),
      /dated in the future/,
    );
  }
  // The records between them approve some samples and hold others, so both outcomes were compared.
  assert.deepEqual([...outcomes].sort(), ["approved", "held"]);
});
