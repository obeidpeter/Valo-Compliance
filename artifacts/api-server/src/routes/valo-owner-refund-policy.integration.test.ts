import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { asc, eq } from "drizzle-orm";
import {
  ListOwnerRefundPolicyResponse,
  PreviewOwnerRefundPolicyResponse,
  RecordOwnerRefundPolicyResponse,
} from "@workspace/api-zod";
import { sha256 } from "@workspace/valo-core";
import { ValoProblem } from "../platform/valo-problem";

/**
 * Valo's refund policy over HTTP (docs/architecture/live-payments.md, slice 2c; PAY-008). The words are the owner's
 * to write; these are synthetic. A version is never removed, so this leaves none scheduled to start later, which
 * would hold back the next test's version until it started: the one it schedules starts within seconds, and the
 * test waits for it.
 */
test(
  "only the recently verified development owner reads, previews and records a version of Valo's refund policy, from Valo's own pages; a label is used once, the open version closes when the next one starts, and a customer request reads the version in effect",
  { timeout: 90000 },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(process.env.DATABASE_URL!).hostname));
    const {
      db,
      pool,
      runInWorkspaceScope,
      valoSalePolicies: policies,
      valoStaffAssignments: roles,
      valoStaffRoleChanges: audit,
    } = await import("@workspace/db");
    const { makeStaffGate } = await import("../middlewares/valo-staff-gate");
    const { createOwnerRefundPolicyRouter } = await import("./valo-owner-refund-policy");
    const { resolveWorkspace } = await import("../modules/workspaces");
    const { refundPolicyWordsInEffect } = await import("../modules/commerce/refund-policy");
    const id = randomUUID(),
      tag = id.slice(0, 8),
      owner = "synthetic-refund-policy-owner-" + id,
      system = "synthetic-refund-policy-system-" + id,
      editor = "synthetic-refund-policy-editor-" + id,
      assignment = randomUUID();
    await db.insert(roles).values(
      [
        { id: assignment, identityId: owner, role: "system" as const },
        { id: randomUUID(), identityId: system, role: "system" as const },
        { id: randomUUID(), identityId: editor, role: "content" as const },
      ].map((row) => ({
        ...row,
        grantedBy: "synthetic operator",
        reason: "Synthetic refund policy route test",
      })),
    );
    // The development owner is the identity the operator bootstrap granted (decision 0018).
    await db.insert(audit).values({
      id: randomUUID(),
      requestKey: randomUUID(),
      inputHash: sha256("synthetic"),
      actorId: "operator-bootstrap:synthetic",
      actorAssignmentId: assignment,
      assignmentId: assignment,
      targetIdentityId: owner,
      action: "grant",
      role: "system",
      reason: "Synthetic refund policy owner fixture",
      after: { active: true },
      targetVerifiedAt: new Date(),
    });
    const authenticate = async (req: Request) => {
      const identityId = req.get("x-test-identity");
      if (!identityId) throw new ValoProblem(401, "Sign in.");
      return {
        identityId,
        mfaEnrolled: true,
        recentMfa: req.get("x-test-mfa") !== "stale",
        verifiedAt: Date.now(),
      };
    };
    const app = express();
    app.use(express.json({ limit: "128kb", inflate: false }));
    app.use("/admin", makeStaffGate(authenticate));
    app.use(createOwnerRefundPolicyRouter(authenticate));
    app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) =>
      res.status(err.status ?? (err.name === "ZodError" ? 422 : 500)).json({ error: err.message }),
    );
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((ok) => server.once("listening", ok));
    const origin = "http://127.0.0.1:" + String((server.address() as AddressInfo).port);
    const oldOrigin = process.env.VALO_TRUSTED_ORIGIN;
    process.env.VALO_TRUSTED_ORIGIN = origin;
    t.after(async () => {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      if (oldOrigin === undefined) delete process.env.VALO_TRUSTED_ORIGIN;
      else process.env.VALO_TRUSTED_ORIGIN = oldOrigin;
      for (const identity of [owner, system, editor])
        await db.update(roles).set({ active: false }).where(eq(roles.identityId, identity));
      await pool.end();
    });
    const call = (path: string, body?: unknown, actor = owner, extra: Record<string, string> = {}) =>
      fetch(origin + path, {
        method: body === undefined ? "GET" : "POST",
        headers: { origin, "x-test-identity": actor, "content-type": "application/json", ...extra },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    const path = "/admin/owner-refund-policy";
    const terms = (version: string, words: string, from = "now") => ({ version, words, from });
    const preview = async (body: ReturnType<typeof terms>) => {
      const answer = await call(path + "/previews", body);
      assert.equal(answer.status, 200);
      return PreviewOwnerRefundPolicyResponse.parse(await answer.json());
    };
    const versions = async () =>
      ListOwnerRefundPolicyResponse.parse(await (await call(path)).json()).versions;
    const stored = async () => (await db.select({ id: policies.id }).from(policies)).length;
    const reader = await resolveWorkspace("synthetic-refund-policy-reader-" + id);
    const inEffect = () =>
      runInWorkspaceScope(reader.workspaceId, () => db.transaction((tx) => refundPolicyWordsInEffect(tx)));
    const wordsOne = "Synthetic refund policy words, version one, as the owner approves them.";
    const one = terms(`synthetic-policy-${tag}-1`, wordsOne);

    // Only the recently verified development owner reads, previews or records a version.
    for (const [who, headers] of [
      [editor, {}],
      [system, {}],
      [owner, { "x-test-mfa": "stale" }],
    ] as const) {
      assert.equal((await call(path, undefined, who, headers)).status, 403);
      assert.equal((await call(path + "/previews", one, who, headers)).status, 403);
      const confirm = "0".repeat(64);
      assert.equal(
        (await call(path, { ...one, reference: "synthetic-approval", confirm }, who, headers)).status,
        403,
      );
    }
    const listed = await call(path);
    assert.equal(listed.status, 200);
    assert.equal(listed.headers.get("cache-control"), "private, no-store");
    const before = ListOwnerRefundPolicyResponse.parse(await listed.json()).versions;

    // From another site a write is refused; a label the test policy could have, words too short, a start without
    // its offset, or anything more, is refused.
    assert.equal(
      (await call(path + "/previews", one, owner, { origin: "https://hostile.invalid" })).status,
      403,
    );
    for (const malformed of [
      terms("test-refund-v2", wordsOne),
      terms(one.version, "Too short."),
      terms(one.version, wordsOne, "2026-12-01T00:00:00"),
      { ...one, synthetic: true },
    ])
      assert.equal((await call(path + "/previews", malformed)).status, 422, JSON.stringify(malformed));

    // A preview gives the exact terms, the checksum of the words and the checksum to confirm, and writes nothing.
    const count = await stored();
    const shown = await preview(one);
    assert.deepEqual(shown.terms, one);
    assert.equal(shown.wordsSha256, sha256(wordsOne));
    assert.equal(await stored(), count);

    // Recording needs the checksum of exactly these terms, from the owner, from Valo's own pages.
    const approval = { reference: "synthetic-refund-policy-approval-1", confirm: shown.checksum };
    assert.equal((await call(path, { ...one, words: wordsOne + " More.", ...approval })).status, 409);
    assert.equal((await call(path, { ...one, ...approval }, system)).status, 403);
    assert.equal(
      (await call(path, { ...one, ...approval }, owner, { origin: "https://hostile.invalid" })).status,
      403,
    );
    assert.equal(await stored(), count);
    const recorded = await call(path, { ...one, ...approval });
    assert.equal(recorded.status, 200);
    const first = RecordOwnerRefundPolicyResponse.parse(await recorded.json());
    assert.equal(first.version, one.version);
    // The version open before closes as this one starts.
    assert.deepEqual(
      first.closed.map((closed) => closed.version),
      before.filter((version) => version.to === null).map((version) => version.version),
    );
    const [row] = await db.select().from(policies).where(eq(policies.id, first.policyId));
    // The owner's own sign-in is the approval's author, and the words are kept with their checksum.
    assert.equal(
      row?.approvalReference,
      `synthetic-refund-policy-approval-1 (approved by the development owner, ${owner})`,
    );
    assert.equal(row?.words, wordsOne);
    assert.equal(row?.wordsSha256, sha256(wordsOne));
    assert.deepEqual((await versions())[0], {
      policyId: first.policyId,
      version: one.version,
      words: wordsOne,
      wordsSha256: sha256(wordsOne),
      approvalReference: row!.approvalReference,
      from: row!.effectiveFrom,
      to: null,
    });

    // A customer request reads the version in effect through the database's reader, and never the table.
    assert.deepEqual(await inEffect(), { version: one.version, words: wordsOne });
    await assert.rejects(
      runInWorkspaceScope(reader.workspaceId, () => db.transaction((tx) => tx.select().from(policies))),
      (error: Error & { cause?: Error }) =>
        /permission denied for table valo_sale_policies/.test(String(error.cause?.message)),
    );

    // A label is used once.
    const reused = terms(one.version, wordsOne + " Again.");
    const reusedPreview = await preview(reused);
    const taken = await call(path, {
      ...reused,
      reference: "synthetic-refund-policy-approval-2",
      confirm: reusedPreview.checksum,
    });
    assert.equal(taken.status, 409);
    assert.match(((await taken.json()) as { error: string }).error, /has this label already/);

    // The next version, from a time with its offset, is listed with its start and is not in effect before it; a
    // version that would start before it is refused; and the open version closes when it starts.
    const start = new Date(Date.now() + 8000).toISOString();
    const two = terms(
      `synthetic-policy-${tag}-2`,
      "Synthetic refund policy words, version two, from later.",
      start,
    );
    const later = await preview(two);
    const scheduledAnswer = await call(path, {
      ...two,
      reference: "synthetic-refund-policy-approval-3",
      confirm: later.checksum,
    });
    assert.equal(scheduledAnswer.status, 200);
    const second = RecordOwnerRefundPolicyResponse.parse(await scheduledAnswer.json());
    assert.equal(+new Date(second.from), +new Date(start));
    assert.deepEqual(second.closed, [{ policyId: first.policyId, version: one.version }]);
    assert.deepEqual(
      (await versions())
        .slice(0, 2)
        .map((version) => [version.version, +version.from, version.to === null ? null : +version.to]),
      [
        [two.version, +new Date(start), null],
        [one.version, +row!.effectiveFrom, +new Date(start)],
      ],
    );
    assert.deepEqual(await inEffect(), { version: one.version, words: wordsOne });
    const now = terms(
      `synthetic-policy-${tag}-3`,
      "Synthetic refund policy words that would start before it.",
    );
    const nowPreview = await preview(now);
    const early = await call(path, {
      ...now,
      reference: "synthetic-refund-policy-approval-4",
      confirm: nowPreview.checksum,
    });
    assert.equal(early.status, 409);
    assert.match(((await early.json()) as { error: string }).error, /already starts at/);
    // Once its start has passed, the next version is the one in effect.
    const deadline = Date.now() + 30_000;
    while ((await inEffect())?.version !== two.version) {
      assert.ok(Date.now() < deadline, "the scheduled version started");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.deepEqual(await inEffect(), { version: two.version, words: two.words });
    const [closed] = await db.select().from(policies).where(eq(policies.id, first.policyId));
    assert.equal(+closed!.effectiveTo!, +new Date(start));
    // Each version of the policy is listed, the newest first, and none was removed.
    assert.deepEqual(
      (await db.select({ version: policies.version }).from(policies).orderBy(asc(policies.effectiveFrom)))
        .map((stored) => stored.version)
        .slice(-2),
      [one.version, two.version],
    );
  },
);
