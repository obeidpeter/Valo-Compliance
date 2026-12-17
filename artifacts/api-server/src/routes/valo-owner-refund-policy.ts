import { Router, type Request } from "express";
import {
  ListOwnerRefundPolicyResponse,
  PreviewOwnerRefundPolicyResponse,
  RecordOwnerRefundPolicyResponse,
} from "@workspace/api-zod";
import { sameOriginMutation } from "../middlewares/valo-identity";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { ownerRefundPolicy, previewOwnerRefundPolicy, recordOwnerRefundPolicy } from "../modules/commerce";
import type { StaffActor } from "../modules/staff";

/**
 * Valo's refund policy (docs/architecture/live-payments.md, slice 2c; PAY-008): its versions, a preview of a new
 * version's exact terms and their checksum, and recording them. Only the recently verified development owner
 * reaches the service.
 */
export function createOwnerRefundPolicyRouter(
  authenticate: (req: Request) => Promise<StaffActor> = verifiedStaffSession,
) {
  const router = Router();
  // The staff gate has already verified the session on Valo's own routes; a test router has none.
  const owner = async (req: Request, locals: Record<string, unknown>) =>
    (locals.verifiedStaff as StaffActor | undefined) ?? (await authenticate(req));
  router.use("/admin/owner-refund-policy", (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get("/admin/owner-refund-policy", async (req, res) => {
    res.json(ListOwnerRefundPolicyResponse.parse(await ownerRefundPolicy(await owner(req, res.locals))));
  });
  router.post("/admin/owner-refund-policy/previews", sameOriginMutation, async (req, res) => {
    res.json(
      PreviewOwnerRefundPolicyResponse.parse(
        await previewOwnerRefundPolicy(await owner(req, res.locals), req.body),
      ),
    );
  });
  router.post("/admin/owner-refund-policy", sameOriginMutation, async (req, res) => {
    const recorded = await recordOwnerRefundPolicy(await owner(req, res.locals), req.body);
    req.log?.info({
      event: "refund_policy.recorded",
      policyId: recorded.policyId,
      closed: recorded.closed.length,
    });
    res.json(RecordOwnerRefundPolicyResponse.parse(recorded));
  });
  return router;
}
export const ownerRefundPolicyRouter = createOwnerRefundPolicyRouter();
