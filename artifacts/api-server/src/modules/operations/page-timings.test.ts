import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ReportPageTimingBody } from "@workspace/api-zod";
import type { PageTimingRow } from "./page-timings";

// The counts need no database; the module only names one, which a unit run never opens.
process.env.DATABASE_URL ??= "postgresql://unused@localhost/unused";
const {
  PAGE_TIMING_BOUNDS,
  PAGE_TIMING_TARGETS,
  PageTimingCounts,
  pageTimingBucket,
  pageTimingsOn,
  summarisePageTimings,
  writePageTimingCounts,
  writePageTimingRows,
} = await import("./page-timings");

const DAY = Date.UTC(2026, 11, 3, 23, 59, 59);

test("page timings are counted only where the profile allows them and VALO_PAGE_TIMING is on", () => {
  const names = ["NODE_ENV", "VALO_ENVIRONMENT", "REPLIT_DEPLOYMENT", "VALO_PAGE_TIMING"] as const;
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    for (const [env, on] of [
      [{ NODE_ENV: "development", VALO_PAGE_TIMING: "on" }, true],
      [{ NODE_ENV: "development" }, false],
      [{ NODE_ENV: "development", VALO_PAGE_TIMING: "yes" }, false],
      [{ NODE_ENV: "production", VALO_ENVIRONMENT: "staging", VALO_PAGE_TIMING: "on" }, false],
      [{ NODE_ENV: "production", VALO_PAGE_TIMING: "on" }, false],
      [{ NODE_ENV: "development", REPLIT_DEPLOYMENT: "1", VALO_PAGE_TIMING: "on" }, false],
    ] as const) {
      for (const name of names) delete process.env[name];
      Object.assign(process.env, env);
      assert.equal(pageTimingsOn(), on, JSON.stringify(env));
    }
  } finally {
    for (const name of names)
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
  }
});

test("each measure's value falls in the first bucket whose bound it does not exceed, and each target is a bound", () => {
  for (const [measure, bounds] of Object.entries(PAGE_TIMING_BOUNDS) as [
    keyof typeof PAGE_TIMING_BOUNDS,
    readonly number[],
  ][]) {
    assert.ok(bounds.includes(PAGE_TIMING_TARGETS[measure]), `${measure}'s target is a bound`);
    assert.equal(pageTimingBucket(measure, 0), 0);
    bounds.forEach((bound, index) => {
      assert.equal(pageTimingBucket(measure, bound), index, `${measure} ${bound} is in bucket ${index}`);
      assert.equal(pageTimingBucket(measure, bound * 1.0001), index + 1);
    });
    assert.equal(pageTimingBucket(measure, bounds.at(-1)! * 100), bounds.length);
  }
  assert.equal(pageTimingBucket("lcp", 2500), 3);
  assert.equal(pageTimingBucket("lcp", 2501), 4);
  assert.equal(pageTimingBucket("inp", 200), 3);
  assert.equal(pageTimingBucket("cls", 0.1), 3);
});

test("a report counts each measure it holds once, in its page's, device's and UTC day's buckets, and keeps nothing else of the visit", () => {
  const counts = new PageTimingCounts();
  assert.equal(counts.count({ page: "/pricing", device: "phone", lcp: 1800, inp: 64, cls: 0.02 }, DAY), 3);
  assert.equal(counts.count({ page: "/pricing", device: "phone", lcp: 1900 }, DAY), 1);
  assert.equal(counts.count({ page: "/library/*", device: "computer", inp: 400 }, DAY + 1000), 1);
  const rows = counts.take();
  assert.deepEqual(
    rows.sort((a, b) => `${a.page}${a.measure}`.localeCompare(`${b.page}${b.measure}`)),
    [
      { day: "2026-12-04", page: "/library/*", device: "computer", measure: "inp", bucket: 5, visits: 1 },
      { day: "2026-12-03", page: "/pricing", device: "phone", measure: "cls", bucket: 1, visits: 1 },
      { day: "2026-12-03", page: "/pricing", device: "phone", measure: "inp", bucket: 1, visits: 1 },
      { day: "2026-12-03", page: "/pricing", device: "phone", measure: "lcp", bucket: 2, visits: 2 },
    ],
  );
  assert.equal(counts.waiting, 0, "taking empties the counts");
});

test("counts the database could not take are put back and added to, and no more than two days of them are held", () => {
  const counts = new PageTimingCounts();
  counts.count({ page: "/", device: "phone", lcp: 900 }, DAY);
  const taken = counts.take();
  counts.count({ page: "/", device: "phone", lcp: 950 }, DAY);
  counts.restore(taken);
  assert.deepEqual(counts.take(), [
    { day: "2026-12-03", page: "/", device: "phone", measure: "lcp", bucket: 0, visits: 2 },
  ]);
  counts.count({ page: "/", device: "phone", lcp: 900 }, DAY - 86_400_000);
  counts.count({ page: "/", device: "phone", lcp: 900, inp: 10 }, DAY);
  counts.count({ page: "/", device: "phone", lcp: 900 }, DAY + 86_400_000);
  assert.equal(counts.dropped, 1, "the oldest day's one count went");
  assert.deepEqual([...new Set(counts.take().map((row) => row.day))].sort(), ["2026-12-03", "2026-12-04"]);
});

test("the counts are added to the database's in one statement, and kept when the database cannot be reached", async () => {
  const calls: { text: string; values: unknown[] }[] = [];
  const rows: PageTimingRow[] = [
    { day: "2026-12-03", page: "/", device: "phone", measure: "lcp", bucket: 2, visits: 3 },
    { day: "2026-12-03", page: "/help", device: "computer", measure: "cls", bucket: 0, visits: 1 },
  ];
  await writePageTimingRows(rows, async (text, values) => void calls.push({ text, values }));
  assert.equal(calls.length, 1);
  assert.match(
    calls[0]!.text,
    /INSERT INTO valo_page_timings \(day, page, device, measure, bucket, visits\)/,
  );
  assert.match(calls[0]!.text, /VALUES \(\$1,\$2,\$3,\$4,\$5,\$6\),\(\$7,\$8,\$9,\$10,\$11,\$12\)/);
  assert.match(calls[0]!.text, /DO UPDATE SET visits = valo_page_timings\.visits \+ excluded\.visits/);
  assert.deepEqual(calls[0]!.values, [
    "2026-12-03",
    "/",
    "phone",
    "lcp",
    2,
    3,
    "2026-12-03",
    "/help",
    "computer",
    "cls",
    0,
    1,
  ]);
  await writePageTimingRows([], async () => assert.fail("nothing to write asks nothing"));

  const counts = new PageTimingCounts();
  counts.count({ page: "/", device: "phone", lcp: 900 }, DAY);
  const failed = await writePageTimingCounts({
    counts,
    query: async () => {
      throw Object.assign(new Error("connection refused"), { code: "ECONNREFUSED" });
    },
  });
  assert.ok("error" in failed);
  assert.equal(counts.waiting, 1, "the count waits for the next write");
  const written = await writePageTimingCounts({ counts, query: async () => undefined });
  assert.deepEqual(written, { written: 1, waiting: 0, dropped: 0 });
});

const rows = (measure: PageTimingRow["measure"], perBucket: number[]) =>
  perBucket.map((visits, bucket) => ({
    page: "/" as const,
    device: "phone" as const,
    measure,
    bucket,
    visits,
  }));

test("the report gives each measure's 75th percentile as a bucket by nearest rank, and whether it is within the target only with enough visits", () => {
  const [summary] = summarisePageTimings(
    [
      // LCP: 300 visits; the 225th is in the bucket above 2,000 and at most 2,500 ms.
      ...rows("lcp", [100, 50, 50, 50, 50]),
      // INP: 300 visits; the 225th is above 200 ms.
      ...rows("inp", [0, 100, 100, 0, 100]),
      // CLS: 10 visits, fewer than the minimum.
      ...rows("cls", [10]),
    ],
    200,
  );
  assert.deepEqual(summary, {
    page: "/",
    device: "phone",
    enough: true,
    lcp: { visits: 300, p75: { from: 2000, to: 2500 }, withinTarget: true },
    inp: { visits: 300, p75: { from: 200, to: 300 }, withinTarget: false },
    cls: { visits: 10, p75: { from: 0, to: 0.01 }, withinTarget: null },
  });

  const [beyond] = summarisePageTimings(rows("lcp", [0, 0, 0, 0, 0, 0, 0, 0, 250]));
  assert.deepEqual(beyond!.lcp, { visits: 250, p75: { from: 10000, to: null }, withinTarget: false });
  assert.deepEqual(beyond!.inp, { visits: 0, p75: null, withinTarget: null });

  const [few] = summarisePageTimings(rows("lcp", [199]));
  assert.equal(few!.enough, false);
  assert.equal(few!.lcp.withinTarget, null, "no conclusion from 199 visits");
  assert.deepEqual(summarisePageTimings([]), []);
});

test("a report may name only the pages the web server renders, and a released item's page by its section, as the web app's list has them", async () => {
  const { SERVER_PAGES } = (await import(
    pathToFileURL(resolve(import.meta.dirname, "../../../../valo/src/lib/server-pages.ts")).href
  )) as { SERVER_PAGES: readonly string[] };
  assert.deepEqual(ReportPageTimingBody.shape.page.options, [
    ...SERVER_PAGES,
    "/library/*",
    "/resources/*",
    "/industries/*",
  ]);
  assert.ok(ReportPageTimingBody.safeParse({ page: "/", device: "phone", lcp: 1200 }).success);
  for (const refused of [
    { page: "/library/a-template", device: "phone", lcp: 1200 },
    { page: "/", device: "tablet", lcp: 1200 },
    { page: "/", device: "phone", lcp: -1 },
    { page: "/", device: "phone", cls: 101 },
  ])
    assert.ok(!ReportPageTimingBody.safeParse(refused).success, JSON.stringify(refused));
});
