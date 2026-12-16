import assert from "node:assert/strict";
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import express from "express";
import { productionGate } from "./production-gate";

type Layer = {
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle?: { stack?: Layer[] };
  path?: string;
  matchers?: unknown[];
  regexp?: RegExp;
};

const ENV_KEYS = [
  "NODE_ENV",
  "VALO_ENVIRONMENT",
  "VALO_TRUSTED_ORIGIN",
  "DATABASE_URL",
  "CLERK_PUBLISHABLE_KEY",
  "CLERK_SECRET_KEY",
] as const;

function mountPrefix(layer: Layer): string {
  if (typeof layer.path === "string" && layer.path !== "/") return layer.path;
  // Express 5 stores path-to-regexp matchers without layer.path for sub-routers mounted on a literal prefix.
  const src = layer.regexp?.source;
  if (src) {
    const match = /^\^\\\/([a-z0-9_-]+(?:\\\/[a-z0-9_-]+)*)/i.exec(src);
    if (match?.[1]) return "/" + match[1].replaceAll("\\/", "/");
  }
  return "";
}

function collectRoutes(stack: Layer[], prefix = ""): string[] {
  const found: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      const methods = Object.keys(layer.route.methods)
        .filter((method) => layer.route?.methods[method])
        .map((method) => method.toUpperCase())
        .sort((a, b) => a.localeCompare(b));
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const path of paths) {
        const joined = `${prefix}${path}`.replace(/\/{2,}/g, "/");
        for (const method of methods) found.push(`${method} ${joined}`);
      }
    } else if (layer.handle?.stack) {
      found.push(...collectRoutes(layer.handle.stack, prefix + mountPrefix(layer)));
    }
  }
  return found.sort((a, b) => a.localeCompare(b));
}

type Reply = { status: number; headers: IncomingHttpHeaders; body: string };

function send(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf8"),
        }),
      );
      res.on("error", reject);
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function withServer<T>(app: express.Express, run: (port: number) => Promise<T>): Promise<T> {
  const server: Server = await new Promise((resolve) => {
    const listening = app.listen(0, "127.0.0.1", () => resolve(listening));
  });
  try {
    return await run((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("production route inventory excludes contract files and development tooling, gates unlaunched routes, and sends Clear-Site-Data on session end", async () => {
  const saved = ENV_KEYS.map((key) => [key, process.env[key]] as const);
  process.env.DATABASE_URL ??= "postgresql://synthetic@127.0.0.1:1/never_connected";
  process.env.CLERK_PUBLISHABLE_KEY ??= "pk_test_" + Buffer.from("clerk.example.invalid$").toString("base64");
  process.env.CLERK_SECRET_KEY ??= "sk_test_synthetic";
  const { default: app } = await import("../app");
  const { default: valoRouter } = await import("../routes/valo");
  const { pool } = await import("@workspace/db");
  try {
    const rootStack = (app as unknown as { router?: { stack?: Layer[] } }).router?.stack ?? [];
    const routes = collectRoutes(rootStack);
    assert.ok(routes.length >= 60, `expected complete API route inventory, found ${routes.length}`);
    for (const route of routes) {
      assert.doesNotMatch(
        route,
        /\b(?:openapi|swagger|api-docs|graphql|debug|metrics)\b/i,
        `unexpected contract or debug route mounted: ${route}`,
      );
    }
    assert.ok(
      routes.some((route) => route.endsWith(" /healthz") || route.endsWith(" /api/healthz")),
      "healthz route present",
    );
    assert.ok(
      routes.some((route) => route.endsWith(" /session/clear") || route.endsWith(" /api/session/clear")),
      "session clear route present",
    );

    // 1. Unlaunched production serves only /api/healthz and refuses every other path before auth or DB.
    process.env.NODE_ENV = "production";
    process.env.VALO_ENVIRONMENT = "production";
    process.env.VALO_TRUSTED_ORIGIN = "https://valo.example.invalid";
    await withServer(app, async (port) => {
      const health = await send(port, "GET", "/api/healthz");
      assert.equal(health.status, 200);
      assert.deepEqual(JSON.parse(health.body), {
        status: "ok",
        mode: "production-rehearsal",
        customerTrafficEnabled: false,
      });
      for (const [method, path] of [
        ["GET", "/api/public/status"],
        ["GET", "/api/development/requirements"],
        ["GET", "/api/openapi.yaml"],
        ["POST", "/api/session/clear"],
      ] as const) {
        const reply = await send(port, method, path);
        assert.equal(reply.status, 503, `${method} ${path}`);
        assert.equal((JSON.parse(reply.body) as { code?: string }).code, "PRODUCTION_REHEARSAL_ONLY");
      }
    });

    // 2. Outside development, every /api/development/* route returns 404.
    process.env.NODE_ENV = "production";
    process.env.VALO_ENVIRONMENT = "staging";
    const stagingRoutes = express();
    stagingRoutes.use(productionGate());
    stagingRoutes.use("/api", valoRouter);
    await withServer(stagingRoutes, async (port) => {
      for (const path of [
        "/api/development/requirements",
        "/api/development/proof",
        "/api/development/content",
        "/api/development/source-evidence",
      ]) {
        const reply = await send(port, "GET", path);
        assert.equal(reply.status, 404, path);
      }
    });

    // 3. POST /api/session/clear enforces same-origin protection and sends Clear-Site-Data on sign-out.
    await withServer(app, async (port) => {
      const crossSite = await send(
        port,
        "POST",
        "/api/session/clear",
        {
          Origin: "https://evil.example",
          "Sec-Fetch-Site": "cross-site",
          "Content-Type": "application/json",
        },
        "{}",
      );
      assert.equal(crossSite.status, 403);
      assert.equal(crossSite.headers["clear-site-data"], undefined);

      const sameOrigin = await send(
        port,
        "POST",
        "/api/session/clear",
        {
          Origin: "https://valo.example.invalid",
          "Sec-Fetch-Site": "same-origin",
          "Content-Type": "application/json",
        },
        "{}",
      );
      assert.equal(sameOrigin.status, 204);
      assert.equal(sameOrigin.headers["clear-site-data"], '"cache", "storage"');
      assert.equal(sameOrigin.headers["cache-control"], "private, no-store, max-age=0");
      assert.equal(sameOrigin.headers["strict-transport-security"], "max-age=31536000");
    });
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await pool.end();
  }
});
