import test from "node:test";
import assert from "node:assert/strict";
import { LAUNCH_APPROVAL } from "@workspace/valo-core/launch-approval";
import {
  LAUNCH_CAPABILITIES,
  LIVE_PAYMENTS_CAPABILITIES,
  PROFILE_CAPABILITIES,
  allows,
  assertCapability,
  launchedProduction,
  publicRuntimeStatus,
  livePayments,
  type Capability,
} from "./profile-capabilities";
import { isDevelopmentRuntime, type RuntimeProfile } from "./valo-development-runtime";

const capabilities = Object.keys(PROFILE_CAPABILITIES) as Capability[];
const settings: Record<string, string | undefined>[] = [
  { NODE_ENV: "development" },
  { NODE_ENV: "development", VALO_ENVIRONMENT: "" },
  { NODE_ENV: "development", VALO_ENVIRONMENT: "development" },
  { NODE_ENV: "development", VALO_ENVIRONMENT: "staging" },
  { NODE_ENV: "development", REPLIT_DEPLOYMENT: "1" },
  { NODE_ENV: "development", REPLIT_DEPLOYMENT_ID: "0" },
  { NODE_ENV: "production" },
  { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
  { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
  { NODE_ENV: "production", VALO_ENVIRONMENT: "staging", REPLIT_DEPLOYMENT: "1" },
  { NODE_ENV: "production", VALO_ENVIRONMENT: "preview" },
  { NODE_ENV: "test" },
  {},
];
const profiles: Record<RuntimeProfile, Record<string, string>> = {
  development: { NODE_ENV: "development" },
  staging: { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
  production: { NODE_ENV: "production" },
};
/** An approval as the owner's would read, for the tests of what the launch opens; the code's own is null. */
const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
/** The same for live payments (docs/architecture/live-payments.md); the code's own is null. */
const paymentsApproval = {
  approves: "live-payments" as const,
  approvedOn: "2026-11-29",
  checklistSha256: "1".repeat(64),
};
/** The settings above that name production: a production build that names no other profile. */
const productionSettings = settings.filter(
  (env) =>
    env.NODE_ENV === "production" &&
    (env.VALO_ENVIRONMENT === undefined || env.VALO_ENVIRONMENT === "production"),
);

test("the public status describes a profile without granting permissions", () => {
  for (const [profile, env] of Object.entries(profiles)) {
    const web = { ...env, VALO_WORKER_TOPOLOGY: "replit-autoscale-web" };
    const live = publicRuntimeStatus(web);
    assert.equal(live.backgroundJobsPaused, true);
    assert.match(live.notice, /Background jobs are paused/);
    if (profile === "production") {
      assert.match(
        live.notice,
        launchedProduction(web) ? /available to customers/ : /Private production rehearsal/,
      );
    } else assert.match(live.notice, profile === "staging" ? /^Staging/ : /^Development/);
    assert.equal(
      publicRuntimeStatus({ ...env, VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app" })
        .backgroundJobsPaused,
      false,
    );
  }
});

test("development keeps every capability, and production has none until the launch change", () => {
  assert.ok(capabilities.length > 0);
  for (const capability of capabilities) {
    const named: readonly string[] = PROFILE_CAPABILITIES[capability];
    assert.ok(named.includes("development"), capability);
    assert.ok(!named.includes("production"), capability);
    assert.equal(allows(capability, { NODE_ENV: "development" }, null), true, capability);
    for (const env of [
      { NODE_ENV: "production" },
      { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    ])
      assert.equal(allows(capability, env, null), false, capability);
  }
});

test("staging has the customer features, payments in test mode, the stand-in sender, the request counts and the operational jobs' schedule, and nothing else", () => {
  const staging = capabilities.filter((capability) => allows(capability, profiles.staging));
  assert.deepEqual(staging.sort(), [
    "customer-features",
    "message-stand-in",
    "operational-jobs",
    "payments",
    "request-counts",
    "test-payments",
  ]);
  for (const capability of capabilities)
    for (const [profile, env] of Object.entries(profiles)) {
      const named = `${capability} in ${profile}`;
      if (allows(capability, env)) assert.doesNotThrow(() => assertCapability(capability, env), named);
      else
        assert.throws(
          () => assertCapability(capability, env),
          {
            code:
              PROFILE_CAPABILITIES[capability].length === 1
                ? "DEVELOPMENT_RUNTIME_REQUIRED"
                : "PROFILE_CAPABILITY_REQUIRED",
          },
          named,
        );
    }
});

test("a capability that only development has is allowed exactly where development's own check allows it", () => {
  for (const capability of capabilities.filter((c) => PROFILE_CAPABILITIES[c].length === 1))
    for (const env of settings) {
      const named = `${capability} ${JSON.stringify(env)}`;
      assert.equal(allows(capability, env), isDevelopmentRuntime(env), named);
      if (isDevelopmentRuntime(env)) assert.doesNotThrow(() => assertCapability(capability, env), named);
      else
        assert.throws(
          () => assertCapability(capability, env),
          { code: "DEVELOPMENT_RUNTIME_REQUIRED" },
          named,
        );
    }
});

test("settings that name no profile are refused every capability", () => {
  for (const env of [
    {},
    { NODE_ENV: "test" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "preview" },
    { NODE_ENV: "development", VALO_ENVIRONMENT: "staging" },
    { NODE_ENV: "development", REPLIT_DEPLOYMENT: "1" },
  ])
    for (const capability of capabilities) assert.equal(allows(capability, env), false, capability);
});

test("the owner's approval of the launch gives production its launch capabilities and nothing else", () => {
  assert.deepEqual([...LAUNCH_CAPABILITIES].sort(), [
    "customer-features",
    "operational-jobs",
    "page-timings",
    "privacy",
    "request-counts",
  ]);
  assert.equal(productionSettings.length, 2);
  for (const capability of capabilities) {
    const launched = (LAUNCH_CAPABILITIES as readonly Capability[]).includes(capability);
    for (const env of productionSettings) {
      const named = `${capability} ${JSON.stringify(env)}`;
      assert.equal(allows(capability, env, approval), launched, named);
      assert.equal(allows(capability, env, null), false, named);
      if (launched) assert.doesNotThrow(() => assertCapability(capability, env, approval), named);
      else
        assert.throws(
          () => assertCapability(capability, env, approval),
          {
            code:
              PROFILE_CAPABILITIES[capability].length === 1
                ? "DEVELOPMENT_RUNTIME_REQUIRED"
                : "PROFILE_CAPABILITY_REQUIRED",
          },
          named,
        );
      assert.throws(() => assertCapability(capability, env, null), named);
    }
    // Every other profile, and settings that name none, are as the table says, approved or not.
    for (const env of settings.filter((env) => !productionSettings.includes(env)))
      assert.equal(allows(capability, env, approval), allows(capability, env, null), capability);
  }
});

test("only production is launched, and only with the owner's approval", () => {
  for (const env of settings) {
    const named = JSON.stringify(env);
    assert.equal(launchedProduction(env, approval), productionSettings.includes(env), named);
    assert.equal(launchedProduction(env, null), false, named);
  }
});

test("Autoscale cannot take live payments or schedule jobs after launch while its worker is paused", () => {
  const paused = { NODE_ENV: "production", VALO_WORKER_TOPOLOGY: "replit-autoscale-web" };
  assert.equal(allows("customer-features", paused, approval, paymentsApproval), true);
  assert.equal(allows("payments", paused, approval, paymentsApproval), false);
  assert.equal(allows("operational-jobs", paused, approval, paymentsApproval), false);
  assert.equal(livePayments(paused, approval, paymentsApproval), false);

  const pausedStaging = {
    NODE_ENV: "production",
    VALO_ENVIRONMENT: "staging",
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
  };
  assert.equal(allows("customer-features", pausedStaging), true);
  assert.equal(allows("request-counts", pausedStaging), true);
  assert.equal(allows("message-stand-in", pausedStaging), true);
  assert.equal(allows("test-payments", pausedStaging), false);
  assert.equal(allows("payments", pausedStaging), false);
  assert.equal(allows("operational-jobs", pausedStaging), false);
});

test("the capabilities and the launch read the approval in the code unless a test passes one", () => {
  for (const env of settings) {
    assert.equal(launchedProduction(env), launchedProduction(env, LAUNCH_APPROVAL), JSON.stringify(env));
    for (const capability of capabilities)
      assert.equal(allows(capability, env), allows(capability, env, LAUNCH_APPROVAL), capability);
  }
});

test("the owner's approval of live payments gives a launched production the payment jobs and live payments, and nothing without the launch", () => {
  assert.deepEqual([...LIVE_PAYMENTS_CAPABILITIES], ["payments"]);
  for (const env of productionSettings) {
    const named = JSON.stringify(env);
    assert.equal(livePayments(env, approval, paymentsApproval), true, named);
    assert.equal(livePayments(env, null, paymentsApproval), false, named);
    assert.equal(livePayments(env, approval, null), false, named);
    assert.equal(allows("payments", env, approval, paymentsApproval), true, named);
    assert.equal(allows("payments", env, approval, null), false, named);
    assert.equal(allows("payments", env, null, paymentsApproval), false, named);
    // Test payments never run in production, and the approval adds nothing but the payment jobs.
    assert.equal(allows("test-payments", env, approval, paymentsApproval), false, named);
    for (const capability of capabilities.filter((c) => c !== "payments"))
      assert.equal(
        allows(capability, env, approval, paymentsApproval),
        allows(capability, env, approval, null),
        `${capability} ${named}`,
      );
  }
  // Development and staging never take live payments, approved or not, and keep their own capabilities.
  for (const env of settings.filter((env) => !productionSettings.includes(env))) {
    assert.equal(livePayments(env, approval, paymentsApproval), false, JSON.stringify(env));
    for (const capability of capabilities)
      assert.equal(
        allows(capability, env, approval, paymentsApproval),
        allows(capability, env, approval, null),
      );
  }
  // The code holds neither approval.
  assert.equal(livePayments({ NODE_ENV: "production" }), false);
  assert.equal(allows("payments", { NODE_ENV: "production" }), false);
});
