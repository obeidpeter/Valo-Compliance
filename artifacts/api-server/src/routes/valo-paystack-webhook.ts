import { Router, raw } from "express";
import { z } from "zod";
import {
  authenticPaystackBody,
  PAYMENTS_KEY_PREFIX,
  paymentsSwitchedOn,
  recordPaymentEvent,
  type WebhookConfiguration,
} from "../modules/commerce";
import { setting } from "../platform/settings";

const PaystackWebhookAckResponse = z.object({ received: z.literal(true), duplicate: z.boolean() });
/** Mounted before JSON, identity and browser-CSRF middleware. */
export const paystackWebhookRouter = Router();
paystackWebhookRouter.post(
  "/api/webhooks/paystack",
  raw({ type: "application/json", limit: "128kb", inflate: false }),
  async (req, res) => {
    res.set("Cache-Control", "no-store");
    // Events are taken while payments are switched on, in their mode and in no other, whether or not the key is set:
    // a timestamped signature is checked with the webhook's own secret (docs/architecture/live-payments.md).
    const payments = paymentsSwitchedOn();
    if (payments === null) {
      res.status(503).json({ error: "The Paystack webhook is not enabled." });
      return;
    }
    let config: WebhookConfiguration;
    const mode = setting("PAYSTACK_WEBHOOK_MODE"),
      webhookSecret = setting("PAYSTACK_WEBHOOK_SECRET"),
      apiSecret = setting("PAYSTACK_SECRET_KEY");
    const timestampedSecrets = webhookSecret
      ? webhookSecret
          .split(",")
          .map((secret) => secret.trim())
          .filter(Boolean)
      : [];
    if (mode === "timestamped" && timestampedSecrets.length > 0)
      config = { mode: "timestamped", secrets: timestampedSecrets };
    else if (mode === "legacy" && apiSecret?.startsWith(PAYMENTS_KEY_PREFIX[payments]))
      config = { mode: "legacy", apiSecret, payments };
    else {
      res.status(503).json({ error: "The merchant webhook signature mode is not configured." });
      return;
    }
    const header = req.get(config.mode === "timestamped" ? "paystack-signature" : "x-paystack-signature");
    if (!authenticPaystackBody(req.body, header, config)) {
      req.log.warn({ event: "payment.signature_rejected" });
      res.locals.valoSecuritySignal = "signature_failure";
      res.status(401).json({ error: "Invalid payment event signature." });
      return;
    }
    // Persist before ACK; durable worker verifies with Paystack before any grant.
    res.json(PaystackWebhookAckResponse.parse(await recordPaymentEvent(req.body)));
  },
);
