import test from "node:test";
import assert from "node:assert/strict";
import {
  rehearsalConfiguration,
  stagingConfiguration,
  verifyRehearsalDatabase,
  verifyRuntimeDatabase,
  verifyRuntimeLogin,
  verifyStagingDatabase,
  assertApplicationRuntime,
} from "./valo-runtime-activation";
import { privateStorageScope } from "./valo-storage-scope";
const env = {
  NODE_ENV: "production",
  PRIVATE_OBJECT_DIR: "/synthetic-bucket/development",
  VALO_PRODUCTION_PRIVATE_OBJECT_DIR: "/synthetic-bucket/production",
  VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
  VALO_WORKER_REPLICAS: "1",
  VALO_RELEASE_SHA: "a".repeat(40),
  VALO_WORKER_HEALTH_PORT: "8082",
  PORT: "8080",
  VALO_RUNTIME_ACTIVATION: "private-rehearsal-v1",
  VALO_PRODUCTION_DATABASE_ID: "11111111-1111-4111-8111-111111111111",
  VALO_EXTERNAL_MONITORING: "healthchecks",
  VALO_WORKER_MONITOR_URL: "https://hc-ping.com/" + "11111111-1111-4111-8111-111111111111",
  VALO_OPERATIONS_MONITOR_URL: "https://hc-ping.com/" + "22222222-2222-4222-8222-222222222222",
  VALO_TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
  SESSION_SECRET: "synthetic-production-rehearsal-only-key",
  VALO_CUSTOMER_AI_ENABLED: "false",
  VALO_SANDBOX_CHECKOUT_ENABLED: "false",
  VALO_SANDBOX_REFUNDS_ENABLED: "false",
  VALO_SANDBOX_DISPUTES_ENABLED: "false",
};
test("production activation cannot be granted by configuration inspection or a development copy", async () => {
  const config = rehearsalConfiguration(env);
  const marker = {
    instance_id: config.databaseId,
    environment: "production-rehearsal",
    storage_fingerprint: config.storageFingerprint,
  };
  let actual = marker,
    unsafe = false,
    queueMissing = false,
    version = 46;
  const query = async (sql: string) => ({
    rows: sql.includes("valo_runtime_identity")
      ? [actual]
      : sql.includes(" AS unsafe")
        ? [{ unsafe }]
        : sql.includes("valo_jobs.version")
          ? [{ version }]
          : queueMissing
            ? []
            : [
                { name: "valo-manual-export-v1", policy: "standard", retry_limit: 2, expire_seconds: 120 },
                { name: "valo-workspace-data-v1", policy: "standard", retry_limit: 0, expire_seconds: 360 },
              ],
  });
  assert.equal((await verifyRehearsalDatabase(query, env)).customerTrafficEnabled, false);
  for (const changed of [
    { environment: "development" },
    { instance_id: "other" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    actual = { ...marker, ...changed };
    await assert.rejects(verifyRehearsalDatabase(query, env), /IDENTITY_MISMATCH/);
  }
  actual = marker;
  unsafe = true;
  await assert.rejects(verifyRehearsalDatabase(query, env), /FIXTURE_ONLY/);
  unsafe = false;
  queueMissing = true;
  await assert.rejects(verifyRehearsalDatabase(query, env), /QUEUE_PREFLIGHT/);
  queueMissing = false;
  version = 45;
  await assert.rejects(verifyRehearsalDatabase(query, env), /QUEUE_VERSION/);
  for (const port of [undefined, "0", "65536", "8080\n"])
    assert.throws(() => rehearsalConfiguration({ ...env, PORT: port }));
  for (const name of [
    "VALO_CUSTOMER_AI_ENABLED",
    "VALO_SANDBOX_CHECKOUT_ENABLED",
    "VALO_SANDBOX_REFUNDS_ENABLED",
    "VALO_SANDBOX_DISPUTES_ENABLED",
  ])
    for (const value of [undefined, "true"])
      assert.throws(() => rehearsalConfiguration({ ...env, [name]: value }), /EFFECTS_MUST_BE_DISABLED/);
  for (const proxies of [undefined, "", "  "])
    assert.throws(
      () => rehearsalConfiguration({ ...env, VALO_TRUSTED_PROXY_CIDRS: proxies }),
      /PRODUCTION_REHEARSAL_CONFIGURATION_REQUIRED/,
    );
  assert.throws(
    () => rehearsalConfiguration({ ...env, VALO_ISOLATED_RECOVERY: "synthetic-local-only" }),
    /RECOVERY_CANNOT/,
  );
  const saved = { ...process.env };
  try {
    Object.assign(process.env, env);
    assert.throws(assertApplicationRuntime, /RUNTIME_NOT_VERIFIED/);
  } finally {
    for (const key of Object.keys(env))
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
  }
});

// Staging (docs/architecture/launch-profiles.md, slice 1): its own database, private files and identity.
const staging = {
  NODE_ENV: "production",
  VALO_ENVIRONMENT: "staging",
  VALO_STAGING_PRIVATE_OBJECT_DIR: "/synthetic-bucket/staging",
  VALO_WORKER_TOPOLOGY: "replit-reserved-vm-same-app",
  VALO_WORKER_REPLICAS: "1",
  VALO_RELEASE_SHA: "b".repeat(40),
  VALO_WORKER_HEALTH_PORT: "8082",
  PORT: "8080",
  VALO_STAGING_DATABASE_ID: "33333333-3333-4333-8333-333333333333",
  VALO_EXTERNAL_MONITORING: "healthchecks",
  VALO_WORKER_MONITOR_URL: "https://hc-ping.com/" + "33333333-3333-4333-8333-333333333333",
  VALO_OPERATIONS_MONITOR_URL: "https://hc-ping.com/" + "44444444-4444-4444-8444-444444444444",
  VALO_TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
  SESSION_SECRET: "synthetic-staging-only-signing-key",
  VALO_CUSTOMER_AI_ENABLED: "false",
  VALO_SANDBOX_CHECKOUT_ENABLED: "false",
  VALO_SANDBOX_REFUNDS_ENABLED: "false",
  VALO_SANDBOX_DISPUTES_ENABLED: "false",
  CLERK_PUBLISHABLE_KEY: "pk_test_synthetic",
  CLERK_SECRET_KEY: "sk_test_synthetic",
  PAYSTACK_SECRET_KEY: "sk_test_synthetic",
};
test("staging starts only as itself: its own database, private files and test keys, and none of production's", async () => {
  const config = stagingConfiguration(staging);
  assert.equal(config.databaseId, staging.VALO_STAGING_DATABASE_ID);
  assert.equal(config.storageFingerprint, privateStorageScope("staging", staging).fingerprint);
  // Each requirement refuses on its own.
  for (const [changed, code] of [
    [{ VALO_ENVIRONMENT: undefined }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ NODE_ENV: "development" }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_STAGING_DATABASE_ID: undefined }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_STAGING_DATABASE_ID: "not-a-uuid" }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_STAGING_PRIVATE_OBJECT_DIR: undefined }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_RELEASE_SHA: "short" }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_TRUSTED_PROXY_CIDRS: " " }, /STAGING_CONFIGURATION_REQUIRED/],
    [{ VALO_RUNTIME_ACTIVATION: "private-rehearsal-v1" }, /STAGING_CARRIES_PRODUCTION_SETTING/],
    [{ VALO_PRODUCTION_DATABASE_ID: env.VALO_PRODUCTION_DATABASE_ID }, /STAGING_CARRIES_PRODUCTION_SETTING/],
    [
      { VALO_PRODUCTION_PRIVATE_OBJECT_DIR: "/synthetic-bucket/production" },
      /STAGING_CARRIES_PRODUCTION_SETTING/,
    ],
    [{ VALO_CUSTOMER_AI_ENABLED: "true" }, /STAGING_EFFECTS_MUST_BE_DISABLED/],
    [{ VALO_SANDBOX_CHECKOUT_ENABLED: undefined }, /STAGING_SANDBOX_SWITCH_REQUIRED/],
    [{ VALO_SANDBOX_REFUNDS_ENABLED: "yes" }, /STAGING_SANDBOX_SWITCH_REQUIRED/],
    [{ VALO_SANDBOX_DISPUTES_ENABLED: "" }, /STAGING_SANDBOX_SWITCH_REQUIRED/],
    [{ VALO_SANDBOX_CHECKOUT_ENABLED: "true", PAYSTACK_SECRET_KEY: undefined }, /STAGING_TEST_KEY_REQUIRED/],
    [{ VALO_SANDBOX_DISPUTES_ENABLED: "true", PAYSTACK_SECRET_KEY: "" }, /STAGING_LIVE_KEY_REFUSED/],
    [
      { VALO_SANDBOX_CHECKOUT_ENABLED: "true", PAYSTACK_SECRET_KEY: "sk_live_synthetic" },
      /STAGING_LIVE_KEY_REFUSED/,
    ],
    [{ PAYSTACK_SECRET_KEY: "sk_live_synthetic" }, /STAGING_LIVE_KEY_REFUSED/],
    [{ CLERK_SECRET_KEY: "sk_live_synthetic" }, /STAGING_LIVE_KEY_REFUSED/],
    [{ CLERK_PUBLISHABLE_KEY: "pk_live_synthetic" }, /STAGING_LIVE_KEY_REFUSED/],
    [{ SESSION_SECRET: "short" }, /STAGING_SIGNING_KEY_REQUIRED/],
    [{ VALO_ISOLATED_RECOVERY: "synthetic-local-only" }, /RECOVERY_CANNOT_ACTIVATE_STAGING/],
  ] as const)
    assert.throws(() => stagingConfiguration({ ...staging, ...changed }), code, JSON.stringify(changed));
  // Without a key of a provider, staging still starts; the provider's features stay off.
  assert.doesNotThrow(() => stagingConfiguration({ ...staging, PAYSTACK_SECRET_KEY: undefined }));
  // With the provider's test key it takes payments in test mode, as development does.
  assert.doesNotThrow(() =>
    stagingConfiguration({
      ...staging,
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      VALO_SANDBOX_REFUNDS_ENABLED: "true",
      VALO_SANDBOX_DISPUTES_ENABLED: "true",
    }),
  );
  // Staging's files may not overlap another environment's this host names.
  assert.throws(
    () => stagingConfiguration({ ...staging, PRIVATE_OBJECT_DIR: "/synthetic-bucket/staging/inner" }),
    /STAGING_CONFIGURATION_REQUIRED/,
  );
  // Nor does production carry staging's own settings.
  for (const name of ["VALO_STAGING_DATABASE_ID", "VALO_STAGING_PRIVATE_OBJECT_DIR"])
    assert.throws(
      () => rehearsalConfiguration({ ...env, [name]: staging[name as keyof typeof staging] }),
      /PRODUCTION_CARRIES_STAGING_SETTING/,
    );

  // Its database must be marked as staging's own, with these files, and hold the export queues.
  const marker = {
    instance_id: config.databaseId,
    environment: "staging",
    storage_fingerprint: config.storageFingerprint,
  };
  let actual: Record<string, unknown> = marker;
  const query = async (sql: string) => ({
    rows: sql.includes("valo_runtime_identity")
      ? [actual]
      : sql.includes("valo_jobs.version")
        ? [{ version: 46 }]
        : [
            { name: "valo-manual-export-v1", policy: "standard", retry_limit: 2, expire_seconds: 120 },
            { name: "valo-workspace-data-v1", policy: "standard", retry_limit: 0, expire_seconds: 360 },
          ],
  });
  assert.equal((await verifyStagingDatabase(query, staging)).customerTrafficEnabled, false);
  assert.equal((await verifyRuntimeDatabase(query, staging))?.customerTrafficEnabled, false);
  for (const changed of [
    { environment: "production-rehearsal" },
    { environment: "development" },
    { instance_id: env.VALO_PRODUCTION_DATABASE_ID },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    actual = { ...marker, ...changed };
    await assert.rejects(verifyStagingDatabase(query, staging), /STAGING_DATABASE_IDENTITY_MISMATCH/);
  }
  // A staging database is no production database, and the reverse.
  actual = marker;
  await assert.rejects(verifyRehearsalDatabase(query, env), /PRODUCTION_DATABASE_IDENTITY_MISMATCH/);
  // Development checks no database.
  assert.equal(await verifyRuntimeDatabase(query, { NODE_ENV: "development" }), undefined);
  const saved = { ...process.env };
  try {
    Object.assign(process.env, staging);
    assert.throws(assertApplicationRuntime, /STAGING_RUNTIME_NOT_VERIFIED/);
  } finally {
    for (const key of Object.keys(staging))
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
  }
});

test("staging and production refuse a login that owns or can change the schema, and development keeps its own", async () => {
  const service = {
    administers: false,
    creates_schemas: false,
    creates_objects: false,
    owns_public: false,
    owns_tables: false,
  };
  const answering = (row: Record<string, unknown> | undefined) => async () => ({ rows: row ? [row] : [] });
  const staging = { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" };
  const production = { NODE_ENV: "production" };
  for (const profile of [staging, production]) {
    assert.deepEqual(await verifyRuntimeLogin(answering(service), profile), { ownsNothing: true });
    const code =
      profile === staging ? "STAGING_DATABASE_LOGIN_OWNS_SCHEMA" : "PRODUCTION_DATABASE_LOGIN_OWNS_SCHEMA";
    // Each way of owning or changing the schema is refused on its own, and so is an answer that is not the login's.
    for (const field of Object.keys(service))
      await assert.rejects(
        verifyRuntimeLogin(answering({ ...service, [field]: true }), profile),
        { code },
        field,
      );
    await assert.rejects(verifyRuntimeLogin(answering({ ...service, owns_tables: null }), profile), { code });
    await assert.rejects(verifyRuntimeLogin(answering(undefined), profile), { code });
  }
  // Development is not asked.
  let asked = false;
  assert.equal(
    await verifyRuntimeLogin(
      async () => {
        asked = true;
        return { rows: [] };
      },
      { NODE_ENV: "development" },
    ),
    undefined,
  );
  assert.equal(asked, false);
});
