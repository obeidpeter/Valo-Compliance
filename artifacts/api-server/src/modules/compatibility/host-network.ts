import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { parseSiteOrigin } from "../../platform/site-origin";
import { CLERK_BACKEND_API, CLERK_FAPI } from "../../platform/signin-hosts";
import { externalMonitorConfiguration } from "../../platform/valo-external-monitor";
import { signinInstance } from "../../platform/valo-runtime-activation";
import { workerPaused } from "../../platform/worker-topology";
import { codeOf } from "./error-code";
import type { CheckResult } from "./host-compatibility";

/**
 * OPS-007's checks of the host's network (docs/architecture/host-compatibility.md). Each asks a host one
 * question that needs no credential, and takes its `fetch` as an argument, so that the tests answer with
 * stand-ins and no test calls a real provider. An answer proves that the name resolves, that a server
 * with a valid certificate for it answers, and that this host's network lets the request out.
 */
export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Environment = Record<string, string | undefined>;
/** How long a host has to answer each question, its body included. */
export const NETWORK_TIMEOUT_MS = 10_000;
/** The most of a body a check reads: the health answer is a few dozen bytes. */
const BODY_LIMIT = 1024;
type Answer =
  { status: number; milliseconds: number; body: string | null; paused: boolean } | { error: string };

/** The body's text, or null when it is longer than BODY_LIMIT, which no health answer is. */
async function capped(response: Response): Promise<string | null> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > BODY_LIMIT) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

/** One GET without a credential or a cookie, following no redirect, within the time limit. It reads the
 * body only when asked to. */
async function ask(fetcher: Fetch, url: string, read = false): Promise<Answer> {
  const started = performance.now();
  try {
    const response = await fetcher(url, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });
    let body: string | null = null;
    if (read) body = await capped(response);
    else await response.body?.cancel();
    return {
      status: response.status,
      milliseconds: Math.round(performance.now() - started),
      body,
      paused: response.headers.get("X-Valo-Worker") === "paused",
    };
  } catch (error) {
    return { error: codeOf(error) };
  }
}

/** What each profile's own API answers on its health path, the only path production serves until the launch;
 * a launched production answers as staging does (docs/architecture/launch-change.md). */
const HEALTH_ANSWERS = {
  staging: { status: "ok" },
  production: { status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false },
} as const;

function sameJson(text: string, expected: unknown) {
  try {
    return isDeepStrictEqual(JSON.parse(text), expected);
  } catch {
    // A body that is not JSON is not the health answer.
    return false;
  }
}

/** The site's own origin answers its health path with this profile's answer: the name resolves, its
 * certificate is valid, and it reaches a release of this profile, launched or not as the code is. Only a test
 * passes an approval; the command reads the one in the code. */
export async function checkDomain(
  env: Environment,
  profile: keyof typeof HEALTH_ANSWERS,
  fetcher: Fetch,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
): Promise<CheckResult> {
  const origin = parseSiteOrigin(env.VALO_TRUSTED_ORIGIN, false);
  if (!origin) return { check: "domain", passed: false, detail: { error: "SITE_ORIGIN_REQUIRED" } };
  const host = new URL(origin).host;
  const answer = await ask(fetcher, `${origin}/api/healthz`, true);
  if ("error" in answer) return { check: "domain", passed: false, detail: { host, error: answer.error } };
  const expected =
    profile === "production" && approval !== null ? HEALTH_ANSWERS.staging : HEALTH_ANSWERS[profile];
  const health =
    answer.body !== null && sameJson(answer.body, expected) && answer.paused === workerPaused(env);
  return {
    check: "domain",
    passed: answer.status === 200 && health,
    detail: {
      host,
      status: answer.status,
      milliseconds: answer.milliseconds,
      answer: health ? "this profile's health" : "another",
    },
  };
}

/** The sign-in provider's frontend host this deployment uses answers: a test instance at its own host, a
 * live one at the Frontend API that the site's own proxy forwards to. Nobody is signed in. */
export async function checkSignin(env: Environment, fetcher: Fetch): Promise<CheckResult> {
  let instance: string | null;
  try {
    instance = signinInstance(env);
  } catch (error) {
    return { check: "sign-in", passed: false, detail: { error: codeOf(error) } };
  }
  if (!instance) return { check: "sign-in", passed: false, detail: { error: "SIGNIN_KEY_REQUIRED" } };
  const origin = env.CLERK_PUBLISHABLE_KEY?.startsWith("pk_live_") ? CLERK_FAPI : `https://${instance}`;
  const host = new URL(origin).host;
  const answer = await ask(fetcher, `${origin}/v1/environment`);
  if ("error" in answer) return { check: "sign-in", passed: false, detail: { host, error: answer.error } };
  return {
    check: "sign-in",
    passed: answer.status < 500,
    detail: { host, status: answer.status, milliseconds: answer.milliseconds },
  };
}

/** Each provider the configuration names answers at its API's root: Paystack, the sign-in provider's
 * backend, the email provider and the monitoring service. Nothing is charged, sent or recorded by a request
 * without a key. */
export async function checkProviders(env: Environment, fetcher: Fetch): Promise<CheckResult> {
  try {
    const origins: string[] = [];
    // Only Paystack's contract names its address (PAY-010), and that module loads the database package,
    // so only a configuration with a Paystack key loads it.
    if (env.PAYSTACK_SECRET_KEY) origins.push((await import("../commerce")).PAYSTACK_API);
    if (env.CLERK_SECRET_KEY) origins.push(CLERK_BACKEND_API);
    // The Resend sender's address is its module's, which loads the database package as Paystack's does.
    if (env.RESEND_API_KEY) origins.push((await import("../messages")).RESEND_API);
    // The ping service's own host, never a check's address, which is a capability and would count as a ping.
    const monitor = externalMonitorConfiguration(env);
    if (monitor) origins.push(new URL(monitor.worker).origin);
    if (!origins.length)
      return { check: "providers", passed: false, detail: { error: "NO_PROVIDER_CONFIGURED" } };
    const detail: Record<string, string | number> = {};
    let passed = true;
    for (const origin of origins) {
      const answer = await ask(fetcher, `${origin}/`);
      const host = new URL(origin).host;
      detail[host] = "error" in answer ? answer.error : answer.status;
      if ("error" in answer || answer.status >= 500) passed = false;
    }
    return { check: "providers", passed, detail };
  } catch (error) {
    return { check: "providers", passed: false, detail: { error: codeOf(error) } };
  }
}
