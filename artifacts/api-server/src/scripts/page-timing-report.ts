/**
 * NFR-002's report of real visits' timings (docs/architecture/page-timing.md), run by the operator with the
 * API's own login as DATABASE_URL:
 *   page-timing-report.mjs [--from YYYY-MM-DD --to YYYY-MM-DD]
 * By default it covers the 28 days to yesterday, in UTC. For each page and device it gives each measure's
 * visits, the bucket its 75th percentile falls in, and, with at least the minimum of visits, whether that
 * is within the target. It prints the report as JSON and changes nothing. A refusal prints only its code.
 */
import { pool } from "@workspace/db";
import { defaultReportDays, pageTimingReport } from "../modules/operations";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (value: string) =>
  DAY.test(value) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);

try {
  const args = process.argv.slice(2);
  const given: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!,
      value = args[i + 1];
    if (!["--from", "--to"].includes(flag) || value === undefined || flag in given)
      throw Error("PAGE_TIMING_REPORT_USAGE");
    given[flag] = value;
  }
  const from = given["--from"],
    to = given["--to"];
  // Both days or neither; real days, the first not after the second, and at most 400 days in all.
  if ((from === undefined) !== (to === undefined)) throw Error("PAGE_TIMING_REPORT_USAGE");
  const days = from && to ? { from, to } : defaultReportDays();
  if (
    !isDay(days.from) ||
    !isDay(days.to) ||
    days.from > days.to ||
    Date.parse(days.to) - Date.parse(days.from) > 399 * 86_400_000
  )
    throw Error("PAGE_TIMING_REPORT_USAGE");
  process.stdout.write(JSON.stringify(await pageTimingReport(days), null, 2) + "\n");
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const code = (error as { code?: unknown } | null)?.code;
  // A refusal of its own names its code; a database that cannot be read, only its error's code.
  console.error(
    /^PAGE_TIMING_REPORT_[A-Z_]+$/.test(message)
      ? message
      : typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code)
        ? code
        : "PAGE_TIMING_REPORT_FAILED",
  );
  process.exitCode = 1;
} finally {
  await pool.end().catch(() => {
    // The pool may never have connected; the report, or its refusal, is already written.
  });
}
