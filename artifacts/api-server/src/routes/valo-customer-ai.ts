import { Router } from "express";
import { z } from "zod";
import {
  AcceptCustomerAIDraftResponse,
  CreateCustomerAIDraftResponse,
  GetCustomerAIDraftResponse,
  GetCustomerAIUsageResponse,
  ListCustomerAIDraftsResponse,
} from "@workspace/api-zod";
import {
  createCustomerAIDraft,
  listCustomerAIDrafts,
  getCustomerAIDraft,
  acceptCustomerAIDraft,
  customerAIUsage,
} from "../modules/ai-lanes";
import { consumeQuota } from "../lib/valo-quota";
import { quotaSubjectHash } from "../lib/valo-quota-policy";
import { setting } from "../platform/settings";
const router = Router();
router.get("/workspace/ai-usage", async (_req, res) => {
  res.json(GetCustomerAIUsageResponse.parse(await customerAIUsage(res.locals.valoActor)));
});
router.get("/workspace/ai-drafts", async (_req, res) => {
  res.json(ListCustomerAIDraftsResponse.parse(await listCustomerAIDrafts(res.locals.valoActor)));
});
router.post("/workspace/ai-drafts", async (req, res): Promise<void> => {
  const quota = await consumeQuota(
    "customer-ai",
    quotaSubjectHash(setting("SESSION_SECRET"), "user", res.locals.valoActor.identityId),
  );
  if (!quota.allowed) {
    res.set("Retry-After", String(quota.retryAfter));
    res.status(429).json({
      code: "AI_RATE_LIMIT",
      retryAfter: quota.retryAfter,
      error: `AI request limit reached. Try again in ${quota.retryAfter} seconds, or continue in the independent manual editor.`,
    });
    return;
  }
  res.json(CreateCustomerAIDraftResponse.parse(await createCustomerAIDraft(res.locals.valoActor, req.body)));
});
router.get("/workspace/ai-drafts/:id", async (req, res) => {
  res.json(
    GetCustomerAIDraftResponse.parse(
      await getCustomerAIDraft(res.locals.valoActor, z.string().uuid().parse(req.params.id)),
    ),
  );
});
router.post("/workspace/ai-drafts/:id/accept", async (req, res) => {
  res
    .status(201)
    .json(
      AcceptCustomerAIDraftResponse.parse(
        await acceptCustomerAIDraft(res.locals.valoActor, z.string().uuid().parse(req.params.id), req.body),
      ),
    );
});
export default router;
