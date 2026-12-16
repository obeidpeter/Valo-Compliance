import test from "node:test";
import assert from "node:assert/strict";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type RequestHandler } from "express";
import { LAUNCH_APPROVAL } from "@workspace/valo-core/launch-approval";
import { productionGate } from "./production-gate";

type Reply = { status: number; headers: IncomingHttpHeaders; body: unknown };

/** An approval as the owner's would read, for the tests of what the launch opens; the code's own is null. */
const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
const PROFILE_SETTINGS = [
  "NODE_ENV",
  "VALO_ENVIRONMENT",
  "REPLIT_DEPLOYMENT",
  "VALO_WORKER_TOPOLOGY",
] as const;
const REQUESTS = [
  ["GET", "/api/healthz"],
  ["GET", "/api/valo/catalogue"],
  ["POST", "/api/valo/support"],
  ["GET", "/templates"],
] as const;

function send(port: number, method: string, path: string) {
  return new Promise<Reply>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode!,
          headers: res.headers,
          body: JSON.parse(Buffer.concat(chunks).toString()) as unknown,
        }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

/** Each request's answer through the gate under these settings, with routes behind it that answer as the
 * app's would: the health check as its router does, everything else as served. */
async function through(
  gate: RequestHandler,
  env: Partial<Record<(typeof PROFILE_SETTINGS)[number], string>>,
) {
  const saved = PROFILE_SETTINGS.map((name) => [name, process.env[name]] as const);
  for (const name of PROFILE_SETTINGS) delete process.env[name];
  Object.assign(process.env, env);
  const app = express();
  app.use(gate);
  app.get("/api/healthz", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use((req, res) => {
    res.json({ served: req.path });
  });
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    const port = (server.address() as AddressInfo).port;
    const replies: Reply[] = [];
    for (const [method, path] of REQUESTS) replies.push(await send(port, method, path));
    return replies;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const [name, value] of saved)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
}

const served = (replies: Reply[]) =>
  replies.map((reply, i) => {
    assert.equal(reply.status, 200, REQUESTS[i]!.join(" "));
    return reply.body;
  });
const NOINDEX = "noindex, nofollow, noarchive";

test("Autoscale health reports the paused worker for both approved and rehearsal web requests", async () => {
  const env = { NODE_ENV: "production", VALO_WORKER_TOPOLOGY: "replit-autoscale-web" };
  for (const decision of [null, approval]) {
    const [health, ...rest] = await through(productionGate(decision), env);
    assert.equal(health!.status, 200);
    assert.equal(health!.headers["x-valo-worker"], "paused");
    for (const reply of rest) assert.equal(reply.status, decision ? 200 : 503);
  }
});

test("workspace preview health reports that its worker is paused", async () => {
  const [health, ...rest] = await through(productionGate(), {
    NODE_ENV: "development",
    VALO_ENVIRONMENT: "development",
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
  });
  assert.equal(health!.headers["x-valo-worker"], "paused");
  assert.ok(rest.every((reply) => reply.status === 200));
});

test("a production build serves only its health check until the owner's approval of the launch is in the code", async () => {
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
  ]) {
    const [health, ...rest] = await through(productionGate(null), env);
    assert.equal(health!.status, 200);
    assert.deepEqual(health!.body, {
      status: "ok",
      mode: "production-rehearsal",
      customerTrafficEnabled: false,
    });
    for (const reply of [health!, ...rest]) {
      assert.equal(reply.headers["x-robots-tag"], NOINDEX);
      assert.equal(reply.headers["cache-control"], "no-store");
    }
    for (const reply of rest) {
      assert.equal(reply.status, 503);
      assert.equal((reply.body as { code: string }).code, "PRODUCTION_REHEARSAL_ONLY");
    }
  }
});

test("a launched production serves as staging does, its health check answering as staging's, and keeps its answers out of search engines", async () => {
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    { NODE_ENV: "production", REPLIT_DEPLOYMENT: "1" },
  ]) {
    const replies = await through(productionGate(approval), env);
    assert.deepEqual(served(replies), [
      { status: "ok" },
      { served: "/api/valo/catalogue" },
      { served: "/api/valo/support" },
      { served: "/templates" },
    ]);
    for (const reply of replies) {
      assert.equal(reply.headers["x-robots-tag"], NOINDEX);
      assert.equal(reply.headers["cache-control"], undefined);
    }
  }
  // A production build whose settings name another profile stays shut, approved or not.
  for (const reply of (
    await through(productionGate(approval), { NODE_ENV: "production", VALO_ENVIRONMENT: "preview" })
  ).slice(1))
    assert.equal(reply.status, 503);
});

test("staging and development pass the gate untouched, with or without the approval", async () => {
  for (const env of [{ NODE_ENV: "production", VALO_ENVIRONMENT: "staging" }, { NODE_ENV: "development" }])
    for (const given of [null, approval]) {
      const replies = await through(productionGate(given), env);
      assert.equal(served(replies).length, REQUESTS.length);
      for (const reply of replies)
        assert.equal(reply.headers["x-robots-tag"], undefined, JSON.stringify(env));
    }
});

test("the gate reads the approval in the code unless a test passes one", async () => {
  const env = { NODE_ENV: "production" };
  const statuses = (replies: Reply[]) => replies.map((reply) => [reply.status, reply.body]);
  assert.deepEqual(
    statuses(await through(productionGate(), env)),
    statuses(await through(productionGate(LAUNCH_APPROVAL), env)),
  );
});
