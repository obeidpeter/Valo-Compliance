import { pool } from "@workspace/db";
import type { PageTimingReport } from "@workspace/api-zod";
import { allows } from "../../platform/profile-capabilities";
import { setting } from "../../platform/settings";

/**
 * NFR-002 (docs/architecture/page-timing.md): what a public page's own script reports of the visit that
 * opened it, counted by the day in UTC, the page, the device, the measure and a bucket of fixed bounds.
 * Nothing about a single visit is kept: not its address, its time or its values. The counts are added to
 * the database once a minute, as the request counts are (request-counts.ts), so the counts of every
 * process add up there.
 */
export const PAGE_TIMING_MEASURES = ["lcp", "inp", "cls"] as const;
export type PageTimingMeasure = (typeof PAGE_TIMING_MEASURES)[number];

/**
 * Each measure's bounds, in milliseconds for LCP and INP. The targets (NFR-002: LCP 2.5 s, INP 200 ms,
 * CLS 0.1) are bounds, so whether a 75th percentile meets one is read exactly from the buckets. A value
 * falls in the first bucket whose bound it does not exceed; above the last bound, in one bucket more.
 */
export const PAGE_TIMING_BOUNDS = {
  lcp: [1000, 1500, 2000, 2500, 3000, 4000, 6000, 10000],
  inp: [50, 100, 150, 200, 300, 500, 1000],
  cls: [0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.5],
} as const satisfies Record<PageTimingMeasure, readonly number[]>;
export const PAGE_TIMING_TARGETS = { lcp: 2500, inp: 200, cls: 0.1 } as const satisfies Record<
  PageTimingMeasure,
  number
>;
/** The fewest visits for a page and device from which the report concludes anything (the owner's point 2). */
export const PAGE_TIMING_MINIMUM_VISITS = 200;
/** Days older than this are removed, at most once an hour (the owner's point 3). */
export const PAGE_TIMINGS_KEPT_DAYS = 400;
/** At most this many days' counts wait for the database; an older day's are dropped, and counted. */
export const UNWRITTEN_DAYS_KEPT = 2;

const MINUTE_MS = 60_000;

/** Whether this process counts page timings: its profile allows them, and VALO_PAGE_TIMING is on. */
export const pageTimingsOn = () => allows("page-timings") && setting("VALO_PAGE_TIMING") === "on";

/** The bucket a measure's value falls in. */
export function pageTimingBucket(measure: PageTimingMeasure, value: number) {
  const bounds: readonly number[] = PAGE_TIMING_BOUNDS[measure];
  const index = bounds.findIndex((bound) => value <= bound);
  return index === -1 ? bounds.length : index;
}

/** A report as the contract's schema reads it: its page, its device and the measures it holds. */
export type PageTimingInput = Pick<PageTimingReport, "page" | "device"> & {
  [M in PageTimingMeasure]?: number | undefined;
};

export type PageTimingRow = {
  /** The day in UTC, as YYYY-MM-DD. */
  day: string;
  page: PageTimingReport["page"];
  device: PageTimingReport["device"];
  measure: PageTimingMeasure;
  bucket: number;
  visits: number;
};

const SEPARATOR = "\u0000";
const keyOf = (row: Omit<PageTimingRow, "visits">) =>
  [row.day, row.page, row.device, row.measure, String(row.bucket)].join(SEPARATOR);

/** One process's counts, by day, page, device, measure and bucket, until they are written. */
export class PageTimingCounts {
  private readonly counts = new Map<string, PageTimingRow>();
  /** Counts dropped because the database could not take them for more than a day. */
  dropped = 0;

  /** Counts each measure the report holds, on the UTC day of `at`. Returns how many it counted. */
  count(report: PageTimingInput, at = Date.now()) {
    const day = new Date(at).toISOString().slice(0, 10);
    let counted = 0;
    for (const measure of PAGE_TIMING_MEASURES) {
      const value = report[measure];
      if (value === undefined) continue;
      this.add({
        day,
        page: report.page,
        device: report.device,
        measure,
        bucket: pageTimingBucket(measure, value),
        visits: 1,
      });
      counted++;
    }
    this.keepDays();
    return counted;
  }

  /** Takes every count held. */
  take() {
    const taken = [...this.counts.values()];
    this.counts.clear();
    return taken;
  }

  /** Puts back counts the database could not take, keeping at most two days of them. */
  restore(taken: PageTimingRow[]) {
    for (const row of taken) this.add(row);
    this.keepDays();
  }

  /** How many rows wait to be written. */
  get waiting() {
    return this.counts.size;
  }

  private add(row: PageTimingRow) {
    const key = keyOf(row);
    const held = this.counts.get(key);
    if (held) held.visits += row.visits;
    else this.counts.set(key, { ...row });
  }

  /** With no writer taking them, the oldest days go, so the counts never outgrow two days. */
  private keepDays() {
    const days = [...new Set([...this.counts.values()].map((row) => row.day))].sort();
    const gone = new Set(days.slice(0, Math.max(0, days.length - UNWRITTEN_DAYS_KEPT)));
    if (gone.size === 0) return;
    for (const [key, row] of this.counts)
      if (gone.has(row.day)) {
        this.counts.delete(key);
        this.dropped += row.visits;
      }
  }
}

/** This process's counts, which the reports it is sent add to. */
export const pageTimingCounts = new PageTimingCounts();

type Query = (text: string, values: unknown[]) => Promise<unknown>;
const defaultQuery: Query = (text, values) => pool.query(text, values);

/**
 * Adds rows to the database in one statement, outside any transaction: a row another process wrote too
 * is added to, never replaced.
 */
export async function writePageTimingRows(taken: PageTimingRow[], query: Query = defaultQuery) {
  if (taken.length === 0) return;
  const values = taken.flatMap((row) => [row.day, row.page, row.device, row.measure, row.bucket, row.visits]);
  const rows = taken
    .map((_, row) => `(${[1, 2, 3, 4, 5, 6].map((column) => `$${row * 6 + column}`).join(",")})`)
    .join(",");
  await query(
    `INSERT INTO valo_page_timings (day, page, device, measure, bucket, visits) VALUES ${rows}
     ON CONFLICT (day, page, device, measure, bucket)
     DO UPDATE SET visits = valo_page_timings.visits + excluded.visits`,
    values,
  );
}

function pgErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const e = error as { code?: unknown; cause?: unknown };
  if (typeof e.code === "string") return e.code;
  if (e.cause && typeof e.cause === "object" && typeof (e.cause as { code?: unknown }).code === "string")
    return (e.cause as { code: string }).code;
  return undefined;
}

/**
 * Writes every count held, and never throws. When a write fails, its counts wait for the next one. When
 * the database's check refuses it (23514), each row is tried on its own: a row the check refuses is
 * dropped, and one that fails for another reason waits for the next write.
 */
export async function writePageTimingCounts(options: { counts?: PageTimingCounts; query?: Query } = {}) {
  const counts = options.counts ?? pageTimingCounts;
  const taken = counts.take();
  try {
    await writePageTimingRows(taken, options.query);
    return { written: taken.length, waiting: counts.waiting, dropped: counts.dropped } as const;
  } catch (error) {
    // A permanent check violation (23514) on one row must never poison unrelated valid pages
    // for 48 hours; retry row-by-row and drop only permanently rejected rows.
    if (pgErrorCode(error) === "23514" && taken.length > 0) {
      let written = 0;
      const retryable: PageTimingRow[] = [];
      for (const row of taken) {
        try {
          await writePageTimingRows([row], options.query);
          written++;
        } catch (rowError) {
          if (pgErrorCode(rowError) !== "23514") retryable.push(row);
        }
      }
      if (retryable.length) counts.restore(retryable);
      return { written, waiting: counts.waiting, dropped: counts.dropped, error } as const;
    }
    counts.restore(taken);
    return { written: 0, waiting: counts.waiting, dropped: counts.dropped, error } as const;
  }
}

/** Removes days older than 400. */
export async function removeOldPageTimings(query: Query = defaultQuery) {
  await query(`DELETE FROM valo_page_timings WHERE day < (now() AT TIME ZONE 'UTC')::date - $1::int`, [
    PAGE_TIMINGS_KEPT_DAYS,
  ]);
}

type Log = { warn(fields: object): void; info(fields: object): void };

/**
 * Writes this process's counts once a minute, and removes old days at most once an hour. The timer never
 * keeps the process alive, and a write still under way skips the next turn. A failing write is logged
 * once, by the error's class and code, until a write succeeds again. `stop` writes what is left as the
 * process stops.
 */
export function startPageTimingWriter(
  log: Log,
  counts: PageTimingCounts = pageTimingCounts,
  query: Query = defaultQuery,
) {
  let failing = false,
    running: Promise<void> | null = null,
    removedAt = 0;
  const turn = () =>
    (running ??= (async () => {
      const result = await writePageTimingCounts({ counts, query });
      if ("error" in result) {
        if (!failing)
          log.warn({
            event: "operations.page_timings_unwritten",
            waiting: result.waiting,
            err: result.error,
          });
        failing = true;
      } else if (failing) {
        failing = false;
        log.info({ event: "operations.page_timings_written", dropped: result.dropped });
      }
      const hadActivity = !("error" in result) && result.written > 0;
      if ((removedAt === 0 || hadActivity) && Date.now() - removedAt >= 3_600_000) {
        removedAt = Date.now();
        await removeOldPageTimings(query).catch((error: unknown) =>
          log.warn({ event: "operations.page_timings_not_removed", err: error }),
        );
      }
    })().finally(() => {
      running = null;
    }));
  const timer = setInterval(() => void turn(), MINUTE_MS);
  timer.unref();
  return async function stop() {
    clearInterval(timer);
    await running;
    await turn();
  };
}

/** One measure of one page and device over the days reported. */
export type MeasureSummary = {
  visits: number;
  /** The bucket the 75th percentile falls in, by nearest rank: above `from`, at most `to` (null: above the
   * last bound). Null with no visit. */
  p75: { from: number; to: number | null } | null;
  /** Whether that bucket is within the target. Null when the visits are fewer than the minimum. */
  withinTarget: boolean | null;
};

export type PageTimingSummary = {
  page: PageTimingRow["page"];
  device: PageTimingRow["device"];
  enough: boolean;
} & Record<PageTimingMeasure, MeasureSummary>;

/**
 * The report's figures from the counts of the days asked for: for each page and device, each measure's
 * visits, the bucket of its 75th percentile and, with at least the minimum of visits, whether that is
 * within the target. A page and device with fewer visits than the minimum in each measure draw no
 * conclusion; the visits are always given, as NFR-002 asks.
 */
export function summarisePageTimings(
  rows: readonly Omit<PageTimingRow, "day">[],
  minimum = PAGE_TIMING_MINIMUM_VISITS,
): PageTimingSummary[] {
  const groups = new Map<string, Omit<PageTimingRow, "day">[]>();
  for (const row of rows) {
    const key = `${row.page}${SEPARATOR}${row.device}`;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return [...groups.values()]
    .map((group) => {
      const { page, device } = group[0]!;
      const measures = Object.fromEntries(
        PAGE_TIMING_MEASURES.map((measure) => [
          measure,
          summariseMeasure(
            measure,
            group.filter((row) => row.measure === measure),
            minimum,
          ),
        ]),
      ) as Record<PageTimingMeasure, MeasureSummary>;
      return {
        page,
        device,
        enough: PAGE_TIMING_MEASURES.some((measure) => measures[measure].visits >= minimum),
        ...measures,
      };
    })
    .sort((a, b) => a.page.localeCompare(b.page) || a.device.localeCompare(b.device));
}

function summariseMeasure(
  measure: PageTimingMeasure,
  rows: readonly Omit<PageTimingRow, "day">[],
  minimum: number,
): MeasureSummary {
  const bounds: readonly number[] = PAGE_TIMING_BOUNDS[measure];
  const byBucket = Array.from({ length: bounds.length + 1 }, () => 0);
  for (const row of rows) byBucket[row.bucket] = (byBucket[row.bucket] ?? 0) + row.visits;
  const visits = byBucket.reduce((sum, n) => sum + n, 0);
  if (visits === 0) return { visits, p75: null, withinTarget: null };
  const rank = Math.ceil(0.75 * visits);
  let seen = 0,
    bucket = 0;
  for (; bucket < byBucket.length; bucket++) {
    seen += byBucket[bucket]!;
    if (seen >= rank) break;
  }
  const to = bucket < bounds.length ? bounds[bucket]! : null;
  return {
    visits,
    p75: { from: bucket === 0 ? 0 : bounds[bucket - 1]!, to },
    withinTarget: visits < minimum ? null : to !== null && to <= PAGE_TIMING_TARGETS[measure],
  };
}

/** The days a report covers by default: the 28 to yesterday, in UTC. */
export function defaultReportDays(now = Date.now()) {
  const day = (offset: number) => new Date(now - offset * 86_400_000).toISOString().slice(0, 10);
  return { from: day(28), to: day(1) };
}

/**
 * The report for the days from `from` to `to`, each YYYY-MM-DD in UTC and both counted: the days, the
 * minimum of visits it concludes from, the targets, and the figures for each page and device. It reads
 * the counts and changes nothing.
 */
export async function pageTimingReport(
  days: { from: string; to: string },
  query: (text: string, values: unknown[]) => Promise<{ rows: unknown[] }> = (text, values) =>
    pool.query(text, values),
) {
  const { rows } = await query(
    `SELECT page, device, measure, bucket, sum(visits)::int AS visits FROM valo_page_timings
     WHERE day BETWEEN $1::date AND $2::date GROUP BY page, device, measure, bucket`,
    [days.from, days.to],
  );
  return {
    from: days.from,
    to: days.to,
    minimumVisits: PAGE_TIMING_MINIMUM_VISITS,
    targets: PAGE_TIMING_TARGETS,
    pages: summarisePageTimings(rows as Omit<PageTimingRow, "day">[]),
  };
}
