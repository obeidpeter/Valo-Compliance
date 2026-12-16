import test from "node:test";
import assert from "node:assert/strict";
import { emailWebhooksAllowed, LIVE_EMAIL_WORD } from "../../platform/profile-capabilities";
import { configuredMessageSender, senderSendsEmail } from "./message-sender";
import {
  RESEND_REPLAY_WINDOW_MS,
  RESEND_SENDER,
  createPortableResendSender,
  parseAllowlistDomains,
  portableResendConfig,
} from "./resend-sender";

const SYNTHETIC_TOKEN = ["re", "0".repeat(24)].join("_");
const VALID_FROM = "notifications@valo.example";
const launchApproval = { approvedOn: "2026-12-16", checklistSha256: "0".repeat(64) };
const emailApproval = {
  approves: "live-email" as const,
  approvedOn: "2026-12-16",
  checklistSha256: "1".repeat(64),
};

test("parseAllowlistDomains normalizes valid hostnames and rejects malformed entries", () => {
  assert.deepEqual(parseAllowlistDomains(undefined), []);
  assert.deepEqual(parseAllowlistDomains("   "), []);
  assert.deepEqual(parseAllowlistDomains("Example.Test, staging.valo.invalid , example.test"), [
    "example.test",
    "staging.valo.invalid",
  ]);
  assert.equal(parseAllowlistDomains("not a domain"), null);
  assert.equal(parseAllowlistDomains("example.test,localhost"), null);
  assert.equal(parseAllowlistDomains("https://example.test"), null);
});

test("portableResendConfig fails closed across development, staging, and production profiles", () => {
  // Development requires key + sender + either domain allowlist or exact test recipient.
  assert.equal(
    portableResendConfig({
      NODE_ENV: "development",
      RESEND_API_KEY: SYNTHETIC_TOKEN,
      VALO_EMAIL_FROM: VALID_FROM,
    }),
    null,
  );
  const devAllow = portableResendConfig({
    NODE_ENV: "development",
    RESEND_API_KEY: SYNTHETIC_TOKEN,
    VALO_EMAIL_FROM: VALID_FROM,
    VALO_EMAIL_ALLOWLIST_DOMAINS: "example.test",
  });
  assert.equal(devAllow?.profile, "development");
  assert.deepEqual(devAllow?.allowlistDomains, ["example.test"]);

  // Staging strictly requires a non-empty domain allowlist (exact test recipient alone is not enough).
  assert.equal(
    portableResendConfig({
      NODE_ENV: "production",
      VALO_ENVIRONMENT: "staging",
      RESEND_API_KEY: SYNTHETIC_TOKEN,
      VALO_EMAIL_FROM: VALID_FROM,
      VALO_EMAIL_TEST_RECIPIENT: "qa@example.test",
    }),
    null,
  );
  const staging = portableResendConfig({
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    RESEND_API_KEY: SYNTHETIC_TOKEN,
    VALO_EMAIL_FROM: VALID_FROM,
    VALO_EMAIL_ALLOWLIST_DOMAINS: "staging.example.test",
  });
  assert.equal(staging?.profile, "staging");
  assert.deepEqual(staging?.allowlistDomains, ["staging.example.test"]);

  // Production fails closed without LAUNCH_APPROVAL + LIVE_EMAIL_APPROVAL + VALO_LIVE_EMAIL + active worker.
  const prodEnv = {
    NODE_ENV: "production",
    RESEND_API_KEY: SYNTHETIC_TOKEN,
    VALO_EMAIL_FROM: VALID_FROM,
    VALO_LIVE_EMAIL: LIVE_EMAIL_WORD,
  };
  assert.equal(portableResendConfig(prodEnv), null);
  assert.equal(portableResendConfig(prodEnv, launchApproval, null), null);
  assert.equal(portableResendConfig(prodEnv, null, emailApproval), null);
  assert.equal(
    portableResendConfig({ ...prodEnv, VALO_LIVE_EMAIL: "yes" }, launchApproval, emailApproval),
    null,
  );
  assert.equal(
    portableResendConfig(
      { ...prodEnv, VALO_WORKER_TOPOLOGY: "replit-autoscale-web" },
      launchApproval,
      emailApproval,
    ),
    null,
  );
  const liveProd = portableResendConfig(prodEnv, launchApproval, emailApproval);
  assert.equal(liveProd?.profile, "production");
  assert.deepEqual(liveProd?.allowlistDomains, []);
});

test("configuredMessageSender and senderSendsEmail recognize fully configured portable Resend only", () => {
  const configuredDev = {
    NODE_ENV: "development",
    VALO_MESSAGE_SENDER: RESEND_SENDER,
    RESEND_API_KEY: SYNTHETIC_TOKEN,
    VALO_EMAIL_FROM: VALID_FROM,
    VALO_EMAIL_ALLOWLIST_DOMAINS: "example.test",
  };
  const sender = configuredMessageSender(configuredDev);
  assert.equal(sender?.name, "resend");
  assert.equal(sender?.replayWindowMs, RESEND_REPLAY_WINDOW_MS);
  assert.equal(senderSendsEmail(configuredDev), true);

  // Without credentials/allowlist, Resend refuses to configure and reports false.
  assert.equal(senderSendsEmail({ NODE_ENV: "development", VALO_MESSAGE_SENDER: RESEND_SENDER }), false);
  // Production without in-code LIVE_EMAIL_APPROVAL refuses even with env vars set.
  assert.equal(
    senderSendsEmail({
      NODE_ENV: "production",
      VALO_MESSAGE_SENDER: RESEND_SENDER,
      RESEND_API_KEY: SYNTHETIC_TOKEN,
      VALO_EMAIL_FROM: VALID_FROM,
      VALO_LIVE_EMAIL: LIVE_EMAIL_WORD,
    }),
    false,
  );
});

test("emailWebhooksAllowed enables development, staging, and approved live-email production only", () => {
  assert.equal(emailWebhooksAllowed({ NODE_ENV: "development" }), true);
  assert.equal(emailWebhooksAllowed({ NODE_ENV: "production", VALO_ENVIRONMENT: "staging" }), true);
  assert.equal(emailWebhooksAllowed({ NODE_ENV: "production" }), false);
  assert.equal(emailWebhooksAllowed({ NODE_ENV: "production" }, launchApproval, null), false);
  assert.equal(emailWebhooksAllowed({ NODE_ENV: "production" }, launchApproval, emailApproval), true);
  assert.equal(
    emailWebhooksAllowed(
      { NODE_ENV: "production", VALO_WORKER_TOPOLOGY: "replit-autoscale-web" },
      launchApproval,
      emailApproval,
    ),
    false,
  );
});

test("createPortableResendSender sends direct HTTPS requests, enforces allowlists, skips suppressed optional mail, and rejects bad headers", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return new Response(JSON.stringify({ id: "00000000-0000-4000-8000-000000000123" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  const config = portableResendConfig({
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    RESEND_API_KEY: SYNTHETIC_TOKEN,
    VALO_EMAIL_FROM: VALID_FROM,
    VALO_EMAIL_ALLOWLIST_DOMAINS: "staging.example.test",
  })!;
  let isSuppressed = false;
  const sender = createPortableResendSender(config, {
    fetchImpl: mockFetch,
    verifiedRecipient: async (id) =>
      id === "user-ok"
        ? "owner@staging.example.test"
        : id === "user-external"
          ? "owner@real-customer.example"
          : null,
    suppressed: async () => isSuppressed,
    env: { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
  });

  // 1. Valid allowlisted recipient sends via HTTPS with Bearer auth and Idempotency-Key.
  const sent = await sender.send({
    messageId: "msg-1",
    idempotencyKey: "valo-msg-v1-abc",
    kind: "purchase_receipt",
    recipient: { identityId: "user-ok" },
    subject: "Your Valo receipt",
    text: "Receipt details",
    headers: { "List-Unsubscribe": "<https://valo.example/unsubscribe>" },
    tags: [{ name: "kind", value: "purchase_receipt" }],
    signal: new AbortController().signal,
  });
  assert.deepEqual(sent, { providerMessageId: "00000000-0000-4000-8000-000000000123" });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  const reqHeaders = calls[0]!.init?.headers as Record<string, string>;
  assert.equal(reqHeaders.Authorization, `Bearer ${SYNTHETIC_TOKEN}`);
  assert.equal(reqHeaders["Idempotency-Key"], "valo-msg-v1-abc");
  const payload = JSON.parse(String(calls[0]!.init?.body));
  assert.deepEqual(payload.to, ["owner@staging.example.test"]);
  assert.equal(payload.from, `Valo <${VALID_FROM}>`);

  // 2. Staging allowlist blocks non-allowlisted domains before any network call.
  await assert.rejects(
    () =>
      sender.send({
        messageId: "msg-2",
        idempotencyKey: "valo-msg-v1-def",
        kind: "purchase_receipt",
        recipient: { identityId: "user-external" },
        subject: "Blocked",
        text: "Blocked",
        signal: new AbortController().signal,
      }),
    /EMAIL_RECIPIENT_DOMAIN_NOT_ALLOWLISTED/,
  );
  assert.equal(calls.length, 1);

  // 3. Optional message to a suppressed address returns { suppressed: true } with zero HTTP calls.
  isSuppressed = true;
  const skipped = await sender.send({
    messageId: "msg-3",
    idempotencyKey: "valo-msg-v1-ghi",
    kind: "task_reminder",
    optional: true,
    recipient: { identityId: "user-ok" },
    subject: "Reminder",
    text: "Reminder body",
    signal: new AbortController().signal,
  });
  assert.deepEqual(skipped, { suppressed: true });
  assert.equal(calls.length, 1);

  // 4. Header/subject injection is rejected before any network call.
  isSuppressed = false;
  await assert.rejects(
    () =>
      sender.send({
        messageId: "msg-4",
        idempotencyKey: "valo-msg-v1-jkl",
        kind: "purchase_receipt",
        recipient: { identityId: "user-ok" },
        subject: "Bad\r\nBcc: attacker@evil.test",
        text: "Body",
        signal: new AbortController().signal,
      }),
    /EMAIL_SUBJECT_INVALID/,
  );
  assert.equal(calls.length, 1);

  // 5. Rate-limit (429) surfaces EMAIL_PROVIDER_RATE_LIMITED.
  const limitedSender = createPortableResendSender(config, {
    fetchImpl: async () => new Response("rate limited", { status: 429 }),
    verifiedRecipient: async () => "owner@staging.example.test",
    suppressed: async () => false,
    env: { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
  });
  await assert.rejects(
    () =>
      limitedSender.send({
        messageId: "msg-5",
        idempotencyKey: "valo-msg-v1-mno",
        kind: "purchase_receipt",
        recipient: { identityId: "user-ok" },
        subject: "Rate limited",
        text: "Body",
        signal: new AbortController().signal,
      }),
    /EMAIL_PROVIDER_RATE_LIMITED/,
  );
});
