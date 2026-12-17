import { Router, type Request, type Response } from "express";
import { reverificationError } from "@clerk/shared/authorization-errors";
import { VerifySessionMfaResponse } from "@workspace/api-zod";
import { verifiedStaffSession } from "../platform/valo-managed-session";

/** ASVS 14.3.1: instruct the browser to drop cached responses and client storage when a session ends. */
export function clearSessionDataHandler(_req: Request, res: Response): void {
  res.set({
    "Cache-Control": "private, no-store, max-age=0",
    "Clear-Site-Data": '"cache", "storage"',
  });
  res.status(204).end();
}

/** A read-only provider check. It grants no application role and returns no
 * identity, token or session identifier. Reverification retries only this read. */
export function createSessionVerificationRouter(authenticate = verifiedStaffSession) {
  const router = Router();
  router.get("/session/mfa", async (req, res) => {
    res.set("Cache-Control", "private, no-store, max-age=0");
    res.vary("Cookie");
    res.vary("Authorization");
    const actor = await authenticate(req);
    if (!actor.mfaEnrolled) {
      res.status(403).json({
        code: "MFA_ENROLLMENT_REQUIRED",
        error: "Set up a second factor in Sign-in and security before verifying MFA.",
      });
      return;
    }
    if (!actor.recentMfa) {
      res.status(403).json({
        ...reverificationError("strict_mfa"),
        code: "MFA_REVERIFICATION_REQUIRED",
        error: "Verify both sign-in factors to continue.",
      });
      return;
    }
    res.json(
      VerifySessionMfaResponse.parse({ verified: true, checkedAt: new Date(actor.verifiedAt).toISOString() }),
    );
  });
  return router;
}
