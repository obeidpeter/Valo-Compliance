import type { RequestHandler } from "express";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { launchedProduction } from "./profile-capabilities";
import { environment, setting } from "./settings";
import { workerPaused } from "./worker-topology";

/**
 * The production gate, which the app puts before auth, webhooks and request bodies: a production build is
 * deliberately non-serving unless it names the staging profile (docs/architecture/launch-profiles.md) or the
 * owner's approval of the launch is in the code (docs/architecture/launch-change.md), when it serves as staging
 * does. Production's own answers stay out of search engines either way. Whether a profile may start at all is
 * start-up's to check. Only a test passes an approval; the app reads the one in the code.
 */
export function productionGate(approval: LaunchApproval | null = LAUNCH_APPROVAL): RequestHandler {
  return (req, res, next) => {
    if (setting("NODE_ENV") !== "production" || setting("VALO_ENVIRONMENT") === "staging") return next();
    res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
    if (req.method === "GET" && req.path === "/api/healthz" && workerPaused())
      res.setHeader("X-Valo-Worker", "paused");
    if (launchedProduction(environment(), approval)) return next();
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "GET" && req.path === "/api/healthz")
      return res.json({ status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false });
    return res
      .status(503)
      .json({ error: "Valo is undergoing private launch validation.", code: "PRODUCTION_REHEARSAL_ONLY" });
  };
}
