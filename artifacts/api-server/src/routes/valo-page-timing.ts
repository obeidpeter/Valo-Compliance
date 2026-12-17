import { Router } from "express";
import { ReportPageTimingBody } from "@workspace/api-zod";
import { sameOriginMutation } from "../middlewares/valo-identity";
import { consumeQuota, quotaSubjectHash } from "../lib/valo-quota";
import { clientAddress } from "../platform/valo-proxy-boundary";
import { pageTimingCounts, pageTimingsOn } from "../modules/operations";
import { setting } from "../platform/settings";
import { ValoProblem } from "../platform/valo-problem";

/**
 * NFR-002 (docs/architecture/page-timing.md): a public page's own script reports the timings of the visit
 * that opened it, once. Nobody signs in, and nothing about the visit is kept: each measure adds one to its
 * bucket in this process's counts, which the writer adds to the database once a minute.
 *
 * A report is sent as Valo's own pages send a change: the same-origin check comes first, so another site's
 * page is refused, and counted as denied access, whether page timing is on or off, as on every change in the
 * contract (SEC-003). Page timing is off unless the profile allows page timings and VALO_PAGE_TIMING is on;
 * off, the address answers 404 and counts nothing. On, a report is limited by the caller's keyed address and
 * for everyone together; one over either limit, or not a report a page sends, is counted nowhere.
 */
const OFF = "Page timing is off. Nothing was counted.";
const REFUSED = "This is not a report Valo's pages send. Nothing was counted.";
const limited = (seconds: number) =>
  `Too many reports in a short time. Try again in ${seconds} seconds. Nothing was counted.`;

export const pageTimingRouter = Router();
pageTimingRouter.post("/public/page-timing", sameOriginMutation, (_req, res, next) => {
  // Off, a page's own report is answered 404, before the report or a limit is read.
  if (!pageTimingsOn()) {
    res.set("Cache-Control", "no-store");
    res.status(404).json({ error: OFF });
    return;
  }
  next();
});
pageTimingRouter.post("/public/page-timing", async (req, res) => {
  res.set("Cache-Control", "no-store");
  const report = ReportPageTimingBody.strict().safeParse(req.body);
  if (!report.success || ![report.data.lcp, report.data.inp, report.data.cls].some((v) => v !== undefined))
    throw new ValoProblem(400, REFUSED);
  const secret = setting("SESSION_SECRET");
  for (const [bucket, kind, subject] of [
    ["page-timing", "ip", `page-timing:${clientAddress(req)}`],
    ["page-timing-all", "user", "page-timing-all"],
  ] as const) {
    const quota = await consumeQuota(bucket, quotaSubjectHash(secret, kind, subject));
    if (!quota.allowed) {
      req.log.warn({ event: "quota.denied", bucket });
      throw new ValoProblem(429, limited(quota.retryAfter), undefined, quota.retryAfter);
    }
  }
  pageTimingCounts.count(report.data);
  res.status(204).end();
});
