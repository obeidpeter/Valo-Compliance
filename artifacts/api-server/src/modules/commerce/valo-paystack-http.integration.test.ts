import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { gzipSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import { db, pool, valoPaymentEvents } from "@workspace/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import app from "../../app";

test(
  "isolated real HTTP signature/durability controls — synthetic signing key, NOT Paystack delivery",
  { timeout: 20000 },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.equal(Boolean(process.env.REPLIT_DEPLOYMENT), false);
    assert.equal(
      Boolean(process.env.PAYSTACK_SECRET_KEY),
      false,
      "must not replace a configured merchant secret",
    );
    assert.equal(
      Boolean(process.env.PAYSTACK_WEBHOOK_SECRET),
      false,
      "must not replace a configured webhook secret",
    );
    assert.equal(
      Boolean(process.env.CLERK_SECRET_KEY),
      false,
      "must not replace configured identity credentials",
    );
    assert.equal(
      Boolean(process.env.CLERK_PUBLISHABLE_KEY),
      false,
      "must not replace configured identity instance",
    );
    const priorTelemetry = process.env.CLERK_TELEMETRY_DISABLED;
    // The real Clerk middleware's signed-out path needs syntactically valid configuration,
    // but no identity session or provider request. These values cannot authenticate anyone.
    process.env.CLERK_SECRET_KEY = "sk_test_" + "synthetic_configuration_not_a_real_key";
    process.env.CLERK_PUBLISHABLE_KEY =
      "pk_test_" + Buffer.from("synthetic.clerk.accounts.dev$").toString("base64");
    process.env.CLERK_TELEMETRY_DISABLED = "true";
    const key = "whsec_synthetic_http_regression_not_a_merchant_secret";
    process.env.PAYSTACK_WEBHOOK_SECRET = key;
    process.env.PAYSTACK_WEBHOOK_MODE = "timestamped";
    process.env.VALO_SANDBOX_CHECKOUT_ENABLED = "true";
    // No merchant key is set: the webhook takes events while payments are switched on, their timestamped signatures
    // checked with its own secret (docs/architecture/live-payments.md).
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const originalFetch = globalThis.fetch;
    let externalRequests = 0;
    globalThis.fetch = ((input, init) => {
      const target = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
      if (target.origin !== base) {
        externalRequests++;
        throw Error("EXTERNAL_REQUEST_FORBIDDEN_IN_SYNTHETIC_HTTP_TEST");
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    const transaction = `synthetic-http-${randomUUID()}`,
      eventKey = `test:charge.success:${transaction}`;
    const body = JSON.stringify({
      event: "charge.success",
      data: {
        id: transaction,
        reference: `unmatched-${transaction}`,
        customer: { notStored: "no-card-data" },
      },
    });
    function header(text = body, t = Math.floor(Date.now() / 1000)) {
      return `t=${t},v1=whk_http:${createHmac("sha512", key)
        .update(t + ".")
        .update(text)
        .digest("hex")}`;
    }
    async function post(text: string | Buffer, sig?: string, headers: Record<string, string> = {}) {
      return fetch(base + "/api/webhooks/paystack", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(sig ? { "Paystack-Signature": sig } : {}),
          ...headers,
        },
        body: text,
      });
    }
    try {
      await t.test(
        "missing, altered, replayed, malformed and legacy-only signatures fail before persistence",
        async () => {
          for (const [text, sig, extra] of [
            [body, undefined, {}],
            [body + " ", header(), {}],
            [body, header(body, Math.floor(Date.now() / 1000) - 301), {}],
            [body, "t=0,v1=whk_x:00", {}],
            [
              body,
              undefined,
              { "x-paystack-signature": createHmac("sha512", "sk_test_control").update(body).digest("hex") },
            ],
          ] as const)
            assert.equal((await post(text, sig, extra)).status, 401);
          assert.equal(
            (await db.select().from(valoPaymentEvents).where(eq(valoPaymentEvents.eventKey, eventKey)))
              .length,
            0,
          );
        },
      );
      await t.test(
        "correct raw bytes persist a minimal event before acknowledgement; delivery retry is duplicate",
        async () => {
          const ack = z.object({ received: z.literal(true), duplicate: z.boolean() });
          const first = await post(body, header());
          assert.equal(first.status, 200);
          assert.equal(ack.parse(await first.json()).duplicate, false);
          const differentWhitespace = JSON.stringify(JSON.parse(body), null, 2);
          const second = await post(differentWhitespace, header(differentWhitespace));
          assert.equal(second.status, 200);
          assert.equal(ack.parse(await second.json()).duplicate, true);
          const rows = await db
            .select()
            .from(valoPaymentEvents)
            .where(eq(valoPaymentEvents.eventKey, eventKey));
          assert.equal(rows.length, 1);
          assert.equal(rows[0]!.status, "pending");
          assert.equal(JSON.stringify(rows[0]).includes("no-card-data"), false);
        },
      );
      // docs/architecture/live-payments.md: events are taken only while payments are switched on, in their mode.
      await t.test(
        "the webhook takes events only while payments are switched on, and a legacy signature only with that mode's key",
        async () => {
          const id = `${transaction}-legacy`;
          const legacyBody = JSON.stringify({
            event: "charge.success",
            data: { id, reference: `unmatched-${id}` },
          });
          const stored = () =>
            db
              .select()
              .from(valoPaymentEvents)
              .where(eq(valoPaymentEvents.eventKey, `test:charge.success:${id}`));
          // With payments switched off, an event is refused before it is read, however it is signed.
          delete process.env.VALO_SANDBOX_CHECKOUT_ENABLED;
          try {
            const off = await post(legacyBody, header(legacyBody));
            assert.equal(off.status, 503);
            const refusal = z.object({ error: z.string(), code: z.string() }).parse(await off.json());
            assert.deepEqual(
              { error: refusal.error, code: refusal.code },
              { error: "The Paystack webhook is not enabled.", code: "HTTP_503" },
            );
          } finally {
            process.env.VALO_SANDBOX_CHECKOUT_ENABLED = "true";
          }
          assert.equal((await stored()).length, 0);
          // In the legacy signature mode, test mode takes a signature made with its own key and no other.
          const testKey = "sk_test_synthetic_http_legacy_not_a_merchant_key";
          const legacy = (secret: string) => ({
            "x-paystack-signature": createHmac("sha512", secret).update(legacyBody).digest("hex"),
          });
          process.env.PAYSTACK_WEBHOOK_MODE = "legacy";
          process.env.PAYSTACK_SECRET_KEY = testKey;
          try {
            assert.equal(
              (await post(legacyBody, undefined, legacy("sk_live_synthetic_http_legacy_not_a_key"))).status,
              401,
            );
            assert.equal((await stored()).length, 0);
            assert.equal((await post(legacyBody, undefined, legacy(testKey))).status, 200);
          } finally {
            process.env.PAYSTACK_WEBHOOK_MODE = "timestamped";
            delete process.env.PAYSTACK_SECRET_KEY;
          }
          assert.equal((await stored()).length, 1);
        },
      );
      await t.test(
        "hostile compressed webhook input is rejected and the same server remains alive",
        async () => {
          const result = await post(Buffer.concat([gzipSync(body), Buffer.from("trailing")]), header(), {
            "Content-Encoding": "gzip",
          });
          assert.equal(result.status, 415);
          // Another authenticated raw-body request proves this exact listener
          // survived. Public/API readiness may independently be 503 when the CI
          // identity/site configuration is deliberately absent.
          const alive = await post(body, header());
          assert.equal(alive.status, 200);
          z.object({ received: z.literal(true), duplicate: z.literal(true) }).parse(await alive.json());
        },
      );
      await t.test("raw webhook route does not bypass normal private authentication", async () => {
        const response = await fetch(base + "/api/workspace/purchases");
        assert.equal(response.status, 401);
        assert.match(response.headers.get("Cache-Control")!, /no-store/);
        assert.equal(
          externalRequests,
          0,
          "signed-out authentication and webhook handling use no real identity or payment provider",
        );
      });
      await t.test(
        "absent identity configuration keeps private data unavailable, not authenticated",
        async () => {
          delete process.env.CLERK_SECRET_KEY;
          delete process.env.CLERK_PUBLISHABLE_KEY;
          const response = await fetch(base + "/api/workspace/purchases");
          assert.equal(response.status, 503);
          const value = z
            .object({ error: z.string() })
            .passthrough()
            .parse(await response.json());
          assert.equal("purchases" in value, false);
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
      delete process.env.CLERK_SECRET_KEY;
      delete process.env.CLERK_PUBLISHABLE_KEY;
      if (priorTelemetry === undefined) delete process.env.CLERK_TELEMETRY_DISABLED;
      else process.env.CLERK_TELEMETRY_DISABLED = priorTelemetry;
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
      await db.delete(valoPaymentEvents).where(eq(valoPaymentEvents.eventKey, eventKey));
      await pool.end();
      delete process.env.PAYSTACK_WEBHOOK_SECRET;
      delete process.env.PAYSTACK_WEBHOOK_MODE;
      delete process.env.VALO_SANDBOX_CHECKOUT_ENABLED;
    }
  },
);
