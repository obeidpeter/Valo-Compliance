import type { TestContext } from "node:test";
import type { AmendmentRecord } from "../modules/publication/guidance-amendments";

/** The records given, with every search dated the day before `now`. Nothing else of a record changes. */
export function searchedTheDayBefore(records: readonly AmendmentRecord[], now: Date): AmendmentRecord[] {
  const searchedAt = new Date(+now - 86_400_000).toISOString();
  return records.map((record) => ({
    ...record,
    searches: record.searches.map((search) => ({ ...search, searchedAt })),
  }));
}

/**
 * For a test that has to run on today's date: the repository's amendment records with every search
 * dated the day before, standing in for those records wherever the code reads them.
 *
 * An amendment record counts for 30 days from its earliest search (`guideSourceDecision`). After
 * that the repository's own records hold every source that rests on them, as they should. A test of
 * what follows that decision (a candidate kept for its reviews, a pair admitted, a release) needs
 * records that count on the day it runs. Where the database stamps its rows with the real time, such
 * a test cannot set its own clock back to a day the records cover.
 *
 * Only the date of each search is changed. The rest of each record is as written: the file it
 * describes, its commencement, each place searched and what was found there, the amending
 * instruments, what was not read, the comparisons, the open questions and the limits. So a record
 * still holds whatever it holds for any other reason (`current-amendment-records.test.ts`). No
 * search was made on the stand-in's date, and the stand-in exists only in the test's process:
 * nothing here renews a record.
 *
 * That a record past its 30 days holds its sources is shown on set dates in `guidance-release.test.ts`.
 *
 * Call it before anything else loads the records: a module that has already loaded them keeps the
 * ones it has. It needs `--experimental-test-module-mocks`, and it ends with the test `t`.
 */
export async function standInCurrentAmendmentRecords(t: TestContext, now = new Date()) {
  const address = new URL("../modules/publication/guidance-amendments.ts", import.meta.url).href;
  const real = await import("../modules/publication/guidance-amendments");
  const records: readonly AmendmentRecord[] = searchedTheDayBefore(real.guideAmendmentRecords, now);
  // The decision is the real one. It reads the stand-ins where the real one reads the repository's
  // records: when the caller names none.
  const guideSourceDecision: typeof real.guideSourceDecision = (
    passage,
    at,
    given,
    quotes,
    useJointTaxPage,
  ) => real.guideSourceDecision(passage, at, given ?? records, quotes, useJointTaxPage);
  t.mock.module(address, {
    namedExports: { ...real, guideAmendmentRecords: records, guideSourceDecision },
  });
  return records;
}
