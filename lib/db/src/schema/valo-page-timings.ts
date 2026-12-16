import { sql } from "drizzle-orm";
import { pgTable, date, text, smallint, integer, primaryKey, check } from "drizzle-orm/pg-core";

/**
 * NFR-002 (docs/architecture/page-timing.md): how many real visits' timings fell in each bucket, by the day
 * in UTC, the public page the visit opened on, the device and the measure. Each API process adds its counts
 * once a minute, so the counts of every process add up here. It holds no address, identity, time of a visit
 * or single visit's values, and no workspace's rows: the workspace scope has no access to it.
 */
export const valoPageTimings = pgTable(
  "valo_page_timings",
  {
    day: date("day", { mode: "string" }).notNull(),
    // A server-rendered page's path, or a released item's section followed by /*, never the item.
    page: text("page").notNull(),
    device: text("device", { enum: ["phone", "computer"] }).notNull(),
    measure: text("measure", { enum: ["lcp", "inp", "cls"] }).notNull(),
    // The bucket of the measure's bounds the values fell in (modules/operations/page-timings.ts).
    bucket: smallint("bucket").notNull(),
    visits: integer("visits").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.page, t.device, t.measure, t.bucket] }),
    check("valo_page_timings_page_check", sql`${t.page} ~ '^/[a-z0-9-]{0,60}(/[*])?$'`),
    check("valo_page_timings_device_check", sql`${t.device} IN ('phone', 'computer')`),
    check("valo_page_timings_measure_check", sql`${t.measure} IN ('lcp', 'inp', 'cls')`),
    check("valo_page_timings_bucket_check", sql`${t.bucket} BETWEEN 0 AND 8`),
    check("valo_page_timings_visits_check", sql`${t.visits} > 0`),
  ],
);
export type ValoPageTiming = typeof valoPageTimings.$inferSelect;
