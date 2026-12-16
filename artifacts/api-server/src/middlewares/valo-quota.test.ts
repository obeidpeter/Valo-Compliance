import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";
import { quotaSubjectHash } from "../lib/valo-quota";
import { makeReadiness } from "../platform/readiness";
import { makeRequestReadQuota } from "./valo-quota";

const secret = "synthetic-session-secret-for-quota-tests-0001";
const hash = (kind: "ip" | "user", subject: string) => quotaSubjectHash(secret, kind, subject);

/** The read limit in front of a small app, with the quota store and the identity provider stood in. */
async function app(
  t: test.TestContext,
  options: { trustProxy?: string[]; signedIn?: string; deny?: string[] } = {},
) {
  const counted: { bucket: string; key: string }[] = [];
  const server = express();
  server.set("trust proxy", options.trustProxy ?? false);
  server.use((req, _res, next) => {
    (req as unknown as { log: { warn: () => void } }).log = { warn: () => undefined };
    next();
  });
  server.use(
    makeRequestReadQuota({
      consume: async (bucket, key) => {
        counted.push({ bucket, key });
        const allowed = !options.deny?.includes(bucket);
        return { allowed, used: allowed ? 1 : 601, retryAfter: 30, resetAt: new Date(), limit: 600 };
      },
      accountOf: () => options.signedIn ?? null,
      secret: () => secret,
      purge: () => undefined,
    }),
  );
  server.get("/api/public/catalogue", (_req, res) => res.json({ ok: true }));
  const destroyed: boolean[] = [];
  server.get(
    "/api/readyz",
    makeReadiness(async () => ({ query: async () => true, release: () => undefined })),
  );
  server.get(
    "/test-slow",
    makeReadiness(
      async () => ({
        query: () =>
          new Promise<void>(() => {
            /* stuck test query */
          }),
        release: (discard) => {
          destroyed.push(!!discard);
        },
      }),
      15,
    ),
  );
  const listening = server.listen(0, "127.0.0.1");
  await new Promise<void>((done) => listening.once("listening", () => done()));
  t.after(() => new Promise<void>((done) => listening.close(() => done())));
  const origin = `http://127.0.0.1:${(listening.address() as AddressInfo).port}`;
  const read = (forwardedFor?: string) =>
    fetch(origin + "/api/public/catalogue", {
      headers: forwardedFor ? { "x-forwarded-for": forwardedFor } : {},
    });
  return { counted, read, origin, destroyed };
}

test("readiness is independent of browsing, bounded and distinguishes slow database replies", async (t) => {
  const { origin, read, destroyed } = await app(t, { deny: ["anonymous-read"] });
  assert.equal((await read()).status, 429);
  for (let i = 0; i < 60; i++) {
    const res = await fetch(origin + "/api/readyz");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    await res.text();
  }
  const limited = await fetch(origin + "/api/readyz");
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get("retry-after"));
  assert.deepEqual(await limited.json(), { status: "throttled" });
  assert.equal((await fetch(origin + "/test-slow")).status, 503);
  assert.deepEqual(destroyed, [true]);
});

test("a page render from this machine counts for the visitor's forwarded address, under one shared ceiling", async (t) => {
  const { counted, read } = await app(t);
  assert.equal((await read("198.51.100.7")).status, 200);
  assert.equal((await read("203.0.113.9, 198.51.100.8")).status, 200);
  const shared = { bucket: "page-render-read", key: hash("ip", "page-renders") };
  assert.deepEqual(counted, [
    { bucket: "anonymous-read", key: hash("ip", "198.51.100.7") },
    shared,
    // The entry the last proxy added counts: a visitor's own earlier entries do not.
    { bucket: "anonymous-read", key: hash("ip", "198.51.100.8") },
    shared,
  ]);
  counted.length = 0;
  // Without a forwarded address, or with one that is not an address, the read is this machine's own.
  assert.equal((await read()).status, 200);
  assert.equal((await read("not-an-address")).status, 200);
  assert.deepEqual(
    counted.map((c) => c.bucket),
    ["anonymous-read", "anonymous-read"],
  );
  assert.ok(counted.every((c) => [hash("ip", "127.0.0.1"), hash("ip", "::ffff:127.0.0.1")].includes(c.key)));
});

test("when a visitor's own limit is reached, the shared page-render ceiling is not consumed", async (t) => {
  const { counted, read } = await app(t, { deny: ["anonymous-read"] });
  const refused = await read("198.51.100.7");
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), "30");
  assert.deepEqual(
    counted.map((c) => c.bucket),
    ["anonymous-read"],
  );
});

test("when the shared ceiling is reached, page renders are refused after the visitor's own check", async (t) => {
  const { counted, read } = await app(t, { deny: ["page-render-read"] });
  const refused = await read("198.51.100.7");
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), "30");
  assert.deepEqual(
    counted.map((c) => c.bucket),
    ["anonymous-read", "page-render-read"],
  );
});

test("where a proxy is trusted, Express reads the chain and the read is not treated as a page render", async (t) => {
  const { counted, read } = await app(t, { trustProxy: ["127.0.0.1/32"] });
  assert.equal((await read("198.51.100.7")).status, 200);
  assert.deepEqual(counted, [{ bucket: "anonymous-read", key: hash("ip", "198.51.100.7") }]);
});

test("a signed-in read counts for the account, whatever address it names", async (t) => {
  const { counted, read } = await app(t, { signedIn: "user_synthetic_reader" });
  assert.equal((await read("198.51.100.7")).status, 200);
  assert.deepEqual(counted, [{ bucket: "authenticated-read", key: hash("user", "user_synthetic_reader") }]);
});
