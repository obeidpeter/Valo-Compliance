import test from "node:test";
import assert from "node:assert/strict";
import { apiUrlFromPublishableKey } from "@clerk/shared/apiUrlFromPublishableKey";
import { PAYSTACK_API } from "../commerce/valo-paystack-contract";
import { RESEND_API } from "../messages/resend-sender";
import { CLERK_BACKEND_API, CLERK_FAPI } from "../../platform/signin-hosts";
import { checkDomain, checkProviders, checkSignin, NETWORK_TIMEOUT_MS, type Fetch } from "./host-network";

// Asking Paystack loads the commerce module and with it the database package, which needs an address to
// load; nothing here connects to it.
process.env.DATABASE_URL ??= "postgresql://synthetic-probe@127.0.0.1:1/never_connected";

/** A stand-in for fetch that records each request and gives the answer it is told to. */
function standIn(answer: (url: string) => Response | Error) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetcher: Fetch = async (url, init) => {
    asked.push({ url, init });
    const result = answer(url);
    if (result instanceof Error) throw result;
    return result;
  };
  return { asked, fetcher };
}
/** What a failed fetch throws: a TypeError whose cause carries the system's code. */
const refused = () =>
  Object.assign(new TypeError("fetch failed"), {
    cause: Object.assign(Error("connect ECONNREFUSED 10.0.0.9:443 synthetic-secret-host"), {
      code: "ECONNREFUSED",
    }),
  });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
test("the domain probe verifies the worker pause advertised by Autoscale", async () => {
  const env = {
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
    VALO_TRUSTED_ORIGIN: "https://valo.example.invalid",
  };
  const body = { status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false };
  const paused = standIn(
    () => new Response(JSON.stringify(body), { headers: { "X-Valo-Worker": "paused" } }),
  );
  assert.equal((await checkDomain(env, "production", paused.fetcher)).passed, true);
  assert.equal((await checkDomain(env, "production", standIn(() => json(body)).fetcher)).passed, false);
  assert.equal(
    (
      await checkDomain(
        { ...env, VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app" },
        "production",
        paused.fetcher,
      )
    ).passed,
    false,
  );
});
const publishableKey = (mode: "test" | "live", host: string) =>
  `pk_${mode}_${Buffer.from(`${host}$`).toString("base64")}`;
/** Every request is a GET without a credential or a cookie that follows no redirect, within the limit. */
function plain(asked: { init: RequestInit }[]) {
  assert.equal(NETWORK_TIMEOUT_MS, 10_000);
  for (const { init } of asked) {
    assert.equal(init.method, "GET");
    assert.equal(init.redirect, "manual");
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(init.headers, { accept: "application/json" });
  }
}

test("the domain check passes only when the site's own origin answers its health path with this profile's answer", async () => {
  const env = { VALO_TRUSTED_ORIGIN: "https://valo.example.invalid" };
  const rehearsal = { status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false };
  const production = standIn(() => json(rehearsal));
  const passed = await checkDomain(env, "production", production.fetcher);
  assert.equal(passed.passed, true);
  assert.equal(passed.detail.host, "valo.example.invalid");
  assert.equal(passed.detail.status, 200);
  assert.equal(passed.detail.answer, "this profile's health");
  assert.equal(typeof passed.detail.milliseconds, "number");
  assert.deepEqual(
    production.asked.map((a) => a.url),
    ["https://valo.example.invalid/api/healthz"],
  );
  plain(production.asked);
  const staging = standIn(() => json({ status: "ok" }));
  assert.equal((await checkDomain(env, "staging", staging.fetcher)).passed, true);
  // Another profile's answer, a server error, a redirect, a body that is too long or not JSON, a refused
  // connection and a timeout each fail it.
  for (const [profile, answer, expected] of [
    ["staging", () => json(rehearsal), { status: 200, answer: "another" }],
    ["production", () => json({ status: "ok" }), { status: 200, answer: "another" }],
    ["production", () => json(rehearsal, 503), { status: 503 }],
    [
      "production",
      () => new Response(null, { status: 301, headers: { location: "https://elsewhere.invalid/" } }),
      { status: 301, answer: "another" },
    ],
    ["production", () => new Response(" ".repeat(2000) + JSON.stringify(rehearsal)), { answer: "another" }],
    ["production", () => new Response("<html>a parked domain</html>"), { answer: "another" }],
    ["production", refused, { error: "ECONNREFUSED" }],
    [
      "production",
      () => new DOMException("The operation timed out.", "TimeoutError"),
      { error: "TimeoutError" },
    ],
  ] as const) {
    const failed = await checkDomain(env, profile, standIn(answer).fetcher);
    assert.equal(failed.passed, false, JSON.stringify(expected));
    for (const [key, value] of Object.entries(expected)) assert.equal(failed.detail[key], value, key);
    assert.doesNotMatch(JSON.stringify(failed), /synthetic-secret-host|10\.0\.0\.9/);
  }
  // No origin, or one that is not the bare https origin of the site, is refused before any request.
  for (const origin of [undefined, "http://valo.example.invalid", "https://valo.example.invalid/path"]) {
    const none = standIn(() => json(rehearsal));
    assert.deepEqual(await checkDomain({ VALO_TRUSTED_ORIGIN: origin }, "production", none.fetcher), {
      check: "domain",
      passed: false,
      detail: { error: "SITE_ORIGIN_REQUIRED" },
    });
    assert.equal(none.asked.length, 0);
  }
});

test("the domain check expects a launched production to answer as staging does, and only once the launch is approved", async () => {
  const env = { VALO_TRUSTED_ORIGIN: "https://valo.example.invalid" };
  const rehearsal = { status: "ok", mode: "production-rehearsal", customerTrafficEnabled: false };
  const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
  const launched = standIn(() => json({ status: "ok" }));
  const passed = await checkDomain(env, "production", launched.fetcher, approval);
  assert.equal(passed.passed, true);
  assert.equal(passed.detail.answer, "this profile's health");
  assert.deepEqual(
    launched.asked.map((a) => a.url),
    ["https://valo.example.invalid/api/healthz"],
  );
  plain(launched.asked);
  // A launched production that still answers as the rehearsal does has not been released as launched, and the
  // approval changes nothing for staging.
  const stillRehearsing = await checkDomain(
    env,
    "production",
    standIn(() => json(rehearsal)).fetcher,
    approval,
  );
  assert.equal(stillRehearsing.passed, false);
  assert.equal(stillRehearsing.detail.answer, "another");
  assert.equal(
    (await checkDomain(env, "staging", standIn(() => json({ status: "ok" })).fetcher, approval)).passed,
    true,
  );
  assert.equal(
    (await checkDomain(env, "staging", standIn(() => json(rehearsal)).fetcher, approval)).passed,
    false,
  );
  // Without the approval, as the code is until the owner approves the launch, production must still rehearse.
  const unapproved = await checkDomain(
    env,
    "production",
    standIn(() => json({ status: "ok" })).fetcher,
    null,
  );
  assert.equal(unapproved.passed, false);
  assert.equal((await checkDomain(env, "production", standIn(() => json(rehearsal)).fetcher)).passed, true);
});

test("the sign-in check asks the frontend host this deployment uses, without its key, and passes on any answer below 500", async () => {
  const testKey = publishableKey("test", "clerk.valo-synthetic.example.invalid");
  const answered = standIn(() => json({ object: "environment" }));
  const passed = await checkSignin({ CLERK_PUBLISHABLE_KEY: testKey }, answered.fetcher);
  assert.deepEqual(
    { passed: passed.passed, host: passed.detail.host, status: passed.detail.status },
    { passed: true, host: "clerk.valo-synthetic.example.invalid", status: 200 },
  );
  assert.deepEqual(
    answered.asked.map((a) => a.url),
    ["https://clerk.valo-synthetic.example.invalid/v1/environment"],
  );
  plain(answered.asked);
  // A live instance is reached through the site's own proxy, so the host asked is the one it forwards to.
  const live = standIn(() => new Response(null, { status: 401 }));
  const proxied = await checkSignin(
    {
      CLERK_PUBLISHABLE_KEY: publishableKey("live", "clerk.elsewhere.invalid"),
      VALO_TRUSTED_ORIGIN: "https://valo.example.invalid",
    },
    live.fetcher,
  );
  assert.equal(proxied.passed, true);
  assert.equal(proxied.detail.host, new URL(CLERK_FAPI).host);
  assert.deepEqual(
    live.asked.map((a) => a.url),
    [`${CLERK_FAPI}/v1/environment`],
  );
  // A server error, a refused connection or a timeout fails it.
  for (const [answer, expected] of [
    [() => new Response(null, { status: 500 }), { status: 500 }],
    [() => new Response(null, { status: 502 }), { status: 502 }],
    [refused, { error: "ECONNREFUSED" }],
    [() => new DOMException("The operation timed out.", "TimeoutError"), { error: "TimeoutError" }],
  ] as const) {
    const failed = await checkSignin({ CLERK_PUBLISHABLE_KEY: testKey }, standIn(answer).fetcher);
    assert.equal(failed.passed, false);
    for (const [key, value] of Object.entries(expected)) assert.equal(failed.detail[key], value, key);
  }
  // No key, a key that is not one, or a live key without the site's origin is refused before any request.
  for (const [env, code] of [
    [{}, "SIGNIN_KEY_REQUIRED"],
    [{ CLERK_PUBLISHABLE_KEY: "pk_test_not-a-key" }, "SIGNIN_KEY_INVALID"],
    [
      { CLERK_PUBLISHABLE_KEY: publishableKey("live", "clerk.elsewhere.invalid") },
      "SIGNIN_SITE_ORIGIN_REQUIRED",
    ],
  ] as const) {
    const none = standIn(() => json({}));
    assert.deepEqual(await checkSignin(env, none.fetcher), {
      check: "sign-in",
      passed: false,
      detail: { error: code },
    });
    assert.equal(none.asked.length, 0);
  }
  assert.doesNotMatch(
    JSON.stringify([answered, live.asked.map((a) => a.url), passed, proxied]),
    /pk_(test|live)_/,
  );
});

test("the providers check asks each provider the configuration names at its API's root, never a monitor check's own address", async () => {
  const env = {
    PAYSTACK_SECRET_KEY: "sk_test_synthetic",
    CLERK_SECRET_KEY: "sk_test_synthetic",
    RESEND_API_KEY: "re_synthetic_0000000000000000",
    VALO_EXTERNAL_MONITORING: "healthchecks",
    VALO_WORKER_MONITOR_URL: "https://hc-ping.com/33333333-3333-4333-8333-333333333333",
    VALO_OPERATIONS_MONITOR_URL: "https://hc-ping.com/44444444-4444-4444-8444-444444444444",
  };
  const paystackHost = new URL(PAYSTACK_API).host;
  const resendHost = new URL(RESEND_API).host;
  assert.equal(resendHost, "api.resend.com");
  const all = standIn((url) => new Response(null, { status: url.startsWith(PAYSTACK_API) ? 200 : 401 }));
  const result = await checkProviders(env, all.fetcher);
  assert.deepEqual(result, {
    check: "providers",
    passed: true,
    detail: {
      [paystackHost]: 200,
      [new URL(CLERK_BACKEND_API).host]: 401,
      [resendHost]: 401,
      "hc-ping.com": 401,
    },
  });
  assert.deepEqual(
    all.asked.map((a) => a.url),
    [`${PAYSTACK_API}/`, `${CLERK_BACKEND_API}/`, `${RESEND_API}/`, "https://hc-ping.com/"],
  );
  plain(all.asked);
  // No key goes out, and neither check's address, which would count as a ping.
  assert.doesNotMatch(
    JSON.stringify([all.asked, result]),
    /sk_test_synthetic|re_synthetic|33333333|44444444/,
  );
  // The backend address is the one the sign-in provider's SDK uses for a production instance.
  assert.equal(
    apiUrlFromPublishableKey(publishableKey("live", "clerk.valo.example.invalid")),
    CLERK_BACKEND_API,
  );
  // A provider that answers with a server error fails the check though every other answers, named by host.
  const serverError = standIn(
    (url) => new Response(null, { status: url.startsWith(PAYSTACK_API) ? 503 : 200 }),
  );
  assert.deepEqual(await checkProviders(env, serverError.fetcher), {
    check: "providers",
    passed: false,
    detail: {
      [paystackHost]: 503,
      [new URL(CLERK_BACKEND_API).host]: 200,
      [resendHost]: 200,
      "hc-ping.com": 200,
    },
  });
  // So does one that cannot be reached.
  const oneDown = standIn((url) =>
    url.startsWith(CLERK_BACKEND_API)
      ? refused()
      : new Response(null, { status: url.startsWith(PAYSTACK_API) ? 200 : 503 }),
  );
  assert.deepEqual(await checkProviders(env, oneDown.fetcher), {
    check: "providers",
    passed: false,
    detail: {
      [paystackHost]: 200,
      [new URL(CLERK_BACKEND_API).host]: "ECONNREFUSED",
      [resendHost]: 503,
      "hc-ping.com": 503,
    },
  });
  // Only what the configuration names is asked; nothing named, or a monitor address that is not one, fails.
  const monitorOnly = standIn(() => new Response(null, { status: 200 }));
  const {
    PAYSTACK_SECRET_KEY: _paystack,
    CLERK_SECRET_KEY: _clerk,
    RESEND_API_KEY: _resend,
    ...monitored
  } = env;
  assert.deepEqual((await checkProviders(monitored, monitorOnly.fetcher)).detail, { "hc-ping.com": 200 });
  assert.deepEqual(
    monitorOnly.asked.map((a) => a.url),
    ["https://hc-ping.com/"],
  );
  for (const [configuration, code] of [
    [{}, "NO_PROVIDER_CONFIGURED"],
    [
      { ...monitored, VALO_WORKER_MONITOR_URL: "https://hc-ping.com.evil.invalid/x" },
      "EXTERNAL_MONITOR_CONFIGURATION_INVALID",
    ],
  ] as const) {
    const none = standIn(() => new Response(null, { status: 200 }));
    assert.deepEqual(await checkProviders(configuration, none.fetcher), {
      check: "providers",
      passed: false,
      detail: { error: code },
    });
    assert.equal(none.asked.length, 0);
  }
});
