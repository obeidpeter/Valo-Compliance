import test from "node:test";
import assert from "node:assert/strict";
import { PROFILE_CAPABILITIES, allows, assertCapability, type Capability } from "./profile-capabilities";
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

test("development keeps every capability, and production has none until the launch change", () => {
  assert.ok(capabilities.length > 0);
  for (const capability of capabilities) {
    const named: readonly string[] = PROFILE_CAPABILITIES[capability];
    assert.ok(named.includes("development"), capability);
    assert.ok(!named.includes("production"), capability);
    assert.equal(allows(capability, { NODE_ENV: "development" }), true, capability);
    for (const env of [
      { NODE_ENV: "production" },
      { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    ])
      assert.equal(allows(capability, env), false, capability);
  }
});

test("staging has the customer features, payments in test mode, the stand-in sender, the request counts and the operational jobs' schedule, and nothing else", () => {
  const staging = capabilities.filter((capability) => allows(capability, profiles.staging));
  assert.deepEqual(staging.sort(), [
    "customer-features",
    "message-stand-in",
    "operational-jobs",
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
