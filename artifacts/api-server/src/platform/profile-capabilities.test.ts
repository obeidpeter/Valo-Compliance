import test from "node:test";
import assert from "node:assert/strict";
import { PROFILE_CAPABILITIES, allows, assertCapability, type Capability } from "./profile-capabilities";
import { isDevelopmentRuntime } from "./valo-development-runtime";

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
  { NODE_ENV: "production", VALO_ENVIRONMENT: "preview" },
  { NODE_ENV: "test" },
  {},
];

test("development keeps every capability, and production has none until the launch change", () => {
  assert.ok(capabilities.length > 0);
  for (const capability of capabilities) {
    const profiles: readonly string[] = PROFILE_CAPABILITIES[capability];
    assert.ok(profiles.includes("development"), capability);
    assert.ok(!profiles.includes("production"), capability);
    assert.equal(allows(capability, { NODE_ENV: "development" }), true, capability);
    for (const env of [
      { NODE_ENV: "production" },
      { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    ])
      assert.equal(allows(capability, env), false, capability);
  }
});

test("until staging is given a capability, each is allowed exactly where development's own check allows it", () => {
  for (const capability of capabilities)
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
