import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { inArray, sql } from "drizzle-orm";
import type { CustomerTransport } from "./valo-customer-ai-model";

// AI-009: "Use timeouts, bounded retries and a feature kill switch". ADM-007: "Allow authorised staff to
// disable … AI generation … independently". The drafting assistant has a pause of its own in the staff
// screen's system area (docs/architecture/drafting-pause.md): it turns the assistant off in every
// workspace and stops nothing else.
test(
  "the staff's pause of the drafting assistant stops new drafts in every workspace and nothing else, and removing it brings the assistant back",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only" },
  async (t) => {
    const { assertDevelopmentRuntime } = await import("../../platform/valo-development-runtime");
    assertDevelopmentRuntime();
    let realProviderCalls = 0;
    const forbidden = async () => {
      realProviderCalls++;
      throw Error("REAL_PROVIDER_FORBIDDEN");
    };
    // As in inference-customer-controls.integration.test.ts, only the financial-context predicate is
    // supplied, so that the assistant is on before the pause and off only because of it. No approval row
    // is written, and a call to the default transport fails the test.
    t.mock.module(new URL("../ai/managed-inference.ts", import.meta.url).href, {
      namedExports: {
        hasApprovedInferenceContext: () => true,
        managedCompletion: forbidden,
        withApprovedInferenceAttempt: forbidden,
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
      valoWorkspaces,
    } = await import("@workspace/db");
    const { createDocument, getDocument, saveDocument } = await import("../documents");
    const { resolveWorkspace } = await import("../workspaces");
    const { createCustomerAIDraft, customerAIUsage } = await import("./valo-customer-ai");
    const { prepareCustomerEvaluationPlan } = await import("./inference-customer-evaluation");
    const { organizeCustomerDraft } = await import("./valo-customer-ai-model");
    const { buildBusinessDraft } = await import("@workspace/valo-core/customer-document");
    const { documentInput } = await import("../../lib/valo-validation");
    const { withWorkspaceDataFile } = await import("../privacy/valo-data-download");
    const controls = await import("../sources/valo-source-controls");
    const { withSafetyDispatch } = await import("../sources/valo-source-state");
    const released = await import("../catalogue/valo-released-content");
    const run = randomUUID(),
      a = await resolveWorkspace(`synthetic-drafting-pause-a-${run}`),
      b = await resolveWorkspace(`synthetic-drafting-pause-b-${run}`),
      ids = [a.workspaceId, b.workspaceId];
    const system = { identityId: `synthetic-drafting-pause-system-${run}`, recentMfa: true, verifiedAt: 0 },
      content = { identityId: `synthetic-drafting-pause-content-${run}`, recentMfa: true, verifiedAt: 0 };
    const fresh = <T extends { verifiedAt: number }>(actor: T) => ({ ...actor, verifiedAt: Date.now() });
    for (const [actor, area] of [
      [system, "system"],
      [content, "content"],
    ] as const)
      await db.execute(
        sql`insert into valo_staff_assignments(id,identity_id,role,active,granted_by,reason) values(${randomUUID()}::uuid,${actor.identityId},${area},true,'synthetic-ci','Controlled CI fixture only')`,
      );
    const reason = "Synthetic pause of the drafting assistant alone, for a CI test only.";
    // A complete invoice request from the frozen customer cases: nothing is missing, so the assistant
    // would be asked for it whenever it is on.
    const entry = (await prepareCustomerEvaluationPlan(null)).cases.find(
      (c) => c.caseId === "CAI-CAND-INV-01",
    )!;
    assert.equal(entry.classification, "provider_ready");
    // A stand-in for the assistant that counts each time it is asked and fails as an outage would.
    let attempts = 0;
    const outage: CustomerTransport = async () => {
      attempts++;
      throw Object.assign(Error("Synthetic provider outage"), { status: 503 });
    };
    const draft = () =>
      createCustomerAIDraft(a, { ...entry.input!, idempotencyKey: randomUUID() }, (input) =>
        organizeCustomerDraft(input, outage),
      );
    const disabled = "AI is disabled. The independent manual editor remains available.";
    const own = await createDocument(
      a,
      buildBusinessDraft({ ...entry.input!, contextLines: ["SYNTHETIC-DRAFTING-PAUSE"] }, null),
    );
    const oldFetch = globalThis.fetch;
    globalThis.fetch = forbidden;
    try {
      for (const workspace of [a, b]) assert.equal((await customerAIUsage(workspace)).enabled, true);
      const catalogue = await released.releasedCatalogue(),
        resources = await released.releasedResources();

      // Content staff are refused the pause, which records nothing and leaves the assistant on.
      const refusedKey = randomUUID();
      await assert.rejects(
        controls.actOnSourceControls(fresh(content), {
          action: "pause_service",
          service: "drafting",
          requestKey: refusedKey,
          reason,
        }),
        { status: 403 },
      );
      assert.equal(
        (await db.execute(sql`select 1 from valo_safety_control_audit where request_key=${refusedKey}::uuid`))
          .rows.length,
        0,
      );
      assert.equal((await customerAIUsage(a)).enabled, true);

      const paused = await controls.actOnSourceControls(fresh(system), {
        action: "pause_service",
        service: "drafting",
        requestKey: randomUUID(),
        reason,
      });
      try {
        // The pause alone turns the assistant off, in every workspace: the allowances still have room.
        for (const workspace of [a, b]) {
          const usage = await customerAIUsage(workspace);
          assert.ok(
            !usage.enabled &&
              usage.globalAvailable &&
              usage.workspaceUsed < usage.workspaceDailyLimit &&
              usage.manualFallbackAvailable,
            JSON.stringify(usage),
          );
        }
        // A draft request ends as the manual fallback, says so, and never asks the assistant.
        const refused = await draft();
        assert.equal(refused.status, "manual_fallback");
        assert.equal(refused.providerCalls, 0);
        assert.ok(refused.limitations.includes(disabled), refused.limitations.join(" | "));
        assert.equal(attempts, 0);
        // The editor saves by hand, and the workspace's data download has the edit.
        const before = await getDocument(a, own.id),
          edit = documentInput.parse({ title: before.title, content: before.content });
        edit.content.fields.notes += "\nSynthetic edit while the drafting assistant is paused.";
        const saved = await saveDocument(a, own.id, { ...edit, expectedRevision: before.revision });
        assert.equal(saved.revision, before.revision + 1);
        await withWorkspaceDataFile(a, async (path) => {
          const body = await readFile(path, "utf8");
          assert.ok(body.includes(own.id));
          assert.ok(body.includes("Synthetic edit while the drafting assistant is paused."));
        });
        // AI review of content and checkout go on: every managed AI call passes the all-AI gate, and
        // checkout its own, and neither reads the drafting pause.
        assert.equal(await withSafetyDispatch("ai", async () => "AI review runs"), "AI review runs");
        assert.equal(await withSafetyDispatch("checkout", async () => "checkout runs"), "checkout runs");
        // Free guidance reads as it did.
        assert.deepEqual(await released.releasedCatalogue(), catalogue);
        assert.deepEqual(await released.releasedResources(), resources);
        // The record: who paused it, why, the switch it set, and what it stops for customers.
        const [audit] = (
          await db.execute(
            sql`select actor_id,area,action,target,reason,current from valo_safety_control_audit where id=${paused.auditId}::uuid`,
          )
        ).rows as {
          actor_id: string;
          area: string;
          action: string;
          target: string;
          reason: string;
          current: {
            service: string;
            paused: boolean;
            customerImpact: { refused: string; unaffected: string };
          };
        }[];
        assert.equal(audit?.actor_id, system.identityId);
        assert.deepEqual(
          [audit.area, audit.action, audit.target, audit.reason],
          ["system", "pause_service", "customer_ai", reason],
        );
        assert.deepEqual([audit.current.service, audit.current.paused], ["drafting", true]);
        assert.match(audit.current.customerImpact.refused, /^new drafts from the drafting assistant/);
        assert.match(audit.current.customerImpact.unaffected, /^AI review of content/);
        const [switched] = (
          await db.execute(
            sql`select enabled,reason,actor_id from valo_safety_switches where key='customer_ai'`,
          )
        ).rows;
        assert.deepEqual(
          [switched?.enabled, switched?.reason, switched?.actor_id],
          [false, reason, system.identityId],
        );
        // The staff screen's list shows the pause apart from all AI's.
        const listed = await controls.sourceControls(fresh(system), "system");
        assert.equal(listed.services.find((service) => service.key === "customer_ai")?.enabled, false);
        assert.notEqual(listed.services.find((service) => service.key === "all_ai")?.enabled, false);
      } finally {
        await controls.actOnSourceControls(fresh(system), {
          action: "resume_service",
          service: "drafting",
          requestKey: randomUUID(),
          reason,
        });
      }

      // With the pause removed, the assistant is on again in every workspace, and the next request asks it
      // (the stand-in's outage then ends that request in the manual fallback).
      for (const workspace of [a, b]) assert.equal((await customerAIUsage(workspace)).enabled, true);
      const resumed = await draft();
      assert.equal(attempts, 1);
      assert.equal(resumed.status, "manual_fallback");
      assert.ok(!resumed.limitations.includes(disabled), resumed.limitations.join(" | "));
      assert.equal(realProviderCalls, 0);
    } finally {
      globalThis.fetch = oldFetch;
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
