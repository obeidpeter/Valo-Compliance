import type { RequestHandler } from "express";
import { setting } from "./settings";

/**
 * The production gate, which the app puts before auth, webhooks and request bodies: a production build is
 * deliberately non-serving unless it names the staging profile (docs/architecture/launch-profiles.md); whether
 * staging may start at all is start-up's to check.
 */
export const productionGate: RequestHandler = (req, res, next) => {
  if (setting("NODE_ENV") !== "production" || setting("VALO_ENVIRONMENT") === "staging") return next();
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
  if (req.method === "GET" && req.path === "/api/healthz")
    return res.json({ status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false });
  return res
    .status(503)
    .json({ error: "Valo is undergoing private launch validation.", code: "PRODUCTION_REHEARSAL_ONLY" });
};
