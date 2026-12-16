import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { pool } from "@workspace/db";
import app from "../../app";
import {
  pageTimingCounts,
  pageTimingReport,
  removeOldPageTimings,
  writePageTimingCounts,
} from "./page-timings";

/**
 * Page timing over real HTTP (docs/architecture/page-timing.md; NFR-002): the real application and
 * database, with synthetic reports a test sends as a public page's script would. No browser, real visit
 * or provider is involved.
 */
test(
  "page timing reports: refused and counted nowhere while page timing is off; once on, only a page's own report is counted, within its limits, by bucket, added to the database's daily counts, and the old days are removed; the report gives each 75th percentile's bucket with its visits",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only", timeout: 120000 },
  async () => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.equal(Boolean(process.env.REPLIT_DEPLOYMENT), false);
    for (const name of [
      "VALO_TRUSTED_ORIGIN",
      "VALO_PAGE_TIMING",
      "VALO_LIMIT_PAGE_TIMING",
      "CLERK_SECRET_KEY",
    ])
      assert.equal(Boolean(process.env[name]), false, `must not replace a configured ${name}`);
    // The identity middleware's signed-out path needs valid-looking configuration, and no session or
    // provider request. These values cannot authenticate anyone.
    process.env.CLERK_SECRET_KEY = "sk_test_" + "synthetic_configuration_not_a_real_key";
    process.env.CLERK_PUBLISHABLE_KEY =
      "pk_test_" + Buffer.from("synthetic.clerk.accounts.dev$").toString("base64");
    process.env.CLERK_TELEMETRY_DISABLED = "true";
    const site = "https://valo.synthetic.invalid";
    process.env.VALO_TRUSTED_ORIGIN = site;
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      fetch(base + "/api/public/page-timing", {
        method: "POST",
        headers: { "content-type": "application/json", origin: site, ...headers },
        body: JSON.stringify(body),
      });
    const today = new Date().toISOString().slice(0, 10);
    const counted = async () =>
      (
        await pool.query(
          "SELECT page, device, measure, bucket, visits FROM valo_page_timings ORDER BY page, measure, bucket",
        )
      ).rows;
    try {
      await pool.query("DELETE FROM valo_page_timings");
      pageTimingCounts.take();

      // Off: a page's own report is answered 404, and another site's is refused as every change is
      // (SEC-003); nothing is counted.
      const off = await post({ page: "/", device: "phone", lcp: 1200 });
      assert.equal(off.status, 404);
      const offElsewhere = await post(
        { page: "/", device: "phone", lcp: 1200 },
        { origin: "https://elsewhere.invalid" },
      );
      assert.equal(offElsewhere.status, 403);
      assert.equal(((await offElsewhere.json()) as { code?: string }).code, "UNTRUSTED_ORIGIN");
      assert.equal(pageTimingCounts.waiting, 0);

      process.env.VALO_PAGE_TIMING = "on";
      assert.equal((await post({ page: "/", device: "phone", lcp: 1200, inp: 80, cls: 0.02 })).status, 204);
      assert.equal((await post({ page: "/library/*", device: "computer", lcp: 3100 })).status, 204);
      // Not a page's own report: from another site, not JSON, a page or a device not in the list, a
      // value out of range, anything more than a report holds, or no measure at all.
      for (const [body, headers, status] of [
        [{ page: "/", device: "phone", lcp: 900 }, { origin: "https://elsewhere.invalid" }, 403],
        [{ page: "/library/synthetic-template-1", device: "phone", lcp: 900 }, {}, 400],
        [{ page: "/", device: "tablet", lcp: 900 }, {}, 400],
        [{ page: "/", device: "phone", lcp: -5 }, {}, 400],
        [{ page: "/", device: "phone", cls: 101 }, {}, 400],
        [{ page: "/", device: "phone", lcp: 900, visitor: "synthetic-visitor" }, {}, 400],
        [{ page: "/", device: "phone" }, {}, 400],
      ] as const) {
        const refused = await post(body, headers);
        assert.equal(refused.status, status, JSON.stringify(body));
      }
      const text = await fetch(base + "/api/public/page-timing", {
        method: "POST",
        headers: { "content-type": "text/plain", origin: site },
        body: JSON.stringify({ page: "/", device: "phone", lcp: 900 }),
      });
      assert.equal(text.status, 403, "only JSON, as Valo's pages send it");
      assert.equal(pageTimingCounts.waiting, 4, "the two reports' four measures, and nothing refused");

      // The minute's write adds the counts to the database; a second process's counts are added to them.
      assert.deepEqual(await writePageTimingCounts(), { written: 4, waiting: 0, dropped: 0 });
      pageTimingCounts.count({ page: "/", device: "phone", lcp: 1400 });
      await writePageTimingCounts();
      assert.deepEqual(await counted(), [
        { page: "/", device: "phone", measure: "cls", bucket: 1, visits: 1 },
        { page: "/", device: "phone", measure: "inp", bucket: 1, visits: 1 },
        { page: "/", device: "phone", measure: "lcp", bucket: 1, visits: 2 },
        { page: "/library/*", device: "computer", measure: "lcp", bucket: 5, visits: 1 },
      ]);
      assert.deepEqual((await pool.query("SELECT DISTINCT day::text AS day FROM valo_page_timings")).rows, [
        { day: today },
      ]);

      // One address's limit: with a ceiling of one a minute, of a few reports sent at once at most two
      // fall in a minute with room, and a refused one is counted nowhere.
      process.env.VALO_LIMIT_PAGE_TIMING = "1";
      let limited: Response | undefined,
        accepted = 0;
      for (let attempt = 0; attempt < 3 && !limited; attempt++) {
        const sentNow = await post({ page: "/terms", device: "phone", inp: 40 });
        if (sentNow.status === 429) limited = sentNow;
        else {
          assert.equal(sentNow.status, 204);
          accepted++;
        }
      }
      assert.ok(limited, "a report over the address's limit is refused");
      assert.ok(Number(limited.headers.get("retry-after")) >= 1);
      assert.match(((await limited.json()) as { error: string }).error, /Too many reports/);
      const terms = pageTimingCounts.take().filter((row) => row.page === "/terms");
      assert.equal(
        terms.reduce((sum, row) => sum + row.visits, 0),
        accepted,
        "the accepted reports are counted, and the refused one nowhere",
      );
      delete process.env.VALO_LIMIT_PAGE_TIMING;

      // Every hyphenated task landing page and new public page flushes cleanly through the DB check constraint.
      for (const taskPage of [
        "/free-invoice-template-nigeria",
        "/quotation-template-nigeria",
        "/employment-contract-nigeria",
        "/business-registration-nigeria",
        "/nafdac-preparation",
        "/glossary",
        "/updates",
      ] as const) {
        pageTimingCounts.count({ page: taskPage, device: "phone", lcp: 1500 });
      }
      assert.deepEqual(await writePageTimingCounts(), { written: 7, waiting: 0, dropped: 0 });

      // Days older than 400 are removed, and the 400th is kept.
      await pool.query(
        `INSERT INTO valo_page_timings (day, page, device, measure, bucket, visits) VALUES
           ((now() AT TIME ZONE 'UTC')::date - 401, '/help', 'phone', 'lcp', 0, 1),
           ((now() AT TIME ZONE 'UTC')::date - 400, '/help', 'phone', 'lcp', 1, 1)`,
      );
      await removeOldPageTimings();
      assert.deepEqual((await pool.query("SELECT bucket FROM valo_page_timings WHERE page = '/help'")).rows, [
        { bucket: 1 },
      ]);

      // The report reads the days asked for: 300 synthetic visits to the home page on a phone, the 225th
      // of which falls above 2,000 and at most 2,500 milliseconds.
      await pool.query("DELETE FROM valo_page_timings");
      await pool.query(
        `INSERT INTO valo_page_timings (day, page, device, measure, bucket, visits) VALUES
           ('2026-11-02', '/', 'phone', 'lcp', 0, 100), ('2026-11-03', '/', 'phone', 'lcp', 2, 100),
           ('2026-11-04', '/', 'phone', 'lcp', 3, 60), ('2026-11-05', '/', 'phone', 'lcp', 6, 40),
           ('2026-11-03', '/help', 'computer', 'inp', 2, 7), ('2026-12-01', '/', 'phone', 'lcp', 8, 500)`,
      );
      const report = await pageTimingReport({ from: "2026-11-01", to: "2026-11-30" });
      assert.deepEqual(report, {
        from: "2026-11-01",
        to: "2026-11-30",
        minimumVisits: 200,
        targets: { lcp: 2500, inp: 200, cls: 0.1 },
        pages: [
          {
            page: "/",
            device: "phone",
            enough: true,
            lcp: { visits: 300, p75: { from: 2000, to: 2500 }, withinTarget: true },
            inp: { visits: 0, p75: null, withinTarget: null },
            cls: { visits: 0, p75: null, withinTarget: null },
          },
          {
            page: "/help",
            device: "computer",
            enough: false,
            lcp: { visits: 0, p75: null, withinTarget: null },
            inp: { visits: 7, p75: { from: 100, to: 150 }, withinTarget: null },
            cls: { visits: 0, p75: null, withinTarget: null },
          },
        ],
      });
    } finally {
      delete process.env.VALO_PAGE_TIMING;
      delete process.env.VALO_LIMIT_PAGE_TIMING;
      pageTimingCounts.take();
      await pool.query("DELETE FROM valo_page_timings");
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);
