import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Packaging, slice 2 (docs/architecture/packaging.md): the host supervisor's own functions start the built
 * web app, with the command, environment and stop they give it on a host. Run after the API and the web
 * app are built. The API is a stand-in on this machine's loopback address that answers nothing; the
 * configuration is synthetic and nothing is sent anywhere else.
 */
const root = realpathSync(resolve(import.meta.dirname, "../.."));

// The supervisor's supervise(), runtime_commands(), web_environment() and the web app's grace, for the web
// app alone: the API and the worker need a database, and their supervision has tests of its own
// (scripts/ops/test_runtime_host.py).
const HARNESS = `
import json, signal, sys, threading
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import runtime_host as host
root, state, env = Path(sys.argv[2]), Path(sys.argv[3]), json.loads(sys.argv[4])
commands = host.runtime_commands(root, env)
stopped = threading.Event()
signal.signal(signal.SIGTERM, lambda *_: stopped.set())
host.supervise({'web': commands['web']}, root / 'artifacts/api-server', {}, state, stopped,
               environments={'web': host.web_environment(env)}, graces={'web': host.WEB_STOP_GRACE_SECONDS})
`;

/** Every file of the web app's build apart from Next.js's cache, with the SHA-256 of its bytes: what the
 * release manifest pins (scripts/ops/release_manifest.py). */
function buildFiles() {
  const build = join(root, "artifacts/valo/.next");
  return readdirSync(build, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !path.startsWith(join(build, "cache") + "/"))
    .map(
      (path) =>
        `${path.slice(build.length)} ${createHash("sha256").update(readFileSync(path)).digest("hex")}`,
    )
    .sort();
}

async function freePort() {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return port;
}

/** The listening TCP sockets on `port`, as /proc/net/tcp and tcp6 spell their local addresses. A machine
 * without IPv6 has no tcp6 table, and no IPv6 sockets. */
function listeners(port) {
  const hex = port.toString(16).toUpperCase().padStart(4, "0");
  return ["/proc/net/tcp", "/proc/net/tcp6"]
    .filter((file) => existsSync(file))
    .flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .slice(1)
        .map((line) => line.trim().split(/\s+/))
        .filter((fields) => fields[3] === "0A" && fields[1]?.endsWith(`:${hex}`))
        .map((fields) => fields[1].slice(0, -5)),
    );
}

test("the host supervisor starts the built web app on this machine's loopback address with its own configuration, and stops it within the web app's grace", async () => {
  const state = mkdtempSync(join(tmpdir(), "valo-supervised-web-"));
  const built = buildFiles();
  assert.ok(
    built.some((line) => line.startsWith("/BUILD_ID ")),
    "the web app is built",
  );
  const [apiPort, webPort] = [await freePort(), await freePort()];
  const seen = [];
  const api = createServer((request, response) => {
    seen.push(request.url);
    response.writeHead(404, { "content-type": "application/json" }).end('{"error":"Not found"}');
  }).listen(apiPort, "127.0.0.1");
  await once(api, "listening");
  // What a host's environment file holds, secrets included; the supervisor gives the web app none of them.
  const hostEnvironment = {
    PATH: process.env.PATH,
    HOME: state,
    NODE_ENV: "production",
    PORT: String(apiPort),
    VALO_WEB_PORT: String(webPort),
    VALO_TRUSTED_ORIGIN: "https://valo.example",
    DATABASE_URL: "postgres://synthetic@127.0.0.1:1/synthetic",
    VALO_CUSTOMER_DATABASE_URL: "postgres://synthetic@127.0.0.1:1/synthetic",
    CLERK_SECRET_KEY: "synthetic",
    SESSION_SECRET: "synthetic",
    VALO_API_INTERNAL_ORIGIN: "https://elsewhere.example",
  };
  const supervisor = spawn(
    "python3",
    ["-c", HARNESS, join(root, "scripts/ops"), root, state, JSON.stringify(hostEnvironment)],
    { env: { PATH: process.env.PATH }, stdio: ["ignore", "pipe", "pipe"] },
  );
  let output = "";
  for (const stream of [supervisor.stdout, supervisor.stderr])
    stream.on("data", (chunk) => (output = (output + String(chunk)).slice(-4000)));
  const origin = `http://127.0.0.1:${webPort}`;
  try {
    let home;
    for (let attempt = 0; attempt < 240 && !home; attempt++) {
      assert.equal(supervisor.exitCode, null, `the supervisor stopped early: ${output}`);
      home = await fetch(origin).catch(() => undefined);
      if (!home) await delay(250);
    }
    assert.ok(home, "the web app answers");
    assert.equal(home.status, 200);
    assert.match(home.headers.get("content-security-policy") ?? "", /default-src 'self'/);
    assert.match(home.headers.get("x-robots-tag") ?? "", /noindex/);

    // It listens on the loopback address alone, so nothing reaches it but this machine's own ingress.
    assert.deepEqual(listeners(webPort), ["0100007F"]);

    // A page it renders asks the API, at the loopback address the supervisor gave it.
    const page = await fetch(`${origin}/library/synthetic-entry`);
    await page.body?.cancel();
    assert.ok(
      seen.some((path) => path.startsWith("/api/public/")),
      `the stand-in API was asked: ${seen.join(", ")}`,
    );

    // The running server's own environment: its configuration, and none of the host's secrets.
    const [record, ...others] = JSON.parse(readFileSync(join(state, "runtime-children.json"), "utf8"));
    assert.deepEqual(others, []);
    const environment = Object.fromEntries(
      readFileSync(`/proc/${record.pid}/environ`, "utf8")
        .split("\0")
        .filter(Boolean)
        .map((entry) => [entry.slice(0, entry.indexOf("=")), entry.slice(entry.indexOf("=") + 1)]),
    );
    // The exec guard runs in Python, which adds a UTF-8 locale of its own (LC_CTYPE) when the environment sets
    // none (PEP 538), as it does for the API and the worker. It is no setting of the host's.
    const { LC_CTYPE, ...configured } = environment;
    assert.ok(LC_CTYPE === undefined || /^C\.(UTF-8|utf8)$/.test(LC_CTYPE), `LC_CTYPE=${LC_CTYPE}`);
    assert.deepEqual(Object.keys(configured).sort(), [
      "HOME",
      "NEXT_TELEMETRY_DISABLED",
      "NODE_ENV",
      "PATH",
      "VALO_API_INTERNAL_ORIGIN",
      "VALO_TRUSTED_ORIGIN",
    ]);
    assert.equal(environment.VALO_API_INTERNAL_ORIGIN, `http://127.0.0.1:${apiPort}`);
    assert.equal(environment.NODE_ENV, "production");

    // The supervisor's stop: the web app ends within its grace, and the journal is left empty.
    const stopping = Date.now();
    supervisor.kill("SIGTERM");
    const [code] = await once(supervisor, "exit");
    assert.equal(code, 0, output);
    assert.ok(Date.now() - stopping < 15_000 + 5_000, "within the web app's grace");
    assert.deepEqual(JSON.parse(readFileSync(join(state, "runtime-children.json"), "utf8")), []);
    assert.deepEqual(listeners(webPort), []);
    // Serving pages wrote nothing into the build the release manifest pins.
    assert.deepEqual(buildFiles(), built);
  } finally {
    if (supervisor.exitCode === null) supervisor.kill("SIGKILL");
    api.closeAllConnections();
    api.close();
    rmSync(state, { recursive: true, force: true });
  }
});
