import { after, test } from "node:test";
import { sql } from "drizzle-orm";
import {
  GetPrivacyCaseResponse,
  ListPrivacyCasesResponse,
  ListPrivacyHoldsResponse,
  PlacePrivacyHoldResponse,
  ReleasePrivacyHoldResponse,
} from "@workspace/api-zod";
import assert from "node:assert/strict";
import express from "express";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import {
  db,
  pool,
  valoStaffAssignments,
  valoPrivacyCases,
  valoPrivacyEvents,
  valoPrivacyTombstones,
  valoPrivacyErasureObjects,
  valoPrivacyHolds,
  valoStaffAccessAudit,
  valoWorkspaces,
  valoMemberships,
  valoSupportTickets,
  valoEvents,
} from "@workspace/db";
import {
  createPrivacyHoldsRouter,
  createPrivacyOperationsRouter,
  createPrivacyRequesterRouter,
  customerAccessRouter,
} from "./valo-customer-access";
import { makeVerifiedStaffSession } from "../platform/valo-managed-session";
import { createPrivacyCase, confirmPrivacyCase } from "../modules/privacy/valo-privacy";
import { resolveWorkspace } from "../modules/workspaces";
import { ValoProblem } from "../platform/valo-problem";

// The pool closes once, after every test in this file.
after(async () => {
  if (process.env.VALO_RUN_DB_TESTS === "synthetic-development-only") await pool.end();
});

test(
  "actual HTTP privacy routes apply an independent privacy role and fresh MFA",
  {
    skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only",
    timeout: 30000,
  },
  async (t) => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.ok(!process.env.REPLIT_DEPLOYMENT);
    const tag = randomUUID(),
      owner = await resolveWorkspace(`synthetic-http-privacy-${tag}`);
    const other = await resolveWorkspace(`synthetic-http-other-${tag}`);
    const quarantinedOwner = await resolveWorkspace(`synthetic-http-quarantine-${tag}`);
    const roles = ["privacy", "finance", "revoked", "stale"].map((x) => `synthetic-http-${x}-${tag}`);
    let sessionRevoked = false,
      emailVerified = true,
      sessionMismatch = false;
    const app = express();
    app.use(express.json());
    let requesterRevoked = false;
    app.use(
      "/customer/workspace/privacy-cases",
      createPrivacyRequesterRouter(
        makeVerifiedStaffSession({
          auth: (req) => {
            const selected = req.header("x-test-customer"),
              id =
                selected === "owner"
                  ? owner.identityId
                  : selected === "other"
                    ? other.identityId
                    : selected === "quarantined"
                      ? quarantinedOwner.identityId
                      : null;
            return { userId: id, sessionId: id ? `requester:${id}` : null, has: () => false };
          },
          session: async (id) => ({
            status: requesterRevoked ? "revoked" : "active",
            userId: id.slice("requester:".length),
          }),
          user: async (id) => ({
            id,
            banned: false,
            locked: false,
            primaryEmailAddressId: "primary",
            emailAddresses: [
              {
                id: "primary",
                emailAddress: "synthetic-staff@example.invalid",
                verification: { status: "verified" },
              },
            ],
          }),
        }),
      ),
    );
    app.use(
      "/customer",
      (req, res, next) => {
        // Explicit controlled fixture identity transport, never production auth.
        const selected = req.header("x-test-customer");
        if (selected !== "owner" && selected !== "other") {
          res.status(401).json({ message: "Controlled customer identity required" });
          return;
        }
        res.locals.valoActor = selected === "owner" ? owner : other;
        res.locals.valoContactEmail = "synthetic@example.invalid";
        next();
      },
      customerAccessRouter,
    );
    app.use(
      "/admin/privacy-cases",
      createPrivacyOperationsRouter(
        makeVerifiedStaffSession({
          auth: (req) => {
            const raw = req.header("x-test-identity"),
              id = raw && roles.includes(raw) ? raw : null;
            return {
              userId: id,
              sessionId: id ? `controlled-session:${id}` : null,
              sessionClaims: { fva: id && !id.includes("stale") ? [0, 0] : [0, -1] },
              has: () => Boolean(id && !id.includes("stale")),
            };
          },
          session: async (id) => ({
            status: sessionRevoked ? "revoked" : "active",
            userId: sessionMismatch ? "different-user" : id.slice("controlled-session:".length),
          }),
          user: async (id) => ({
            id,
            banned: false,
            locked: false,
            twoFactorEnabled: true,
            primaryEmailAddressId: "controlled-primary",
            emailAddresses: [
              {
                id: "controlled-primary",
                emailAddress: "synthetic-staff@example.invalid",
                verification: { status: emailVerified ? "verified" : "unverified" },
              },
            ],
          }),
        }),
      ),
    );
    app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res
        .status(err instanceof ValoProblem ? err.status : 503)
        .json({ error: err instanceof Error ? err.message : "unavailable" });
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("HTTP_LISTENER_UNAVAILABLE");
    const base = `http://127.0.0.1:${address.port}`;
    const previousOrigin = process.env.VALO_TRUSTED_ORIGIN;
    process.env.VALO_TRUSTED_ORIGIN = base;
    let caseId = "";
    try {
      for (const [index, role] of (["privacy", "finance", "privacy", "privacy"] as const).entries()) {
        await db.insert(valoStaffAssignments).values({
          id: randomUUID(),
          identityId: roles[index]!,
          role,
          active: index !== 2,
          grantedBy: "controlled-fixture",
          reason: "HTTP role-separation regression",
        });
      }
      const created = await createPrivacyCase(owner, "synthetic@example.invalid", {
        kind: "deletion",
        idempotencyKey: randomUUID(),
        message: "Controlled HTTP privacy request.",
        acknowledgement: true,
      });
      caseId = created.reference.slice(5);
      let beforeVerification = 1;
      await t.test("information replies do not substitute for owner verification", async () => {
        const ask = await fetch(`${base}/admin/privacy-cases/${caseId}/action`, {
          method: "POST",
          headers: { Origin: base, "Content-Type": "application/json", "x-test-identity": roles[0] },
          body: JSON.stringify({
            action: "request_information",
            expectedVersion: 1,
            reason: "Clarify the scope before owner verification.",
          }),
        });
        const waiting = GetPrivacyCaseResponse.parse(await ask.json());
        assert.equal(ask.status, 200);
        const reply = (message: string) =>
          fetch(`${base}/customer/workspace/privacy-cases/${caseId}/respond`, {
            method: "POST",
            headers: { Origin: base, "Content-Type": "application/json", "x-test-customer": "owner" },
            body: JSON.stringify({ expectedVersion: waiting.request.version, message }),
          });
        assert.equal((await reply("          ")).status, 422);
        const response = await reply("Controlled scope clarification; this does not confirm identity.");
        const answered = GetPrivacyCaseResponse.parse(await response.json());
        assert.equal(response.status, 200);
        assert.equal(answered.request.status, "awaiting_verification");
        assert.equal(answered.request.verifiedAt, null);
        beforeVerification = answered.request.version;
      });
      const verified = await confirmPrivacyCase(owner, caseId, {
        expectedVersion: beforeVerification,
        acknowledgement: true,
      });
      const request = (identity?: string, method = "GET", body?: object, origin = base) =>
        fetch(`${base}/admin/privacy-cases${method === "POST" ? `/${caseId}/action` : ""}`, {
          method,
          headers: {
            "Content-Type": "application/json",
            Origin: origin,
            ...(identity ? { "x-test-identity": identity } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      await t.test("privacy-only identity can read and claim; finance-only cannot", async () => {
        assert.equal((await request()).status, 401);
        assert.equal((await request(roles[1])).status, 403);
        assert.equal((await request(roles[0])).status, 200);
        const res = await request(roles[0], "POST", {
          action: "claim",
          expectedVersion: verified.request.version,
          reason: "Assigned to a controlled privacy-only operator.",
        });
        assert.equal(res.status, 200);
        const detail = (await res.json()) as { request: { status: string; version: number } };
        assert.equal(detail.request.status, "assigned");
        assert.equal(
          (
            await request(roles[1], "POST", {
              action: "hold",
              expectedVersion: detail.request.version,
              reason: "Finance must not control privacy requests.",
            })
          ).status,
          403,
        );
      });
      await t.test(
        "read-only inspection and customer replies preserve verification and deduplicate actual HTTP writes",
        async () => {
          const inspect = () =>
            fetch(`${base}/admin/privacy-cases/${caseId}`, { headers: { "x-test-identity": roles[0] } });
          const initial = GetPrivacyCaseResponse.parse(await (await inspect()).json());
          assert.ok(initial.availableActions?.includes("request_information"));
          assert.ok(initial.availableActions?.includes("start_erasure"));
          const version = initial.request.version,
            verifiedAt = initial.request.verifiedAt;
          assert.equal(GetPrivacyCaseResponse.parse(await (await inspect()).json()).request.version, version);
          assert.equal(
            (
              await fetch(`${base}/admin/privacy-cases/${caseId}`, {
                headers: { "x-test-identity": roles[1] },
              })
            ).status,
            403,
          );
          const ask = await request(roles[0], "POST", {
            action: "request_information",
            expectedVersion: version,
            reason: "Please describe the exact synthetic data scope to remove.",
          });
          const waiting = GetPrivacyCaseResponse.parse(await ask.json());
          assert.equal(ask.status, 200);
          assert.equal(waiting.mayRespond, true);
          const message = "SYNTHETIC-PRIVATE-REPLY: remove the draft profile and generated files only.";
          assert.equal(
            (
              await fetch(`${base}/customer/workspace/privacy-cases/${caseId}/respond`, {
                method: "POST",
                headers: { Origin: base, "Content-Type": "application/json", "x-test-customer": "other" },
                body: JSON.stringify({ expectedVersion: waiting.request.version, message }),
              })
            ).status,
            404,
          );
          const reply = (body: object, id = caseId) =>
            fetch(`${base}/customer/workspace/privacy-cases/${id}/respond`, {
              method: "POST",
              headers: { Origin: base, "Content-Type": "application/json", "x-test-customer": "owner" },
              body: JSON.stringify(body),
            });
          const repeated = await Promise.all([
            reply({ expectedVersion: waiting.request.version, message }),
            reply({ expectedVersion: waiting.request.version, message }),
          ]);
          assert.ok(repeated.every((r) => r.status === 200));
          const answered = GetPrivacyCaseResponse.parse(await repeated[0].json());
          assert.equal(answered.request.status, "assigned");
          assert.equal(answered.request.verifiedAt, verifiedAt);
          assert.equal(answered.messages.length, 2);
          assert.equal(answered.messages.filter((m: { body: string }) => m.body === message).length, 1);
          assert.ok(
            answered.events.every((e: { reason: string }) => !e.reason.includes("SYNTHETIC-PRIVATE-REPLY")),
          );
          assert.equal(
            (
              await reply({
                expectedVersion: waiting.request.version,
                message: "A different stale reply must not silently replace the first one.",
              })
            ).status,
            409,
          );
          const inspected = GetPrivacyCaseResponse.parse(await (await inspect()).json());
          assert.equal(inspected.messages.filter((m: { body: string }) => m.body === message).length, 1);
        },
      );
      await t.test(
        "quarantined verified requester can answer without restored workspace membership",
        async () => {
          const created = await createPrivacyCase(quarantinedOwner, "synthetic@example.invalid", {
            kind: "deletion",
            idempotencyKey: randomUUID(),
            message: "Fresh post-quarantine HTTP fixture, distinct from quota/race fixtures.",
            acknowledgement: true,
          });
          const id = created.reference.slice(5);
          const verified = await confirmPrivacyCase(quarantinedOwner, id, {
            expectedVersion: 1,
            acknowledgement: true,
          });
          const action = (data: object) =>
            fetch(`${base}/admin/privacy-cases/${id}/action`, {
              method: "POST",
              headers: { Origin: base, "Content-Type": "application/json", "x-test-identity": roles[0] },
              body: JSON.stringify(data),
            });
          const claimed = await action({
            action: "claim",
            expectedVersion: verified.request.version,
            reason: "Assign the independent synthetic quarantine fixture.",
          });
          assert.equal(claimed.status, 200);
          const before = GetPrivacyCaseResponse.parse(await claimed.json());
          const started = await action({
            action: "start_erasure",
            expectedVersion: before.request.version,
            acknowledgement: true,
            reason: "Quarantine only this fresh synthetic HTTP fixture.",
          });
          assert.equal(started.status, 200);
          const quarantined = GetPrivacyCaseResponse.parse(await started.json());
          const asked = await action({
            action: "request_information",
            expectedVersion: quarantined.request.version,
            reason: "Clarify the retained processing scope after workspace quarantine.",
          });
          assert.equal(asked.status, 200);
          const waiting = GetPrivacyCaseResponse.parse(await asked.json());
          const read = (customer: string) =>
            fetch(`${base}/customer/workspace/privacy-cases/${id}`, {
              headers: { "x-test-customer": customer },
            });
          assert.equal((await read("other")).status, 404);
          requesterRevoked = true;
          assert.equal((await read("quarantined")).status, 403);
          requesterRevoked = false;
          const visible = GetPrivacyCaseResponse.parse(await (await read("quarantined")).json());
          assert.equal(visible.mayRespond, true);
          const listed = await fetch(`${base}/customer/workspace/privacy-cases`, {
            headers: { "x-test-customer": "quarantined" },
          });
          assert.equal(listed.status, 200);
          const cases = ListPrivacyCasesResponse.parse(await listed.json());
          assert.deepEqual(
            cases.map((c) => c.id),
            [id],
          );
          const send = () =>
            fetch(`${base}/customer/workspace/privacy-cases/${id}/respond`, {
              method: "POST",
              headers: { Origin: base, "Content-Type": "application/json", "x-test-customer": "quarantined" },
              body: JSON.stringify({
                expectedVersion: waiting.request.version,
                message: "Please retain only the minimum processing evidence.",
              }),
            });
          const response = await send();
          assert.equal(response.status, 200);
          const answered = GetPrivacyCaseResponse.parse(await response.json());
          assert.equal(answered.request.status, "assigned");
          assert.equal((await send()).status, 200);
          const members = await db
            .select()
            .from(valoMemberships)
            .where(eq(valoMemberships.workspaceId, quarantinedOwner.workspaceId));
          assert.equal(
            members.every((m) => m.active === "no"),
            true,
          );
        },
      );
      await t.test("revoked and stale-MFA privacy identities fail on the HTTP route", async () => {
        assert.equal((await request(roles[2])).status, 403);
        assert.equal((await request(roles[3])).status, 403);
        sessionRevoked = true;
        assert.equal((await request(roles[0])).status, 403);
        sessionRevoked = false;
        emailVerified = false;
        assert.equal((await request(roles[0])).status, 403);
        emailVerified = true;
        sessionMismatch = true;
        assert.equal((await request(roles[0])).status, 403);
        sessionMismatch = false;
        await db
          .update(valoStaffAssignments)
          .set({ active: false })
          .where(eq(valoStaffAssignments.identityId, roles[0]!));
        assert.equal((await request(roles[0])).status, 403);
      });
      await t.test("hostile origin never reaches the privacy mutation", async () => {
        // Isolate the origin boundary: this same actor/session/body must succeed
        // from the configured origin, not fail earlier on role or stale revision.
        await db
          .update(valoStaffAssignments)
          .set({ active: true })
          .where(eq(valoStaffAssignments.identityId, roles[0]!));
        const inspect = await fetch(`${base}/admin/privacy-cases/${caseId}`, {
          headers: { "x-test-identity": roles[0] },
        });
        assert.equal(inspect.status, 200);
        // The read is recorded with the case it read (ADM-009).
        assert.ok(
          (
            await db
              .select({ object: valoStaffAccessAudit.object })
              .from(valoStaffAccessAudit)
              .where(eq(valoStaffAccessAudit.actorId, roles[0]!))
          ).some((row) => row.object === `privacy_case:${caseId}`),
        );
        const current = GetPrivacyCaseResponse.parse(await inspect.json());
        assert.ok(current.availableActions?.includes("hold"));
        const snapshot = async () => ({
          cases: await db.select().from(valoPrivacyCases).where(eq(valoPrivacyCases.id, caseId)),
          events: await db
            .select()
            .from(valoPrivacyEvents)
            .where(eq(valoPrivacyEvents.caseId, caseId))
            .orderBy(valoPrivacyEvents.sequence),
          access: await db
            .select()
            .from(valoStaffAccessAudit)
            .where(eq(valoStaffAccessAudit.actorId, roles[0]!)),
        });
        const before = await snapshot(),
          body = {
            action: "hold",
            expectedVersion: current.request.version,
            reason: "Controlled origin-specific privacy transition.",
          };
        const r = await request(roles[0], "POST", body, "https://hostile.synthetic.invalid");
        assert.equal(r.status, 403);
        assert.deepEqual(await snapshot(), before);
        const positive = await request(roles[0], "POST", body, base);
        assert.equal(positive.status, 200);
        const held = GetPrivacyCaseResponse.parse(await positive.json());
        assert.equal(held.request.status, "held");
        assert.equal(held.request.version, current.request.version + 1);
        assert.equal((await snapshot()).events.length, before.events.length + 1);
      });
    } finally {
      await db.execute(
        sql`DELETE FROM valo_privacy_messages WHERE workspace_id IN (${owner.workspaceId}::uuid,${quarantinedOwner.workspaceId}::uuid)`,
      );
      await db.execute(sql`DELETE FROM valo_memberships WHERE workspace_id=${other.workspaceId}::uuid`);
      await db.execute(sql`DELETE FROM valo_workspaces WHERE id=${other.workspaceId}::uuid`);
      if (previousOrigin === undefined) delete process.env.VALO_TRUSTED_ORIGIN;
      else process.env.VALO_TRUSTED_ORIGIN = previousOrigin;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      for (const table of [
        valoPrivacyErasureObjects,
        valoPrivacyEvents,
        valoPrivacyTombstones,
        valoPrivacyCases,
        valoSupportTickets,
        valoEvents,
        valoMemberships,
      ])
        await db
          .delete(table)
          .where(inArray(table.workspaceId, [owner.workspaceId, quarantinedOwner.workspaceId]));
      await db.delete(valoStaffAccessAudit).where(inArray(valoStaffAccessAudit.actorId, roles));
      await db.delete(valoStaffAssignments).where(inArray(valoStaffAssignments.identityId, roles));
      await db
        .delete(valoWorkspaces)
        .where(inArray(valoWorkspaces.id, [owner.workspaceId, quarantinedOwner.workspaceId]));
    }
  },
);

// PRV-003 (docs/architecture/privacy-requests.md, slice 4): a hold of its own on a workspace is placed, listed
// and released through its own routes, behind the same privacy role and fresh-MFA gate as the privacy
// queue, and changed only from the trusted origin.
test(
  "actual HTTP routes place, list and release a hold of its own on a workspace, for privacy staff alone and from the trusted origin",
  {
    skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only",
    timeout: 30000,
  },
  async () => {
    assert.equal(process.env.NODE_ENV, "development");
    assert.ok(!process.env.REPLIT_DEPLOYMENT);
    const tag = randomUUID(),
      owner = await resolveWorkspace(`synthetic-http-hold-${tag}`);
    const [placer, releaser, finance] = ["placer", "releaser", "finance"].map(
      (x) => `synthetic-http-hold-${x}-${tag}`,
    ) as [string, string, string];
    const app = express();
    app.use(express.json());
    app.use(
      "/admin/privacy-holds",
      createPrivacyHoldsRouter(
        makeVerifiedStaffSession({
          auth: (req) => {
            const raw = req.header("x-test-identity"),
              id = raw && [placer, releaser, finance].includes(raw) ? raw : null;
            return {
              userId: id,
              sessionId: id ? `controlled-session:${id}` : null,
              sessionClaims: { fva: [0, 0] },
              has: () => Boolean(id),
            };
          },
          session: async (id) => ({ status: "active", userId: id.slice("controlled-session:".length) }),
          user: async (id) => ({
            id,
            banned: false,
            locked: false,
            twoFactorEnabled: true,
            primaryEmailAddressId: "controlled-primary",
            emailAddresses: [
              {
                id: "controlled-primary",
                emailAddress: "synthetic-staff@example.invalid",
                verification: { status: "verified" },
              },
            ],
          }),
        }),
      ),
    );
    app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res
        .status(err instanceof ValoProblem ? err.status : 503)
        .json({ error: err instanceof Error ? err.message : "unavailable" });
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    if (!address || typeof address === "string") throw Error("HTTP_LISTENER_UNAVAILABLE");
    const base = `http://127.0.0.1:${address.port}`;
    const previousOrigin = process.env.VALO_TRUSTED_ORIGIN;
    process.env.VALO_TRUSTED_ORIGIN = base;
    const reason = "Synthetic: a controlled HTTP hold on a workspace.";
    const send = (identity: string, path = "", body?: object, origin = base) =>
      fetch(`${base}/admin/privacy-holds${path}`, {
        method: body ? "POST" : "GET",
        headers: { "x-test-identity": identity, "content-type": "application/json", Origin: origin },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    try {
      for (const [identityId, role] of [
        [placer, "privacy"],
        [releaser, "privacy"],
        [finance, "finance"],
      ] as const)
        await db.insert(valoStaffAssignments).values({
          id: randomUUID(),
          identityId,
          role,
          grantedBy: "controlled-fixture",
          reason: "HTTP workspace hold regression",
        });
      // Other staff roles and a hostile origin are refused, and place nothing.
      assert.equal((await send(finance)).status, 403);
      assert.equal((await send(finance, "", { workspaceId: owner.workspaceId, reason })).status, 403);
      assert.equal(
        (
          await send(
            placer,
            "",
            { workspaceId: owner.workspaceId, reason },
            "https://hostile.example.invalid",
          )
        ).status,
        403,
      );
      assert.deepEqual(
        await db.select().from(valoPrivacyHolds).where(eq(valoPrivacyHolds.workspaceId, owner.workspaceId)),
        [],
      );
      const placed = await send(placer, "", { workspaceId: owner.workspaceId, reason });
      assert.equal(placed.status, 200);
      assert.equal(placed.headers.get("cache-control"), "private, no-store");
      const hold = PlacePrivacyHoldResponse.parse(await placed.json());
      assert.equal((await send(placer, "", { workspaceId: owner.workspaceId, reason })).status, 409);
      const listed = ListPrivacyHoldsResponse.parse(await (await send(releaser)).json());
      assert.equal(listed.ready, true);
      assert.deepEqual(
        listed.items.filter((item) => item.id === hold.id).map((item) => [item.reason, item.placedByYou]),
        [[reason, false]],
      );
      // The member who placed it does not release it; another member does, once.
      assert.equal((await send(placer, `/${hold.id}/release`, { reason })).status, 403);
      const released = await send(releaser, `/${hold.id}/release`, { reason });
      assert.equal(released.status, 200);
      assert.equal(ReleasePrivacyHoldResponse.parse(await released.json()).released, true);
      assert.equal((await send(releaser, `/${hold.id}/release`, { reason })).status, 409);
    } finally {
      if (previousOrigin === undefined) delete process.env.VALO_TRUSTED_ORIGIN;
      else process.env.VALO_TRUSTED_ORIGIN = previousOrigin;
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
      // A synthetic workspace's holds are removed with their triggers on.
      await db.delete(valoPrivacyHolds).where(eq(valoPrivacyHolds.workspaceId, owner.workspaceId));
      await db.delete(valoMemberships).where(eq(valoMemberships.workspaceId, owner.workspaceId));
      await db.delete(valoEvents).where(eq(valoEvents.workspaceId, owner.workspaceId));
      await db
        .delete(valoStaffAccessAudit)
        .where(inArray(valoStaffAccessAudit.actorId, [placer, releaser, finance]));
      await db
        .delete(valoStaffAssignments)
        .where(inArray(valoStaffAssignments.identityId, [placer, releaser, finance]));
      await db.delete(valoWorkspaces).where(eq(valoWorkspaces.id, owner.workspaceId));
    }
  },
);
