import test from "node:test";
import assert from "node:assert/strict";
import type { ManagedRequest } from "./inference-types";

// Decision 0021: a provider that cannot load spends none of the day's standing allowance. The real
// client module is loaded here with no provider configured, as in a development environment without
// the managed integration: it refuses to start, and the ledger is never asked to reserve. It is a file
// of its own because the path keeps the client it loads for the life of the process.
test("a provider that cannot load reserves nothing and sends nothing", async (t) => {
  const saved = {
    NODE_ENV: process.env.NODE_ENV,
    AI_INTEGRATIONS_OPENAI_BASE_URL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL,
    AI_INTEGRATIONS_OPENAI_API_KEY: process.env.AI_INTEGRATIONS_OPENAI_API_KEY,
  };
  process.env.NODE_ENV = "development";
  delete process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  delete process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  t.after(() => {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  });
  const oldFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => {
    fetched++;
    throw Error("REAL_PROVIDER_FORBIDDEN");
  };
  t.after(() => {
    globalThis.fetch = oldFetch;
  });
  const { standingDraftingCompletion } = await import("./standing-drafting");
  const steps: string[] = [];
  const ledger = {
    reserve: async () => {
      steps.push("reserve");
      return { attemptId: "synthetic-attempt", reservedNano: 1 };
    },
    settle: async () => {
      steps.push("settle");
      return "settled";
    },
    unknown: async () => {
      steps.push("unknown");
      return "unknown";
    },
  };
  const request: ManagedRequest = {
    model: "gpt-5.4-mini",
    max_completion_tokens: 8192,
    messages: [{ role: "user", content: '{"task":"invoice","notes":[]}' }],
  };
  for (let i = 0; i < 2; i++)
    await assert.rejects(
      standingDraftingCompletion(ledger, 1, request, { timeout: 18000, maxRetries: 0 }),
      /AI_INTEGRATIONS_OPENAI_BASE_URL must be set/,
    );
  assert.deepEqual(steps, []);
  assert.equal(fetched, 0);
});
