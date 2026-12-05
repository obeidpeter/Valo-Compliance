import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ManagedCompletionResult, ManagedRequest } from "./inference-types";

// Decision 0021: the drafting assistant's call under the owner's standing daily allowance. These tests
// stand in for the provider's client and for the allowance's ledger, so nothing is sent and nothing is
// recorded; drafting-allowance.integration.test.ts runs the same path against the real ledger.

const migration = readFileSync(
  new URL("../../../../../lib/db/drizzle/20261128174123_drafting_allowance_functions.sql", import.meta.url),
  "utf8",
);

test("a standing attempt is priced as the finite allocation prices it, and as the ledger's database function does", async () => {
  const { standingCostNano } = await import("./standing-drafting");
  const { tokenCost } = await import("./inference-budget");
  const { managedPriceEvidence } = await import("./inference-price-evidence");
  // The ledger's own function holds the recorded prices and the 10% uplift; changing them needs a migration.
  assert.equal(managedPriceEvidence.upliftBps, 1000);
  assert.ok(
    migration.includes(
      `SELECT ((input_tokens * ${managedPriceEvidence.inputNanoUsdPerToken} + output_tokens * ${managedPriceEvidence.outputNanoUsdPerToken}) * 11 + 9) / 10`,
    ),
    "valo_drafting_cost prices tokens at the recorded prices with the 10% uplift, rounded up",
  );
  const database = (input: number, output: number) =>
    Number(((BigInt(input) * 750n + BigInt(output) * 4500n) * 11n + 9n) / 10n);
  for (const [input, output] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [4096, 8192],
    [10096, 8192],
    [151234, 8191],
    [400000, 8192],
  ] as const) {
    assert.equal(standingCostNano(input, output), Number(tokenCost(input, output)), `${input}/${output}`);
    assert.equal(standingCostNano(input, output), database(input, output), `${input}/${output}`);
  }
  // The figures decision 0021 gives: the least a reservation can be, a request of 6,000 bytes (US$0.0489),
  // and the finite path's reservation for a request filling the whole context (US$0.3706).
  assert.equal(standingCostNano(4096, 8192), 43_929_600);
  assert.equal(standingCostNano(6000 + 4096, 8192), 48_879_600);
  assert.equal(standingCostNano(400000, 8192), 370_550_400);
  assert.throws(() => standingCostNano(-1, 0), /INVALID_COST_INPUT/);
  assert.throws(() => standingCostNano(1.5, 0), /INVALID_COST_INPUT/);
});

test("an attempt's input is bounded by the request's bytes as sent, plus 4,096, up to the model's whole context", async () => {
  const { standingInputBound } = await import("./standing-drafting");
  const request = (content: string): ManagedRequest => ({
    model: "gpt-5.4-mini",
    max_completion_tokens: 8192,
    messages: [{ role: "user", content }],
  });
  for (const content of ["", "notes", "é".repeat(1000), "\u0001".repeat(1000), "😀".repeat(500)]) {
    const sent = request(content);
    assert.equal(standingInputBound(sent), Buffer.byteLength(JSON.stringify(sent), "utf8") + 4096);
  }
  // A character escaped when sent counts at its escaped length: six bytes for one control character.
  assert.equal(standingInputBound(request("\u0001".repeat(1000))) - standingInputBound(request("")), 6000);
  // Never more than the whole context, whatever the request.
  assert.equal(standingInputBound(request("x".repeat(500000))), 400000);
});

type Receipt = { id: string; model: string; inputTokens: number; outputTokens: number };
/** A stand-in for the allowance's ledger that records each step and answers as the case asks. */
function ledger(
  options: {
    reserve?: () => Promise<{ attemptId: string; reservedNano: number }>;
    settle?: () => Promise<string>;
    unknown?: () => Promise<string>;
  } = {},
) {
  const steps: (
    | { step: "reserve"; attempt: number; inputBound: number }
    | { step: "settle"; attemptId: string; receipt: Receipt }
    | { step: "unknown"; attemptId: string }
  )[] = [];
  return {
    steps,
    ledger: {
      reserve: async (attempt: 1 | 2, inputBound: number) => {
        steps.push({ step: "reserve", attempt, inputBound });
        return options.reserve ? options.reserve() : { attemptId: "synthetic-attempt", reservedNano: 1 };
      },
      settle: async (attemptId: string, receipt: Receipt) => {
        steps.push({ step: "settle", attemptId, receipt });
        return options.settle ? options.settle() : "settled";
      },
      unknown: async (attemptId: string) => {
        steps.push({ step: "unknown", attemptId });
        return options.unknown ? options.unknown() : "unknown";
      },
    },
  };
}

test("the standing path reserves just before the call, sends once with nothing held, and settles the receipt or marks the attempt unknown", async (t) => {
  let answer: () => Promise<ManagedCompletionResult> = async () => {
    throw Error("No answer was set for this case");
  };
  const sent: { request: ManagedRequest; options: { timeout: number; maxRetries: number } }[] = [];
  t.mock.module("@workspace/integrations-openai-ai-server", {
    namedExports: {
      openai: {
        chat: {
          completions: {
            create: async (request: ManagedRequest, options: { timeout: number; maxRetries: number }) => {
              sent.push({ request: structuredClone(request), options });
              return answer();
            },
          },
        },
      },
    },
  });
  const original = process.env.NODE_ENV;
  process.env.NODE_ENV = "development";
  t.after(() => {
    process.env.NODE_ENV = original;
  });
  const { standingDraftingCompletion, standingInputBound } = await import("./standing-drafting");
  const { InferenceHeld } = await import("./managed-inference");
  const request: ManagedRequest = {
    model: "gpt-5.4-mini",
    max_completion_tokens: 8192,
    messages: [
      { role: "system", content: "Synthetic instructions." },
      { role: "user", content: '{"task":"invoice","notes":[]}' },
    ],
  };
  const options = { timeout: 18000, maxRetries: 0 as const };
  const receipt = (fields: Partial<ManagedCompletionResult> = {}): ManagedCompletionResult => ({
    id: `synthetic-response-${sent.length}`,
    model: "gpt-5.4-mini-2026-03-17",
    created: 0,
    choices: [{ finish_reason: "stop", message: { content: "{}" } }],
    usage: { prompt_tokens: 120, completion_tokens: 30, total_tokens: 150 },
    ...fields,
  });
  const held = (code: string) => (error: unknown) => {
    assert.ok(error instanceof InferenceHeld, String(error));
    assert.equal(error.code, code);
    return true;
  };

  // A settled receipt: one reservation with the request's own bound, one call, then the receipt settled.
  {
    const { ledger: l, steps } = ledger();
    answer = async () => receipt();
    let outbound = 0;
    const before = sent.length;
    const result = await standingDraftingCompletion(l, 1, request, {
      ...options,
      onOutbound: () => outbound++,
    });
    assert.equal(result.id, `synthetic-response-${before + 1}`);
    assert.equal(sent.length, before + 1);
    assert.deepEqual(sent.at(-1), { request, options: { timeout: 18000, maxRetries: 0 } });
    assert.equal(outbound, 1);
    assert.deepEqual(steps, [
      { step: "reserve", attempt: 1, inputBound: standingInputBound(request) },
      {
        step: "settle",
        attemptId: "synthetic-attempt",
        receipt: { id: result.id, model: "gpt-5.4-mini-2026-03-17", inputTokens: 120, outputTokens: 30 },
      },
    ]);
  }
  // A second attempt reserves as attempt 2.
  {
    const { ledger: l, steps } = ledger();
    answer = async () => receipt();
    await standingDraftingCompletion(l, 2, request, options);
    assert.deepEqual(steps[0], { step: "reserve", attempt: 2, inputBound: standingInputBound(request) });
  }

  // A request the allocation does not price, or a runtime that is not development, is refused before
  // anything is reserved or sent.
  for (const [name, other, otherOptions] of [
    ["another model", { ...request, model: "gpt-5.4" }, options],
    ["a longer answer", { ...request, max_completion_tokens: 16384 }, options],
    ["a stream", { ...request, stream: true }, options],
    ["tools", { ...request, tools: [{ type: "function" }] }, options],
    ["two answers", { ...request, n: 2 }, options],
    ["automatic retries", request, { ...options, maxRetries: 2 }],
  ] as const) {
    const { ledger: l, steps } = ledger();
    const before = sent.length;
    await assert.rejects(
      standingDraftingCompletion(l, 1, other as ManagedRequest, otherOptions as typeof options),
      held("UNAPPROVED_INFERENCE_REQUEST"),
      name,
    );
    assert.deepEqual(steps, [], name);
    assert.equal(sent.length, before, name);
  }
  {
    process.env.NODE_ENV = "production";
    const { ledger: l, steps } = ledger();
    const before = sent.length;
    await assert.rejects(
      standingDraftingCompletion(l, 1, request, options),
      held("INFERENCE_DEVELOPMENT_ONLY"),
    );
    assert.deepEqual(steps, []);
    assert.equal(sent.length, before);
    process.env.NODE_ENV = "development";
  }

  // The ledger's refusal holds the attempt with its own reason, as the database gives it inside the
  // query error that wraps it; any other failure to reserve holds it too. Nothing is sent.
  for (const [reason, failure] of [
    [
      "DRAFTING_DAILY_ALLOWANCE_REACHED",
      new Error("Failed query", { cause: new Error("DRAFTING_DAILY_ALLOWANCE_REACHED") }),
    ],
    [
      "DRAFTING_ALLOWANCE_HALTED",
      new Error("Failed query", { cause: new Error("DRAFTING_ALLOWANCE_HALTED") }),
    ],
    ["DRAFTING_ALLOWANCE_NOT_SET", new Error("DRAFTING_ALLOWANCE_NOT_SET")],
    [
      "DRAFTING_CONCURRENCY_EXHAUSTED",
      new Error("Failed query", { cause: new Error("DRAFTING_CONCURRENCY_EXHAUSTED") }),
    ],
    ["DRAFTING_PAUSED", new Error("Failed query", { cause: new Error("DRAFTING_PAUSED") })],
    [
      "DRAFTING_RETRY_NOT_ALLOWED",
      new Error("Failed query", { cause: new Error("DRAFTING_RETRY_NOT_ALLOWED") }),
    ],
    [
      "DRAFTING_RESERVATION_FAILED",
      new Error("Failed query", { cause: new Error("DRAFTING_DRAFT_NOT_RUNNING") }),
    ],
    ["DRAFTING_RESERVATION_FAILED", new Error("connection terminated")],
    // A reason that only appears inside a longer message is not taken for the ledger's own.
    ["DRAFTING_RESERVATION_FAILED", new Error("not DRAFTING_PAUSED")],
  ] as const) {
    const { ledger: l, steps } = ledger({
      reserve: async () => {
        throw failure;
      },
    });
    const before = sent.length;
    await assert.rejects(standingDraftingCompletion(l, 1, request, options), held(reason), reason);
    assert.deepEqual(
      steps.map((s) => s.step),
      ["reserve"],
      reason,
    );
    assert.equal(sent.length, before, reason);
  }

  // A provider failure or timeout: the attempt is marked unknown, keeping its reservation, and the
  // provider's error is reported, even when marking it unknown fails too.
  for (const failing of [false, true]) {
    const timeout = Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" });
    const { ledger: l, steps } = ledger(
      failing
        ? {
            unknown: async () => {
              throw Error("connection terminated");
            },
          }
        : {},
    );
    answer = async () => {
      throw timeout;
    };
    await assert.rejects(standingDraftingCompletion(l, 1, request, options), (error) => error === timeout);
    assert.deepEqual(
      steps.map((s) => s.step),
      ["reserve", "unknown"],
    );
  }
  // A receipt without its usage, identifier or model settles nothing: unknown, and the receipt is unreadable.
  for (const missing of [{ usage: undefined }, { id: "" }, { model: "" }]) {
    const { ledger: l, steps } = ledger();
    answer = async () => receipt(missing);
    await assert.rejects(
      standingDraftingCompletion(l, 1, request, options),
      held("DRAFTING_RECEIPT_UNREADABLE"),
      JSON.stringify(missing),
    );
    assert.deepEqual(
      steps.map((s) => s.step),
      ["reserve", "unknown"],
    );
  }
  // A receipt the ledger cannot settle is marked unknown; one it records as exceeding its reservation
  // halts the allowance, and its answer is not used.
  {
    const { ledger: l, steps } = ledger({
      settle: async () => {
        throw Error("Failed query", { cause: Error("DRAFTING_RECEIPT_INVALID") });
      },
    });
    answer = async () => receipt();
    await assert.rejects(
      standingDraftingCompletion(l, 1, request, options),
      held("DRAFTING_RECEIPT_UNREADABLE"),
    );
    assert.deepEqual(
      steps.map((s) => s.step),
      ["reserve", "settle", "unknown"],
    );
  }
  {
    const { ledger: l, steps } = ledger({ settle: async () => "exceeded" });
    answer = async () =>
      receipt({ usage: { prompt_tokens: 1, completion_tokens: 9000, total_tokens: 9001 } });
    await assert.rejects(
      standingDraftingCompletion(l, 1, request, options),
      held("DRAFTING_RECEIPT_EXCEEDED"),
    );
    assert.deepEqual(
      steps.map((s) => s.step),
      ["reserve", "settle"],
    );
  }
});
