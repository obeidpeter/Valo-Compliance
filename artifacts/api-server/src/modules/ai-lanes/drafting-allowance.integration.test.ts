import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { and, eq, inArray, sql } from "drizzle-orm";

// Decision 0021 (AI-007, AI-001, AI-009): a customer's own request reaches the drafting assistant under
// the owner's standing daily allowance, through its ledger, and nothing else. Until an amount is
// recorded no request reaches the model; with one, each attempt reserves the most it can cost just
// before the call, nothing is held while the model is asked, and the day's room, a receipt above its
// reservation and a pause each stop the next call while the manual editor stays open.
//
// The provider's client is a stand-in, so nothing is sent and nothing is spent. The amounts are
// synthetic, recorded in this test's own disposable database only, and closed again at the end. The
// owner records the real amount on their screen; this test records its synthetic ones with the function
// that screen's route calls, under a synthetic approval.
test(
  "the standing daily allowance lets a customer's own request reach the drafting assistant only within the day's recorded amount, with nothing held during the call",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only" },
  async (t) => {
    const { assertDevelopmentRuntime } = await import("../../platform/valo-development-runtime");
    assertDevelopmentRuntime();
    type Completion = {
      id: string;
      model: string;
      created: number;
      choices: { finish_reason: string; message: { content: string } }[];
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    };
    let realProviderCalls = 0;
    const forbidden = async (): Promise<never> => {
      realProviderCalls++;
      throw Error("REAL_PROVIDER_FORBIDDEN");
    };
    // The stand-in for the provider's client, which each draft below sets.
    let answer: (request: unknown, options: { timeout: number; maxRetries: number }) => Promise<Completion> =
      forbidden;
    t.mock.module("@workspace/integrations-openai-ai-server", {
      namedExports: {
        openai: {
          chat: { completions: { create: (request: unknown, options: never) => answer(request, options) } },
        },
      },
    });
    const {
      db,
      pool,
      runInWorkspaceScope,
      valoAIDrafts,
      valoDocuments,
      valoDocumentRevisions,
      valoDraftingAttempts,
      valoEvents,
      valoMemberships,
      valoSafetySwitches,
      valoWorkspaces,
    } = await import("@workspace/db");
    const { resolveWorkspace } = await import("../workspaces");
    const {
      acceptCustomerAIDraft,
      allowanceHaltedUsageNotice,
      allowanceUsedUpUsageNotice,
      createCustomerAIDraft,
      customerAIUsage,
      dailyAllowanceHaltedNotice,
      dailyAllowanceReachedNotice,
      draftingBusyNotice,
      pausedDuringDraftNotice,
    } = await import("./valo-customer-ai");
    const { commercialSettingTerms, commercialSettingTermsId, recordCommercialSettingIn } =
      await import("../commercial-settings");
    const { customerCompletionRequest } = await import("./valo-customer-ai-model");
    const { customerProviderPayload } = await import("./valo-customer-ai-domain");
    const { standingCostNano, standingInputBound } = await import("../ai");
    const { prepareCustomerEvaluationPlan } = await import("./inference-customer-evaluation");
    type Actor = Awaited<ReturnType<typeof resolveWorkspace>>;
    const run = randomUUID();
    const reason = "Synthetic drafting allowance for a CI test only.";

    // A complete invoice request from the frozen customer cases: nothing is missing, so the assistant is
    // asked for it whenever the allowance has room.
    const entry = (await prepareCustomerEvaluationPlan(null)).cases.find(
      (c) => c.caseId === "CAI-CAND-INV-01",
    )!;
    assert.equal(entry.classification, "provider_ready");
    const input = entry.input!;
    const request = customerCompletionRequest(customerProviderPayload(input));
    const inputBound = standingInputBound(request);
    const reservation = standingCostNano(inputBound, 8192);

    /** The owner's daily spending, in US cents, recorded as their screen records it: a new version closing the last. */
    const recordSpend = (cents: number) =>
      db.transaction(async (tx) => {
        const terms = commercialSettingTerms({
          key: "drafting_daily_spend",
          value: String(cents),
          from: "now",
        });
        await recordCommercialSettingIn(tx, terms, {
          approvedBy: "synthetic-ci",
          reference: `synthetic-ci-drafting-allowance-${run}`,
          confirm: commercialSettingTermsId(terms),
        });
      });
    type Spend = { allowanceNano: number; committedNano: number; inFlight: number; halted: boolean };
    /** The day's totals, as a customer's request reads them, in its workspace's scope. */
    const spend = (actor: Actor) =>
      runInWorkspaceScope(actor.workspaceId, async () => {
        const result = await db.execute<{ value: Spend }>(sql`select valo_drafting_spend_today() as value`);
        return result.rows[0]!.value;
      });
    /** Enough whole cents for the day's spending so far and `room` more nano-dollars. */
    const centsFor = (committed: number, room: number) => Math.ceil((committed + room) / 10_000_000);
    const usage = (actor: Actor) => runInWorkspaceScope(actor.workspaceId, () => customerAIUsage(actor));
    const attempts = (draftId: string) =>
      db
        .select()
        .from(valoDraftingAttempts)
        .where(eq(valoDraftingAttempts.draftId, draftId))
        .orderBy(valoDraftingAttempts.attempt);

    /** A plan the drafting service accepts for the request, or one it refuses, which brings a second attempt. */
    const plan = (usable: boolean) => {
      if (!usable) return "{}";
      const indexes = input.contextLines.map((_, i) => i);
      const sections = Array.from({ length: Math.ceil(indexes.length / 6) }, (_, i) => ({
        heading: "notes",
        lineIndexes: indexes.slice(i * 6, i * 6 + 6),
      }));
      return JSON.stringify({ opening: "none", sections });
    };
    type Step = {
      usable?: boolean;
      model?: string;
      usage?: { prompt_tokens: number; completion_tokens: number };
      fail?: Error;
      during?: () => Promise<void>;
    };
    // While the stand-in is asked, another session checks that no customer connection is inside a
    // transaction: nothing is held while the model is asked.
    const observer = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await observer.connect();
    const heldDuringCalls: number[] = [];
    const received: { request: unknown; options: { timeout: number; maxRetries: number } }[] = [];
    /** Asks for a draft through the drafting service's own path, as a customer's request does. */
    const draft = async (actor: Actor, steps: Step[] = []) => {
      let asked = 0;
      answer = async (sent, options) => {
        const step = steps[asked++];
        assert.ok(step, "the stand-in was asked more often than the case expects");
        received.push({ request: sent, options });
        heldDuringCalls.push(
          (
            await observer.query(
              "SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename='valo_workspace_login' AND state LIKE 'idle in transaction%'",
            )
          ).rows[0].n,
        );
        await step.during?.();
        if (step.fail) throw step.fail;
        const tokens = step.usage ?? { prompt_tokens: 1200, completion_tokens: 60 };
        return {
          id: `synthetic-standing-response-${randomUUID()}`,
          model: step.model ?? "gpt-5.4-mini-2026-03-17",
          created: Math.floor(Date.now() / 1000),
          choices: [{ finish_reason: "stop", message: { content: plan(step.usable ?? true) } }],
          usage: { ...tokens, total_tokens: tokens.prompt_tokens + tokens.completion_tokens },
        };
      };
      try {
        const preview = await runInWorkspaceScope(actor.workspaceId, () =>
          createCustomerAIDraft(actor, { ...input, idempotencyKey: randomUUID() }),
        );
        const [row] = await db.select().from(valoAIDrafts).where(eq(valoAIDrafts.id, preview.id));
        return { preview, row: row!, asked, ledger: await attempts(preview.id) };
      } finally {
        answer = forbidden;
      }
    };
    // Each draft below is asked by a new person in a new workspace: each person may ask five times a minute.
    let people = 0;
    const actors: Actor[] = [];
    const person = async () => {
      const actor = await resolveWorkspace(`synthetic-drafting-allowance-${++people}-${run}`);
      actors.push(actor);
      return actor;
    };
    const oldFetch = globalThis.fetch;
    globalThis.fetch = forbidden;
    try {
      // Until the owner records an amount (or while it is nought), no request reaches the model, and the
      // manual editor stays open.
      {
        const before = await person();
        const start = await spend(before);
        if (start.allowanceNano > 0) await recordSpend(0);
        assert.equal((await usage(before)).enabled, false);
        const held = await draft(before);
        assert.equal(held.asked, 0);
        assert.equal(held.preview.status, "manual_fallback");
        assert.equal(held.row.failureCode, "AI_MANAGED_BUDGET_HELD");
        assert.ok(
          held.preview.limitations.includes(
            "AI is disabled. The independent manual editor remains available.",
          ),
        );
        assert.deepEqual(held.ledger, []);
      }

      // With room for one attempt, a draft reaches the assistant once: its reservation is the request's
      // own bound, its call has the attempt's timeout and no retries, and its receipt settles it. Its
      // receipt uses nearly all of its reservation, so the next draft finds the day's room used up.
      const first = await person();
      const day = await spend(first);
      await recordSpend(centsFor(day.committedNano, reservation));
      assert.deepEqual([(await usage(first)).enabled, (await usage(first)).allowanceNotice], [true, null]);
      const used = await draft(first, [{ usage: { prompt_tokens: 4096, completion_tokens: 8192 } }]);
      assert.equal(used.asked, 1);
      assert.equal(used.preview.status, "ready");
      assert.equal(used.row.failureCode, null);
      assert.notEqual(used.row.plan, null);
      assert.deepEqual(received.at(-1), { request, options: { timeout: 18000, maxRetries: 0 } });
      assert.deepEqual(
        used.row.providerRuns.map((r) => [r.attempt, r.outcome, r.outboundAttempted]),
        [[1, "validated", true]],
      );
      assert.equal(used.ledger.length, 1);
      const settled = used.ledger[0]!;
      assert.deepEqual(
        [settled.attempt, settled.status, settled.inputBound, settled.reservedNano, settled.chargedNano],
        [1, "settled", inputBound, reservation, standingCostNano(4096, 8192)],
      );
      assert.deepEqual(
        [settled.responseId, settled.model, settled.inputTokens, settled.outputTokens],
        [used.row.providerRuns[0]!.responseId, "gpt-5.4-mini-2026-03-17", 4096, 8192],
      );
      assert.equal((await spend(first)).committedNano, day.committedNano + standingCostNano(4096, 8192));

      // The day's room is used up: no call, the allowance's own words, and the manual editor still saves
      // the supplied fields as a document.
      const second = await person();
      // The editor's usage says why, in the allowance's own words.
      assert.deepEqual(
        [(await usage(second)).enabled, (await usage(second)).allowanceNotice],
        [false, allowanceUsedUpUsageNotice],
      );
      const reached = await draft(second);
      assert.equal(reached.asked, 0);
      assert.equal(reached.preview.status, "manual_fallback");
      assert.equal(reached.row.failureCode, "AI_DAILY_ALLOWANCE_REACHED");
      assert.ok(reached.preview.limitations.includes(dailyAllowanceReachedNotice));
      assert.deepEqual(reached.ledger, []);
      // It takes no draft from the customer's own daily allowance of drafts.
      assert.equal(reached.row.budgetReserved, false);
      assert.deepEqual(reached.row.providerRuns, []);
      assert.deepEqual(reached.preview.content.fields.issuerName, input.issuerName);
      assert.deepEqual(reached.preview.content.financialInput, input.financialInput);
      const saved = await runInWorkspaceScope(second.workspaceId, () =>
        acceptCustomerAIDraft(second, reached.preview.id, {
          title: reached.preview.title,
          content: reached.preview.content,
          confirmBusinessDraft: true,
        }),
      );
      assert.equal(saved.title, reached.preview.title);

      // A new amount with room for several attempts. An answer the service refuses brings a second
      // attempt, which reserves only after the first has settled.
      await recordSpend(centsFor((await spend(second)).committedNano, 6 * reservation));
      const retried = await draft(await person(), [{ usable: false }, { usable: true }]);
      assert.equal(retried.asked, 2);
      assert.equal(retried.preview.status, "ready");
      assert.deepEqual(
        retried.row.providerRuns.map((r) => [r.attempt, r.outcome]),
        [
          [1, "invalid_structured_plan"],
          [2, "validated"],
        ],
      );
      assert.deepEqual(
        retried.ledger.map((a) => [a.attempt, a.status]),
        [
          [1, "settled"],
          [2, "settled"],
        ],
      );

      // Two drafts, from two workspaces, are with the assistant at once: a third finds no free slot, makes
      // no call and is made from the customer's own fields with words that say the assistant is busy; the
      // two then finish as usual.
      {
        const [one, two, third] = [await person(), await person(), await person()];
        let release!: () => void;
        const gate = new Promise<void>((resolve) => (release = resolve));
        let entered = 0;
        let bothIn!: () => void;
        const both = new Promise<void>((resolve) => (bothIn = resolve));
        answer = async () => {
          if (++entered === 2) bothIn();
          await gate;
          return {
            id: `synthetic-standing-response-${randomUUID()}`,
            model: "gpt-5.4-mini-2026-03-17",
            created: Math.floor(Date.now() / 1000),
            choices: [{ finish_reason: "stop", message: { content: plan(true) } }],
            usage: { prompt_tokens: 1200, completion_tokens: 60, total_tokens: 1260 },
          };
        };
        const ask = (actor: Actor) =>
          runInWorkspaceScope(actor.workspaceId, () =>
            createCustomerAIDraft(actor, { ...input, idempotencyKey: randomUUID() }),
          );
        const held = [ask(one), ask(two)];
        await both;
        assert.equal((await spend(third)).inFlight, 2);
        const busy = await draft(third);
        assert.equal(busy.asked, 0);
        assert.equal(busy.preview.status, "manual_fallback");
        assert.equal(busy.row.failureCode, "AI_DRAFTING_BUSY");
        assert.ok(busy.preview.limitations.includes(draftingBusyNotice));
        assert.deepEqual(busy.ledger, []);
        release();
        const finished = await Promise.all(held);
        assert.deepEqual(
          finished.map((preview) => preview.status),
          ["ready", "ready"],
        );
        assert.equal((await spend(third)).inFlight, 0);
      }

      // A timeout, and a provider that fails: the attempt is marked unknown, keeps its reservation against
      // the day and holds no slot; the draft is the manual fallback.
      for (const [fail, code] of [
        [Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }), "AI_TIMEOUT"],
        [new Error("Synthetic provider outage"), "AI_PROVIDER_UNAVAILABLE"],
      ] as const) {
        const actor = await person();
        const before = await spend(actor);
        const lost = await draft(actor, [{ fail }]);
        assert.equal(lost.asked, 1, code);
        assert.equal(lost.preview.status, "manual_fallback", code);
        assert.equal(lost.row.failureCode, code);
        assert.deepEqual(
          lost.ledger.map((a) => [a.attempt, a.status, a.chargedNano]),
          [[1, "unknown", null]],
          code,
        );
        const after = await spend(actor);
        assert.equal(after.committedNano, before.committedNano + reservation, code);
        assert.equal(after.inFlight, 0, code);
      }

      // A pause that begins during the first attempt stops the second, and the answer is kept out; the
      // first attempt is settled, and no second is reserved. The pause is the workspace's own, set as
      // staff set it: from outside the customer's request, whose role may not write pauses.
      {
        const actor = await person();
        const key = `customer_ai_workspace:${actor.workspaceId}`;
        const paused = await draft(actor, [
          {
            usable: false,
            during: async () => {
              await observer.query(
                "INSERT INTO valo_safety_switches(key, enabled, reason, actor_id) VALUES ($1, false, $2, $3)",
                [key, reason, actor.identityId],
              );
            },
          },
          { usable: true },
        ]);
        assert.equal(paused.asked, 1);
        assert.equal(paused.row.failureCode, "AI_PAUSED");
        assert.ok(paused.preview.limitations.includes(pausedDuringDraftNotice));
        assert.deepEqual(
          paused.ledger.map((a) => [a.attempt, a.status]),
          [[1, "settled"]],
        );
        await db
          .delete(valoSafetySwitches)
          .where(and(eq(valoSafetySwitches.key, key), eq(valoSafetySwitches.actorId, actor.identityId)));
      }

      // A receipt the allocation does not price (here, another model) halts the allowance: its answer is
      // not used, and no draft reaches the model until the owner records the amount again.
      const halting = await person();
      const exceeded = await draft(halting, [{ model: "gpt-5.4" }]);
      assert.equal(exceeded.asked, 1);
      assert.equal(exceeded.preview.status, "manual_fallback");
      assert.equal(exceeded.row.plan, null);
      assert.equal(exceeded.row.failureCode, "AI_DAILY_ALLOWANCE_HALTED");
      assert.ok(exceeded.preview.limitations.includes(dailyAllowanceHaltedNotice));
      assert.deepEqual(
        exceeded.ledger.map((a) => [a.attempt, a.status, a.model]),
        [[1, "exceeded", "gpt-5.4"]],
      );
      const stopped = await person();
      assert.equal((await spend(stopped)).halted, true);
      assert.deepEqual(
        [(await usage(stopped)).enabled, (await usage(stopped)).allowanceNotice],
        [false, allowanceHaltedUsageNotice],
      );
      const halted = await draft(stopped);
      assert.equal(halted.asked, 0);
      assert.equal(halted.row.failureCode, "AI_DAILY_ALLOWANCE_HALTED");
      assert.ok(halted.preview.limitations.includes(dailyAllowanceHaltedNotice));
      assert.deepEqual(halted.ledger, []);
      assert.equal(halted.row.budgetReserved, false);
      assert.deepEqual(halted.row.providerRuns, []);
      // Recorded again, the allowance is open.
      await recordSpend(centsFor((await spend(stopped)).committedNano, 2 * reservation));
      const resumed = await person();
      assert.equal((await spend(resumed)).halted, false);
      assert.deepEqual(
        [(await usage(resumed)).enabled, (await usage(resumed)).allowanceNotice],
        [true, null],
      );
      const again = await draft(resumed, [{ usable: true }]);
      assert.equal(again.preview.status, "ready");
      assert.deepEqual(
        again.ledger.map((a) => a.status),
        ["settled"],
      );

      // Every call was made with no customer connection inside a transaction, and none was a real one.
      assert.ok(heldDuringCalls.length >= 8);
      assert.deepEqual(new Set(heldDuringCalls), new Set([0]));
      assert.equal(realProviderCalls, 0);
    } finally {
      globalThis.fetch = oldFetch;
      // The synthetic amount is closed: nought, so no later test's request reaches the model.
      await recordSpend(0);
      const after = await person();
      assert.equal((await usage(after)).enabled, false);
      const closed = await draft(after);
      assert.equal(closed.asked, 0);
      assert.equal(closed.row.failureCode, "AI_MANAGED_BUDGET_HELD");
      await observer.end();
      const ids = actors.map((actor) => actor.workspaceId);
      const rows = await db.select().from(valoAIDrafts).where(inArray(valoAIDrafts.workspaceId, ids));
      assert.ok(
        rows.every((row) =>
          row.providerRuns.every(
            (r) =>
              r.responseId === null ||
              (typeof r.responseId === "string" && r.responseId.startsWith("synthetic-standing-response-")),
          ),
        ),
        "Only this test's stand-in answers are removed",
      );
      await db.delete(valoAIDrafts).where(inArray(valoAIDrafts.workspaceId, ids));
      await db.delete(valoDocumentRevisions).where(inArray(valoDocumentRevisions.workspaceId, ids));
      await db.delete(valoDocuments).where(inArray(valoDocuments.workspaceId, ids));
      await db.delete(valoEvents).where(inArray(valoEvents.workspaceId, ids));
      await db.delete(valoMemberships).where(inArray(valoMemberships.workspaceId, ids));
      await db.delete(valoWorkspaces).where(inArray(valoWorkspaces.id, ids));
      await pool.end();
    }
  },
);
