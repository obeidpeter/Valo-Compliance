import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { CustomerAIInput } from "./valo-customer-ai-domain";

// AI-009: "Use timeouts, bounded retries and a feature kill switch". AGENTS.md: "Check pauses and holds
// just before the call, and recheck them in the transaction that saves its result." A pause that begins
// while a draft is with the assistant keeps the assistant's answer out of the draft and stops its second
// attempt, whichever of the three pauses it is (docs/architecture/drafting-pause.md).
test(
  "a pause that begins while a draft is with the assistant keeps its answer out and stops a second attempt, for all AI, the assistant and the workspace alike",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only" },
  async (t) => {
    const { assertDevelopmentRuntime } = await import("../../platform/valo-development-runtime");
    assertDevelopmentRuntime();
    let realProviderCalls = 0;
    const forbidden = async () => {
      realProviderCalls++;
      throw Error("REAL_PROVIDER_FORBIDDEN");
    };
    type Completion = { id: string; model: string; choices: { message: { content: string } }[] };
    // The managed call, which the drafting service's own path reaches, is a stand-in for the assistant
    // that each draft below sets; outside a draft it fails the test. As in drafting-pause.integration.test.ts,
    // the financial-context predicate is supplied so that the assistant is on when each draft starts. No
    // approval row is written, and the stand-in never reports an outbound call.
    let assistant: (lane: string) => Promise<Completion> = forbidden;
    t.mock.module(new URL("../ai/managed-inference.ts", import.meta.url).href, {
      namedExports: {
        hasApprovedInferenceContext: () => true,
        managedCompletion: (lane: string) => assistant(lane),
        withApprovedInferenceAttempt: (_attempt: number, call: () => Promise<unknown>) => call(),
        InferenceHeld: class extends Error {},
      },
    });
    const {
      db,
      pool,
      valoAIDrafts,
      valoDocuments,
      valoDocumentRevisions,
      valoEvents,
      valoMemberships,
      valoSafetySwitches,
      valoWorkspaces,
    } = await import("@workspace/db");
    const { resolveWorkspace } = await import("../workspaces");
    const { createCustomerAIDraft, customerAIUsage, pausedDuringDraftNotice } =
      await import("./valo-customer-ai");
    const { prepareCustomerEvaluationPlan } = await import("./inference-customer-evaluation");
    const controls = await import("../sources/valo-source-controls");
    const run = randomUUID();
    const system = { identityId: `synthetic-mid-draft-pause-system-${run}`, recentMfa: true, verifiedAt: 0 };
    const fresh = () => ({ ...system, verifiedAt: Date.now() });
    await db.execute(
      sql`insert into valo_staff_assignments(id,identity_id,role,active,granted_by,reason) values(${randomUUID()}::uuid,${system.identityId},'system',true,'synthetic-ci','Controlled CI fixture only')`,
    );
    const reason = "Synthetic pause while a draft is with the assistant, for a CI test only.";
    type Actor = Awaited<ReturnType<typeof resolveWorkspace>>;
    // The three pauses the drafting assistant reads: all AI's and the assistant's own, set by a system
    // staff member as on the staff screen, and one workspace's own switch.
    const staffPause = (service: "ai" | "drafting") => ({
      on: async () => {
        await controls.actOnSourceControls(fresh(), {
          action: "pause_service",
          service,
          requestKey: randomUUID(),
          reason,
        });
      },
      off: async () => {
        await controls.actOnSourceControls(fresh(), {
          action: "resume_service",
          service,
          requestKey: randomUUID(),
          reason,
        });
      },
    });
    const workspacePause = (actor: Actor) => ({
      on: async () => {
        await db.insert(valoSafetySwitches).values({
          key: `customer_ai_workspace:${actor.workspaceId}`,
          enabled: false,
          reason,
          actorId: actor.identityId,
        });
      },
      off: async () => {
        await db
          .delete(valoSafetySwitches)
          .where(
            and(
              eq(valoSafetySwitches.key, `customer_ai_workspace:${actor.workspaceId}`),
              eq(valoSafetySwitches.actorId, actor.identityId),
            ),
          );
      },
    });
    // A complete invoice request from the frozen customer cases: nothing is missing, so the assistant is
    // asked for it whenever it is on.
    const entry = (await prepareCustomerEvaluationPlan(null)).cases.find(
      (c) => c.caseId === "CAI-CAND-INV-01",
    )!;
    assert.equal(entry.classification, "provider_ready");
    /** A stand-in's answer: a plan the drafting service accepts, or one it refuses, which brings a second attempt. */
    const answer = (input: CustomerAIInput, usable: boolean) => {
      const indexes = input.contextLines.map((_, i) => i);
      const sections = Array.from({ length: Math.ceil(indexes.length / 6) }, (_, i) => ({
        heading: "notes",
        lineIndexes: indexes.slice(i * 6, i * 6 + 6),
      }));
      return {
        id: `controlled-no-provider-${randomUUID()}`,
        model: "controlled-no-provider",
        choices: [{ message: { content: usable ? JSON.stringify({ opening: "none", sections }) : "{}" } }],
      };
    };
    /**
     * Asks for a draft in the workspace through the drafting service's own path, with a stand-in for the
     * assistant. On each attempt the stand-in runs `during` (a pause beginning while the draft is with it)
     * and answers with a usable plan or not. It never reports an outbound call, so no attempt is a
     * provider call.
     */
    const draft = async (actor: Actor, answers: boolean[], during: () => Promise<void> = async () => {}) => {
      let asked = 0;
      assistant = async (lane) => {
        assert.equal(lane, "customer");
        const usable = answers[asked++];
        assert.notEqual(usable, undefined, "the stand-in was asked more often than the case expects");
        await during();
        return answer(entry.input!, usable!);
      };
      try {
        const preview = await createCustomerAIDraft(actor, { ...entry.input!, idempotencyKey: randomUUID() });
        const [row] = await db.select().from(valoAIDrafts).where(eq(valoAIDrafts.id, preview.id));
        return { preview, row: row!, asked };
      } finally {
        assistant = forbidden;
      }
    };
    // A workspace for each pause and one with none: each person may ask five times a minute.
    const actors = {
      none: await resolveWorkspace(`synthetic-mid-draft-pause-none-${run}`),
      all_ai: await resolveWorkspace(`synthetic-mid-draft-pause-all-ai-${run}`),
      customer_ai: await resolveWorkspace(`synthetic-mid-draft-pause-assistant-${run}`),
      workspace: await resolveWorkspace(`synthetic-mid-draft-pause-workspace-${run}`),
    };
    const ids = Object.values(actors).map((actor) => actor.workspaceId);
    const pauses = {
      all_ai: staffPause("ai"),
      customer_ai: staffPause("drafting"),
      workspace: workspacePause(actors.workspace),
    };
    const on = new Set<keyof typeof pauses>();
    const oldFetch = globalThis.fetch;
    globalThis.fetch = forbidden;
    try {
      for (const actor of Object.values(actors)) {
        const usage = await customerAIUsage(actor);
        assert.ok(usage.enabled && usage.globalAvailable, JSON.stringify(usage));
      }

      // With no pause, the stand-in's usable answer makes the draft, and a refused first answer brings a
      // second attempt whose answer is used: the stand-ins below would be used but for the pause.
      const used = await draft(actors.none, [true]);
      assert.equal(used.asked, 1);
      assert.equal(used.preview.status, "ready");
      assert.notEqual(used.row.plan, null);
      assert.equal(used.row.failureCode, null);
      assert.ok(!used.preview.limitations.includes(pausedDuringDraftNotice));
      const retried = await draft(actors.none, [false, true]);
      assert.equal(retried.asked, 2);
      assert.equal(retried.preview.status, "ready");
      assert.deepEqual(
        retried.row.providerRuns.map((r) => r.outcome),
        ["invalid_structured_plan", "validated"],
      );

      for (const kind of ["all_ai", "customer_ai", "workspace"] as const) {
        const actor = actors[kind],
          pause = pauses[kind];
        const begin = async () => {
          if (on.has(kind)) return;
          await pause.on();
          on.add(kind);
        };
        // The pause begins while the stand-in prepares a usable answer: the answer arrives and is
        // recorded as an attempt, and the draft is the manual fallback, made from the supplied fields.
        const kept = await draft(actor, [true], begin);
        assert.equal(kept.asked, 1, kind);
        assert.equal(kept.preview.status, "manual_fallback", kind);
        assert.ok(kept.preview.limitations.includes(pausedDuringDraftNotice), kind);
        assert.deepEqual(kept.preview.content.fields.issuerName, entry.input!.issuerName, kind);
        assert.deepEqual(kept.preview.content.financialInput, entry.input!.financialInput, kind);
        assert.equal(kept.row.status, "manual_fallback", kind);
        assert.equal(kept.row.plan, null, kind);
        assert.equal(kept.row.failureCode, "AI_PAUSED", kind);
        assert.deepEqual(
          kept.row.providerRuns.map((r) => [r.attempt, r.outcome]),
          [[1, "validated"]],
          kind,
        );
        await pause.off();
        on.delete(kind);
        assert.equal((await customerAIUsage(actor)).enabled, true, kind);

        // The pause begins during a first attempt whose answer the service refuses: no second attempt.
        const stopped = await draft(actor, [false, true], begin);
        assert.equal(stopped.asked, 1, kind);
        assert.equal(stopped.preview.status, "manual_fallback", kind);
        assert.ok(stopped.preview.limitations.includes(pausedDuringDraftNotice), kind);
        assert.equal(stopped.row.plan, null, kind);
        assert.equal(stopped.row.failureCode, "AI_PAUSED", kind);
        assert.deepEqual(
          stopped.row.providerRuns.map((r) => [r.attempt, r.outcome]),
          [[1, "invalid_structured_plan"]],
          kind,
        );
        await pause.off();
        on.delete(kind);
      }
      assert.equal(realProviderCalls, 0);
    } finally {
      globalThis.fetch = oldFetch;
      for (const kind of on) await pauses[kind].off();
      const rows = await db.select().from(valoAIDrafts).where(inArray(valoAIDrafts.workspaceId, ids));
      assert.ok(
        rows.every(
          (row) => row.providerCalls === 0 && row.providerRuns.every((r) => r.outboundAttempted !== true),
        ),
        "Never remove real provider usage",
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
