import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, devices, firefox, webkit, type Browser, type BrowserContextOptions } from "playwright";
import { startSyntheticApi, type SyntheticAnswer } from "./synthetic-api";

const front = resolve(import.meta.dirname, "../../../valo");

/** The three browser engines: Chromium, the engine of Chrome and Edge; Firefox; and WebKit, the
 * engine of Safari. */
export type Engine = "chromium" | "firefox" | "webkit";

/** Launches an engine's browser. Chromium may be one this machine provides (CHROMIUM_EXECUTABLE_PATH);
 * Firefox and WebKit are always Playwright's own builds, which `playwright install` puts in place. */
export function launchEngine(engine: Engine): Promise<Browser> {
  if (engine === "firefox") return firefox.launch();
  if (engine === "webkit") return webkit.launch();
  return chromium.launch({
    ...(process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}),
    args: ["--no-sandbox"],
  });
}

/**
 * A phone 360 pixels wide with a touch screen, as each engine can be one: Chromium as Chrome on an
 * Android phone (Moto G4), WebKit with an iPhone's Safari settings (its browser name, screen density,
 * mobile layout and touch) at that width, and Firefox, which has no phone mode, as a window that narrow
 * with a touch screen.
 */
export const PHONES: Record<Engine, BrowserContextOptions> = {
  chromium: { ...devices["Moto G4"] },
  webkit: {
    ...devices["iPhone 15"],
    viewport: { width: 360, height: 640 },
    screen: { width: 360, height: 640 },
  },
  firefox: { viewport: { width: 360, height: 640 }, hasTouch: true },
};

/** Answers an API request from the web server or from the browser, as `from` says, with the browser's
 * request body where it sent one. */
type Answer = (
  method: string,
  url: URL,
  from: "server" | "browser",
  body?: string | null,
) => SyntheticAnswer | undefined | Promise<SyntheticAnswer | undefined>;

/**
 * Starts the compiled web app (`next start`, production mode) on a free port of this machine's loopback
 * address, and waits until it answers `readyPath`, asking at most 120 times a quarter of a second apart;
 * `notReady` is the failure's message when it never does. The web server gets only the operating system's
 * essentials, never provider or database credentials, and the variables in `env`. `spawned` is handed the
 * process as soon as it starts, for a caller that stops it even when it never answers. Build the web app
 * first: pnpm --filter @workspace/valo run build.
 */
export async function startCompiledWebApp(options: {
  readyPath: string;
  env?: Record<string, string>;
  notReady: string;
  spawned?: (server: ChildProcess) => void;
}) {
  const reservation = createServer().listen(0, "127.0.0.1");
  await once(reservation, "listening");
  const port = (reservation.address() as { port: number }).port;
  await new Promise<void>((done) => reservation.close(() => done()));
  const origin = `http://127.0.0.1:${port}`;
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => /^(PATH|HOME|LANG|LC_ALL|TMPDIR)$/i.test(key)),
  );
  const next = createRequire(resolve(front, "package.json")).resolve("next/dist/bin/next");
  const server = spawn(process.execPath, [next, "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: front,
    env: { ...env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", ...options.env },
    stdio: "ignore",
  });
  options.spawned?.(server);
  let ready = false;
  for (let attempt = 0; attempt < 120 && !ready; attempt++) {
    assert.equal(server.exitCode, null, "the compiled web app started");
    ready = await fetch(origin + options.readyPath).then(
      (response) => response.ok,
      () => false,
    );
    if (!ready) await delay(250);
  }
  assert.ok(ready, options.notReady);
  return { origin, server };
}

/**
 * The compiled web app (`next start`, production mode) pointed at a synthetic API on this machine
 * with VALO_API_INTERNAL_ORIGIN, for the checks of server-rendered public pages (decision 0011). The
 * browser's own API calls are answered in the page from the same answers. The web server gets only
 * the operating system's essentials, never provider or database credentials, and with `pageTiming` page
 * timing turned on (docs/architecture/page-timing.md). Build the web app first: pnpm --filter
 * @workspace/valo run build.
 */
export async function startWebServer(answer: Answer, options: { pageTiming?: boolean } = {}) {
  const api = await startSyntheticApi((method, url) => answer(method, url, "server"));
  const { origin, server } = await startCompiledWebApp({
    readyPath: "/terms",
    env: {
      VALO_API_INTERNAL_ORIGIN: api.origin,
      ...(options.pageTiming ? { VALO_PAGE_TIMING: "on" } : {}),
    },
    notReady: "the compiled web app answers; build it first: pnpm --filter @workspace/valo run build",
  });
  /** Each engine's browser, launched when a page first asks for it. */
  const browsers = new Map<Engine, Promise<Browser>>();
  const browserFor = (engine: Engine) => {
    if (!browsers.has(engine)) browsers.set(engine, launchEngine(engine));
    return browsers.get(engine)!;
  };

  /** A page in a browser context of its own, in the engine asked for; its API calls get the same
   * answers, and any other host is unreachable. */
  async function open(path: string, options: BrowserContextOptions, engine: Engine = "chromium") {
    const context = await (await browserFor(engine)).newContext(options);
    const page = await context.newPage();
    const unknown: string[] = [],
      errors: string[] = [],
      messages: string[] = [];
    page.on("pageerror", (error) => {
      // The build's identity key names a reserved, unreachable host (RFC 2606), so the identity
      // provider's script never loads here; that one failure is expected, every other is not.
      if (!IDENTITY_UNREACHABLE.test(error.message)) errors.push(error.message);
    });
    page.on("console", (message) => {
      if (["error", "warning"].includes(message.type())) messages.push(message.text());
    });
    await page.route(`${origin}/api/**`, async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      const found = await answer(request.method(), url, "browser", request.postData());
      if (!found) unknown.push(`${request.method()} ${url.pathname}`);
      // An answer of no content has no body, as the API's own has none.
      await route.fulfill(
        found?.status === 204
          ? { status: 204 }
          : {
              status: found?.status ?? 404,
              contentType: "application/json",
              body: JSON.stringify(found?.body ?? { error: "No test answer" }),
            },
      );
    });
    await page.route(
      (url) => url.origin !== origin,
      (route) => route.abort(),
    );
    await page.goto(origin + path, { waitUntil: "load" });
    return { page, unknown, errors, messages, close: () => context.close() };
  }

  return {
    origin,
    api,
    /** A page on the screen `options` describes, such as a phone or a desktop that is recorded. */
    open,
    /** A phone-sized page: in Chromium, a Moto G4; in another engine, its phone in PHONES. */
    phone: (path: string, engine: Engine = "chromium") => open(path, PHONES[engine], engine),
    /** A page as wide as a desktop screen, where the site lays itself out in full. */
    desktop: (path: string, engine: Engine = "chromium") =>
      open(path, { viewport: { width: 1440, height: 900 } }, engine),
    async close() {
      // A browser that could not launch has nothing to close, and the servers stop all the same.
      await Promise.allSettled([...browsers.values()].map(async (browser) => (await browser).close()));
      server.kill("SIGTERM");
      await api.close();
    },
  };
}

/** The identity provider's own report that its script could not load. */
const IDENTITY_UNREACHABLE = /failed_to_load_clerk_js/;

/** A console message or page error that reports a hydration mismatch, in React's development or
 * production wording. */
export const HYDRATION = /hydrat|react\.dev\/errors\/(418|423|425)\b|Minified React error #(418|423|425)\b/i;
