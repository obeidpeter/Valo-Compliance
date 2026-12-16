import test from "node:test";
import assert from "node:assert/strict";
import {
  paymentMode,
  rehearsalConfiguration,
  signinInstance,
  stagingConfiguration,
  verifyRehearsalDatabase,
  verifyRuntimeDatabase,
  verifyRuntimeLogin,
  verifyStagingDatabase,
  assertApplicationRuntime,
} from "./valo-runtime-activation";
import { privateStorageScope } from "./valo-storage-scope";
import { assertDocumentExportFormatAvailable, assertWorkerMayStart } from "./worker-topology";
import { workspaceActorFromRecord } from "./workspace-context";
import { LAUNCH_APPROVAL } from "@workspace/valo-core/launch-approval";
import { LIVE_PAYMENTS_APPROVAL } from "@workspace/valo-core/live-payments-approval";
import {
  assignEmptyDatabase,
  launchProductionDatabase,
  prepareEmptyQueue,
  recordIdentityKeys,
  scheduleLivePayments,
  syncOperationalSchedules,
  unscheduleLivePayments,
} from "../lib/valo-production-bootstrap";
/** A publishable key of the sign-in provider for a host, in its format: no credential, built here. */
const publishableKey = (mode: "test" | "live", host: string) =>
  `pk_${mode}_` + Buffer.from(host + "$").toString("base64");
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
test("Autoscale requires zero workers, no supervisor heartbeat settings and the same production identity", () => {
  const paused = {
    ...env,
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
    VALO_WORKER_REPLICAS: "0",
    VALO_WORKER_HEALTH_PORT: undefined,
    VALO_EXTERNAL_MONITORING: undefined,
    VALO_WORKER_MONITOR_URL: undefined,
    VALO_OPERATIONS_MONITOR_URL: undefined,
  };
  assert.deepEqual(rehearsalConfiguration(paused), rehearsalConfiguration(env));
  const pausedStaging = {
    ...staging,
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
    VALO_WORKER_REPLICAS: "0",
    VALO_WORKER_HEALTH_PORT: undefined,
    VALO_EXTERNAL_MONITORING: undefined,
    VALO_WORKER_MONITOR_URL: undefined,
    VALO_OPERATIONS_MONITOR_URL: undefined,
  };
  assert.deepEqual(stagingConfiguration(pausedStaging), stagingConfiguration(staging));
  for (const changes of [
    { VALO_WORKER_REPLICAS: "1" },
    { VALO_WORKER_HEALTH_PORT: "8082" },
    { VALO_EXTERNAL_MONITORING: "healthchecks" },
    { VALO_WORKER_MONITOR_URL: staging.VALO_WORKER_MONITOR_URL },
    { VALO_OPERATIONS_MONITOR_URL: staging.VALO_OPERATIONS_MONITOR_URL },
    { VALO_RUNTIME_ACTIVATION: "private-rehearsal-v1" },
  ])
    assert.throws(() => stagingConfiguration({ ...pausedStaging, ...changes }));
  for (const changes of [
    { VALO_WORKER_REPLICAS: "1" },
    { VALO_WORKER_HEALTH_PORT: "8082" },
    { VALO_EXTERNAL_MONITORING: "healthchecks" },
    { VALO_WORKER_MONITOR_URL: env.VALO_WORKER_MONITOR_URL },
    { VALO_OPERATIONS_MONITOR_URL: env.VALO_OPERATIONS_MONITOR_URL },
    { VALO_TRUSTED_PROXY_CIDRS: undefined },
    { VALO_PRODUCTION_DATABASE_ID: undefined },
    { VALO_LIVE_PAYMENTS: "approved-live-payments" },
  ])
    assert.throws(() => rehearsalConfiguration({ ...paused, ...changes }));
});

test("a paused worker allows inline Word and AST PDF format checks while refusing unsupported formats, workspace exports and reminder opt-in before any database or queue call", async () => {
  const previous = { topology: process.env.VALO_WORKER_TOPOLOGY, database: process.env.DATABASE_URL };
  process.env.VALO_WORKER_TOPOLOGY = "replit-autoscale-web";
  process.env.DATABASE_URL ??= "postgresql://synthetic@127.0.0.1:1/never_connected";
  try {
    const { requestExport } = await import("../modules/exports/valo-exports");
    const { createWorkspaceExport, retryWorkspaceExport } =
      await import("../modules/privacy/valo-workspace-export-jobs");
    const { saveReminderPreferences } = await import("../modules/tasks/valo-tasks");
    const { accessRepliesAllowed } = await import("../modules/messages/message-policy");
    const actor = workspaceActorFromRecord({ workspaceId: "synthetic", identityId: "synthetic" });
    assert.doesNotThrow(() => assertDocumentExportFormatAvailable("docx"));
    assert.doesNotThrow(() => assertDocumentExportFormatAvailable("pdf"));
    assert.throws(() => assertDocumentExportFormatAvailable("html"), { status: 503 });
    assert.throws(() => assertDocumentExportFormatAvailable(undefined), { status: 503 });
    for (const operation of [
      () => requestExport(actor, "synthetic", "synthetic", {}),
      () => requestExport(actor, "synthetic", "synthetic", { format: "html" }),
      () => createWorkspaceExport(actor, "synthetic"),
      () => retryWorkspaceExport(actor, "synthetic", 0),
      () => saveReminderPreferences(actor, { enabled: true, offsets: [1], expectedRevision: 0 }),
    ])
      await assert.rejects(operation(), { status: 503 });
    assert.equal(
      accessRepliesAllowed({ VALO_ACCESS_REPLIES: "allowed", VALO_WORKER_TOPOLOGY: "replit-autoscale-web" }),
      false,
    );
    assert.throws(assertWorkerMayStart, /AUTOSCALE_WORKER_PAUSED/);
  } finally {
    if (previous.topology === undefined) delete process.env.VALO_WORKER_TOPOLOGY;
    else process.env.VALO_WORKER_TOPOLOGY = previous.topology;
    if (previous.database === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.database;
  }
});
test("production activation cannot be granted by configuration inspection or a development copy", async () => {
  const config = rehearsalConfiguration(env);
  const marker = {
    instance_id: config.databaseId,
    environment: "production-rehearsal",
    storage_fingerprint: config.storageFingerprint,
    signin_instance: null,
    payment_mode: null,
  };
  let actual: Record<string, unknown> = marker,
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
  // Its sign-in instance and payment mode are the ones recorded when it was set up (launch-profiles.md,
  // slice 5): none here, so a process given a key of either does not start, and one recorded is required.
  // A live key signs in with the instance of the site's own host, as the API's identity middleware does.
  const live = {
    CLERK_PUBLISHABLE_KEY: publishableKey("live", "clerk.elsewhere.invalid"),
    VALO_TRUSTED_ORIGIN: "https://valo.example.invalid",
  };
  for (const [changed, keys, code] of [
    [{ signin_instance: "clerk.example.invalid" }, {}, /PRODUCTION_SIGNIN_INSTANCE_MISMATCH/],
    [{ payment_mode: "live" }, {}, /PRODUCTION_PAYMENT_MODE_MISMATCH/],
    [{}, live, /PRODUCTION_SIGNIN_INSTANCE_MISMATCH/],
    [{}, { CLERK_PUBLISHABLE_KEY: live.CLERK_PUBLISHABLE_KEY }, /SIGNIN_SITE_ORIGIN_REQUIRED/],
    // The site moved to another host signs in with another instance, until that one is recorded.
    [
      { signin_instance: "clerk.valo.example.invalid" },
      { ...live, VALO_TRUSTED_ORIGIN: "https://moved.example.invalid" },
      /PRODUCTION_SIGNIN_INSTANCE_MISMATCH/,
    ],
    [{}, { PAYSTACK_SECRET_KEY: "sk_live_synthetic" }, /PRODUCTION_PAYMENT_MODE_MISMATCH/],
    [
      { payment_mode: "live" },
      { PAYSTACK_SECRET_KEY: "sk_test_synthetic" },
      /PRODUCTION_PAYMENT_MODE_MISMATCH/,
    ],
  ] as const) {
    actual = { ...marker, ...changed };
    await assert.rejects(verifyRehearsalDatabase(query, { ...env, ...keys }), code, JSON.stringify(changed));
  }
  actual = { ...marker, signin_instance: "clerk.valo.example.invalid", payment_mode: "live" };
  assert.equal(
    (await verifyRehearsalDatabase(query, { ...env, ...live, PAYSTACK_SECRET_KEY: "sk_live_synthetic" }))
      .customerTrafficEnabled,
    false,
  );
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
  CLERK_PUBLISHABLE_KEY: publishableKey("test", "clerk.staging-synthetic.invalid"),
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
    signin_instance: "clerk.staging-synthetic.invalid",
    payment_mode: "test",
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
  // And it records the sign-in instance and payment mode staging was set up with (slice 5): a process
  // pointed at another instance, or at none, or at another mode, does not start.
  for (const [changed, keys, code] of [
    [{ signin_instance: "clerk.production-synthetic.invalid" }, {}, /STAGING_SIGNIN_INSTANCE_MISMATCH/],
    [{ signin_instance: null }, {}, /STAGING_SIGNIN_INSTANCE_MISMATCH/],
    [{ payment_mode: null }, {}, /STAGING_PAYMENT_MODE_MISMATCH/],
    [{ payment_mode: "live" }, {}, /STAGING_PAYMENT_MODE_MISMATCH/],
    [
      {},
      { CLERK_PUBLISHABLE_KEY: publishableKey("test", "clerk.production-synthetic.invalid") },
      /STAGING_SIGNIN_INSTANCE_MISMATCH/,
    ],
    [{}, { CLERK_PUBLISHABLE_KEY: undefined }, /STAGING_SIGNIN_INSTANCE_MISMATCH/],
    [{}, { PAYSTACK_SECRET_KEY: undefined }, /STAGING_PAYMENT_MODE_MISMATCH/],
    // A key that names no instance is refused, never compared.
    [{}, { CLERK_PUBLISHABLE_KEY: "pk_test_synthetic" }, /SIGNIN_KEY_INVALID/],
  ] as const) {
    actual = { ...marker, ...changed };
    await assert.rejects(verifyStagingDatabase(query, { ...staging, ...keys }), code, JSON.stringify(keys));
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

test("a configuration signs in with its test key's instance, or with a live key the instance of the site's own host, and its payment mode is its key's", () => {
  assert.equal(signinInstance({}), null);
  assert.equal(signinInstance({ CLERK_PUBLISHABLE_KEY: "" }), null);
  // A test key is used as it is, whatever the site's origin.
  for (const origin of [undefined, "https://valo.example.invalid"])
    assert.equal(
      signinInstance({
        CLERK_PUBLISHABLE_KEY: publishableKey("test", "Clerk.Example.Invalid"),
        VALO_TRUSTED_ORIGIN: origin,
      }),
      "clerk.example.invalid",
    );
  // A live key is the instance of the site's own host, whatever host the configured key names.
  assert.equal(
    signinInstance({
      CLERK_PUBLISHABLE_KEY: publishableKey("live", "clerk.elsewhere.invalid"),
      VALO_TRUSTED_ORIGIN: "https://Valo.Example.Invalid",
    }),
    "clerk.valo.example.invalid",
  );
  for (const origin of [undefined, "", "http://valo.example.invalid", "https://valo.example.invalid/path"])
    assert.throws(
      () =>
        signinInstance({
          CLERK_PUBLISHABLE_KEY: publishableKey("live", "clerk.elsewhere.invalid"),
          VALO_TRUSTED_ORIGIN: origin,
        }),
      /SIGNIN_SITE_ORIGIN_REQUIRED/,
      String(origin),
    );
  for (const key of [
    "pk_test_synthetic",
    "pk_live_synthetic",
    publishableKey("test", "localhost"),
    publishableKey("test", "clerk.example.invalid/path"),
    publishableKey("test", "clerk..invalid"),
    publishableKey("test", "-clerk.example.invalid"),
    "sk_test_" + Buffer.from("clerk.example.invalid$").toString("base64"),
  ])
    assert.throws(
      () =>
        signinInstance({ CLERK_PUBLISHABLE_KEY: key, VALO_TRUSTED_ORIGIN: "https://valo.example.invalid" }),
      /SIGNIN_KEY_INVALID/,
      key,
    );
  assert.equal(paymentMode({}), null);
  assert.equal(paymentMode({ PAYSTACK_SECRET_KEY: "sk_test_synthetic" }), "test");
  assert.equal(paymentMode({ PAYSTACK_SECRET_KEY: "sk_live_synthetic" }), "live");
  for (const key of ["pk_test_synthetic", "sk_synthetic", "SK_TEST_synthetic"])
    assert.throws(() => paymentMode({ PAYSTACK_SECRET_KEY: key }), /PAYMENT_KEY_INVALID/, key);
});

test("the bootstrap records staging's sign-in instance and payment mode, and only the operator's approved command changes them, on staging's own database", async () => {
  const config = stagingConfiguration(staging);
  let row: Record<string, unknown> = {
    instance_id: config.databaseId,
    environment: "development",
    storage_fingerprint: null,
    signin_instance: null,
    payment_mode: null,
  };
  const query = async (sql: string, values: unknown[] = []) => {
    if (sql.startsWith("UPDATE valo_runtime_identity SET environment=$2"))
      row = {
        ...row,
        storage_fingerprint: values[0],
        environment: values[1],
        signin_instance: values[2],
        payment_mode: values[3],
      };
    else if (sql.startsWith("UPDATE valo_runtime_identity SET signin_instance=$1"))
      row = { ...row, signin_instance: values[0], payment_mode: values[1] };
    else if (sql.startsWith("UPDATE")) throw Error(`unexpected write: ${sql}`);
    return {
      rows: sql.includes("FROM valo_runtime_identity")
        ? [row]
        : sql.includes("AS populated")
          ? [{ populated: false }]
          : [],
    };
  };
  // The row as the queries left it, past the narrowing of the assertions above.
  const current = (): Record<string, unknown> => row;
  await assignEmptyDatabase("staging", query, {
    ...staging,
    VALO_EMPTY_DATABASE_BOOTSTRAP: "approved-empty-staging",
  });
  assert.deepEqual(
    { signin: row.signin_instance, payment: row.payment_mode, environment: row.environment },
    { signin: "clerk.staging-synthetic.invalid", payment: "test", environment: "staging" },
  );
  const marked = row;
  // A changed key is recorded only by the command with staging's own approval word, and only in full.
  const changed = {
    ...staging,
    CLERK_PUBLISHABLE_KEY: publishableKey("test", "clerk.renewed-synthetic.invalid"),
  };
  for (const [label, env, code] of [
    ["no approval", changed, /EXPLICIT_IDENTITY_KEYS_RECORD_REQUIRED/],
    [
      "production's approval",
      { ...changed, VALO_IDENTITY_KEYS_RECORD: "approved-rehearsal-keys" },
      /EXPLICIT_IDENTITY_KEYS_RECORD_REQUIRED/,
    ],
    [
      "a live key",
      {
        ...changed,
        VALO_IDENTITY_KEYS_RECORD: "approved-staging-keys",
        PAYSTACK_SECRET_KEY: "sk_live_synthetic",
      },
      /STAGING_LIVE_KEY_REFUSED/,
    ],
    [
      "a key that names no instance",
      {
        ...changed,
        VALO_IDENTITY_KEYS_RECORD: "approved-staging-keys",
        CLERK_PUBLISHABLE_KEY: "pk_test_synthetic",
      },
      /SIGNIN_KEY_INVALID/,
    ],
  ] as const) {
    await assert.rejects(recordIdentityKeys("staging", query, env), code, label);
    assert.equal(row, marked, label);
  }
  // Nor on a database that is not staging's own: another's, or development's, or one with other files.
  for (const other of [
    { instance_id: "33333333-3333-4333-8333-333333333334" },
    { environment: "development", storage_fingerprint: null },
    { environment: "production-rehearsal" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    row = { ...marked, ...other };
    const before = row;
    await assert.rejects(
      recordIdentityKeys("staging", query, {
        ...changed,
        VALO_IDENTITY_KEYS_RECORD: "approved-staging-keys",
      }),
      /ENVIRONMENT_DATABASE_REQUIRED/,
      JSON.stringify(other),
    );
    assert.equal(row, before);
  }
  row = marked;
  const approved = { ...changed, VALO_IDENTITY_KEYS_RECORD: "approved-staging-keys" };
  assert.deepEqual(await recordIdentityKeys("staging", query, approved), {
    recorded: true,
    environment: "staging",
    before: { signinInstance: "clerk.staging-synthetic.invalid", paymentMode: "test" },
    after: { signinInstance: "clerk.renewed-synthetic.invalid", paymentMode: "test" },
  });
  assert.deepEqual(row, { ...marked, signin_instance: "clerk.renewed-synthetic.invalid" });
  // A key taken away is recorded as none.
  await recordIdentityKeys("staging", query, { ...approved, PAYSTACK_SECRET_KEY: undefined });
  assert.equal(current().payment_mode, null);
});

/** An approval as the owner's would read, for the tests of what the launch opens; the code's own is null. */
const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
const EXPORT_QUEUES = [
  { name: "valo-manual-export-v1", policy: "standard", retry_limit: 2, expire_seconds: 120 },
  { name: "valo-workspace-data-v1", policy: "standard", retry_limit: 0, expire_seconds: 360 },
];

test("a launched production starts only on the database the launch made production's, and a build without the approval refuses it", async () => {
  const config = rehearsalConfiguration(env);
  const launched = {
    instance_id: config.databaseId,
    environment: "production",
    storage_fingerprint: config.storageFingerprint,
    signin_instance: null,
    payment_mode: null,
  };
  let actual: Record<string, unknown> = launched,
    queueMissing = false;
  const asked: string[] = [];
  const query = async (sql: string) => {
    asked.push(sql);
    return {
      rows: sql.includes("valo_runtime_identity")
        ? [actual]
        : sql.includes(" AS unsafe")
          ? [{ unsafe: true }]
          : sql.includes("valo_jobs.version")
            ? [{ version: 46 }]
            : queueMissing
              ? []
              : EXPORT_QUEUES,
    };
  };
  assert.deepEqual(await verifyRuntimeDatabase(query, env, approval), {
    databaseBound: true,
    queuesVerified: true,
    launched: true,
    customerTrafficEnabled: true,
  });
  // It holds customers' data, so it is not asked to hold fixtures only.
  assert.ok(!asked.some((sql) => sql.includes(" AS unsafe")));
  // A build without the approval, as the code is until the owner approves the launch, refuses it.
  await assert.rejects(verifyRuntimeDatabase(query, env, null), /PRODUCTION_DATABASE_IDENTITY_MISMATCH/);
  await assert.rejects(verifyRuntimeDatabase(query, env), /PRODUCTION_DATABASE_IDENTITY_MISMATCH/);
  assert.equal(LAUNCH_APPROVAL, null);
  // The rehearsal's own database waits for the launch command; any other is not production's.
  actual = { ...launched, environment: "production-rehearsal" };
  await assert.rejects(verifyRuntimeDatabase(query, env, approval), /PRODUCTION_LAUNCH_COMMAND_REQUIRED/);
  for (const changed of [
    { environment: "development", storage_fingerprint: null },
    { environment: "staging" },
    { instance_id: "33333333-3333-4333-8333-333333333334" },
    { instance_id: "33333333-3333-4333-8333-333333333334", environment: "production-rehearsal" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    actual = { ...launched, ...changed };
    await assert.rejects(
      verifyRuntimeDatabase(query, env, approval),
      /PRODUCTION_DATABASE_IDENTITY_MISMATCH/,
      JSON.stringify(changed),
    );
  }
  // Its keys are the ones recorded for it, and its export queues the reviewed ones.
  actual = { ...launched, payment_mode: "live" };
  await assert.rejects(verifyRuntimeDatabase(query, env, approval), /PRODUCTION_PAYMENT_MODE_MISMATCH/);
  actual = launched;
  queueMissing = true;
  await assert.rejects(verifyRuntimeDatabase(query, env, approval), /PRODUCTION_QUEUE_PREFLIGHT_FAILED/);
  // A configuration that is not production's own is refused before the database is asked anything.
  asked.length = 0;
  assert.throws(() => rehearsalConfiguration({ ...env, VALO_CUSTOMER_AI_ENABLED: "true" }));
  await assert.rejects(
    verifyRuntimeDatabase(query, { ...env, VALO_CUSTOMER_AI_ENABLED: "true" }, approval),
    /PRODUCTION_REHEARSAL_EFFECTS_MUST_BE_DISABLED/,
  );
  assert.deepEqual(asked, []);
});

test("the launch makes the rehearsal's own database production's, once, on a launched build with the operator's word, when it holds no fixture", async () => {
  const config = rehearsalConfiguration(env);
  const rehearsal = {
    instance_id: config.databaseId,
    environment: "production-rehearsal",
    storage_fingerprint: config.storageFingerprint,
    signin_instance: null,
    payment_mode: null,
  };
  let row: Record<string, unknown> = rehearsal,
    populated = false;
  const asked: string[] = [];
  const nothingAsked: string[] = [];
  const query = async (sql: string, values: unknown[] = []) => {
    asked.push(sql);
    if (sql === "UPDATE valo_runtime_identity SET environment='production' WHERE singleton=true")
      row = { ...row, environment: "production" };
    else if (sql.startsWith("UPDATE valo_runtime_identity SET signin_instance=$1"))
      row = { ...row, signin_instance: values[0], payment_mode: values[1] };
    else if (sql.startsWith("UPDATE") || sql.startsWith("INSERT")) throw Error(`unexpected write: ${sql}`);
    return {
      rows: sql.includes("FROM valo_runtime_identity")
        ? [row]
        : sql.includes("AS populated")
          ? [{ populated }]
          : [],
    };
  };
  let scheduled = 0;
  const operations = async (q: typeof query) => {
    scheduled += 1;
    await q("SELECT valo_jobs.create_queue('synthetic-operations')");
  };
  const word = { ...env, VALO_PRODUCTION_LAUNCH: "approved-production-launch" };
  // Without the owner's approval in the code, or outside production, nothing is asked of the database.
  for (const [label, given, settings] of [
    ["the code's approval", LAUNCH_APPROVAL, word],
    ["no approval", null, word],
    ["staging", approval, { ...staging, VALO_PRODUCTION_LAUNCH: "approved-production-launch" }],
  ] as const) {
    await assert.rejects(
      launchProductionDatabase(query, settings, operations, given),
      /LAUNCH_APPROVAL_REQUIRED/,
      label,
    );
    assert.deepEqual(asked, nothingAsked, label);
  }
  // Nor without the operator's own word for it.
  for (const VALO_PRODUCTION_LAUNCH of [undefined, "", "approved-empty-rehearsal", "approved-rehearsal-keys"])
    await assert.rejects(
      launchProductionDatabase(query, { ...env, VALO_PRODUCTION_LAUNCH }, operations, approval),
      /EXPLICIT_PRODUCTION_LAUNCH_REQUIRED/,
      String(VALO_PRODUCTION_LAUNCH),
    );
  assert.deepEqual(asked, nothingAsked);
  // Only this configuration's rehearsal database is launched: not development's, staging's, production's
  // already, another database or one with other private files.
  for (const other of [
    { environment: "development", storage_fingerprint: null },
    { environment: "staging" },
    { environment: "production" },
    { instance_id: "33333333-3333-4333-8333-333333333334" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    row = { ...rehearsal, ...other };
    await assert.rejects(
      launchProductionDatabase(query, word, operations, approval),
      /REHEARSAL_DATABASE_REQUIRED/,
      JSON.stringify(other),
    );
    assert.equal(row.environment, { ...rehearsal, ...other }.environment);
  }
  // A database that still holds a fixture is not launched.
  row = rehearsal;
  populated = true;
  await assert.rejects(
    launchProductionDatabase(query, word, operations, approval),
    /REHEARSAL_FIXTURES_REMAIN/,
  );
  assert.equal(row.environment, "production-rehearsal");
  assert.equal(scheduled, 0);
  populated = false;
  asked.length = 0;
  assert.deepEqual(await launchProductionDatabase(query, word, operations, approval), {
    launched: true,
    environment: "production",
    customerTrafficEnabled: true,
  });
  assert.equal(row.environment, "production");
  assert.equal(scheduled, 1);
  // The tables a customer's data is in are locked first, and the operational jobs are scheduled before the row
  // says production, in the same transaction.
  assert.match(
    asked[0]!,
    /^LOCK TABLE valo_workspaces,valo_privacy_cases,valo_privacy_tombstones,valo_orders /,
  );
  assert.ok(
    asked.indexOf("SELECT valo_jobs.create_queue('synthetic-operations')") <
      asked.indexOf("UPDATE valo_runtime_identity SET environment='production' WHERE singleton=true"),
  );
  // It is done once: the launched database is no longer a rehearsal's.
  await assert.rejects(
    launchProductionDatabase(query, word, operations, approval),
    /REHEARSAL_DATABASE_REQUIRED/,
  );
  // Its keys are recorded on the launched database by a launched build, and a build without the approval
  // finds no database of its own there.
  const renewed = {
    ...env,
    PAYSTACK_SECRET_KEY: "sk_live_synthetic",
    VALO_IDENTITY_KEYS_RECORD: "approved-rehearsal-keys",
  };
  await assert.rejects(
    recordIdentityKeys("production", query, renewed, null),
    /ENVIRONMENT_DATABASE_REQUIRED/,
  );
  assert.equal(row.payment_mode, null);
  assert.equal((await recordIdentityKeys("production", query, renewed, approval)).environment, "production");
  assert.equal(row.payment_mode, "live");
  row = rehearsal;
  await assert.rejects(
    recordIdentityKeys("production", query, renewed, approval),
    /ENVIRONMENT_DATABASE_REQUIRED/,
  );
});

test("a rehearsal's database is set up with no operational job: only the launch schedules a production's", async () => {
  const asked: string[] = [];
  const query = async (sql: string) => {
    asked.push(sql);
    return { rows: [] };
  };
  let scheduled = 0;
  await assert.rejects(
    prepareEmptyQueue(
      "production",
      query,
      { ...env, VALO_EMPTY_DATABASE_BOOTSTRAP: "approved-empty-rehearsal" },
      "",
      async () => {
        scheduled += 1;
      },
    ),
    /REHEARSAL_SCHEDULES_NO_OPERATIONAL_JOBS/,
  );
  assert.equal(scheduled, 0);
  assert.deepEqual(asked, []);
});

/** An approval of live payments as the owner's would read, for the tests of what it opens; the code's own is null. */
const paymentsApproval = {
  approves: "live-payments" as const,
  approvedOn: "2026-11-29",
  checklistSha256: "1".repeat(64),
};
/** Business details as a live receipt names its seller with, for the tests; none is a real business's. */
const business = {
  VALO_BUSINESS_NAME: "Synthetic Receipts Ltd",
  VALO_BUSINESS_REGISTRATION: "RC 0000000 (synthetic)",
  VALO_BUSINESS_ADDRESS: "1 Synthetic Way, Lagos (synthetic)",
  VALO_BUSINESS_CONTACT: "receipts@valo.example.test",
};

// docs/architecture/live-payments.md: the switch, its approvals and its key (PAY-002).
test("start-up takes the live payments switch only in a launched production whose code holds the owner's approval of them, with a live key, and staging never", () => {
  const live = {
    ...env,
    ...business,
    VALO_LIVE_PAYMENTS: "approved-live-payments",
    PAYSTACK_SECRET_KEY: "sk_live_synthetic",
  };
  assert.equal(
    rehearsalConfiguration(live, approval, paymentsApproval).databaseId,
    env.VALO_PRODUCTION_DATABASE_ID,
  );
  // Without both approvals, as the code is today, or with another word, it is refused.
  for (const [label, settings, launch, payments] of [
    ["the code's approvals", live, LAUNCH_APPROVAL, LIVE_PAYMENTS_APPROVAL],
    ["no approval of live payments", live, approval, null],
    ["the rehearsal, before the launch", live, null, paymentsApproval],
    ["another word", { ...live, VALO_LIVE_PAYMENTS: "true" }, approval, paymentsApproval],
  ] as const)
    assert.throws(
      () => rehearsalConfiguration(settings, launch, payments),
      /LIVE_PAYMENTS_APPROVAL_REQUIRED/,
      label,
    );
  assert.throws(() => rehearsalConfiguration(live), /LIVE_PAYMENTS_APPROVAL_REQUIRED/);
  assert.equal(LIVE_PAYMENTS_APPROVAL, null);
  // Live payments take only a live key.
  for (const key of [undefined, "", "sk_test_synthetic"])
    assert.throws(
      () => rehearsalConfiguration({ ...live, PAYSTACK_SECRET_KEY: key }, approval, paymentsApproval),
      /LIVE_PAYMENTS_KEY_REQUIRED/,
      String(key),
    );
  // Unset or empty, the switch changes nothing.
  for (const VALO_LIVE_PAYMENTS of [undefined, ""])
    assert.doesNotThrow(() => rehearsalConfiguration({ ...env, VALO_LIVE_PAYMENTS }));
  // The sandbox switches stay off in production, with live payments or without.
  assert.throws(
    () =>
      rehearsalConfiguration({ ...live, VALO_SANDBOX_CHECKOUT_ENABLED: "true" }, approval, paymentsApproval),
    /PRODUCTION_REHEARSAL_EFFECTS_MUST_BE_DISABLED/,
  );
  // Staging never carries it.
  assert.throws(
    () => stagingConfiguration({ ...staging, VALO_LIVE_PAYMENTS: "approved-live-payments" }),
    /STAGING_CARRIES_PRODUCTION_SETTING/,
  );
});

// docs/architecture/live-payments.md, slice 2a: a live receipt names its seller (PAY-009).
test("start-up refuses live payments without all four of the business details a live receipt names its seller with", () => {
  const live = {
    ...env,
    ...business,
    VALO_LIVE_PAYMENTS: "approved-live-payments",
    PAYSTACK_SECRET_KEY: "sk_live_synthetic",
  };
  assert.doesNotThrow(() => rehearsalConfiguration(live, approval, paymentsApproval));
  for (const [label, settings] of [
    [
      "none of them",
      { ...env, VALO_LIVE_PAYMENTS: live.VALO_LIVE_PAYMENTS, PAYSTACK_SECRET_KEY: "sk_live_synthetic" },
    ],
    ["no registered number", { ...live, VALO_BUSINESS_REGISTRATION: undefined }],
    ["no address", { ...live, VALO_BUSINESS_ADDRESS: "" }],
    ["a blank name", { ...live, VALO_BUSINESS_NAME: "   " }],
    [
      "a contact over two lines",
      { ...live, VALO_BUSINESS_CONTACT: "receipts@valo.example.test\nsecond line" },
    ],
    ["an address over 200 characters", { ...live, VALO_BUSINESS_ADDRESS: "x".repeat(201) }],
  ] as const)
    assert.throws(
      () => rehearsalConfiguration(settings, approval, paymentsApproval),
      /LIVE_PAYMENTS_BUSINESS_DETAILS_REQUIRED/,
      label,
    );
  // Without the switch, the details are not needed.
  assert.doesNotThrow(() => rehearsalConfiguration({ ...env }));
});

test("the payment jobs are scheduled on a launched production's own database, on a build with both approvals, with the operator's word", async () => {
  const config = rehearsalConfiguration(env);
  const launched = {
    instance_id: config.databaseId,
    environment: "production",
    storage_fingerprint: config.storageFingerprint,
  };
  let row: Record<string, unknown> = launched;
  const asked: string[] = [];
  const nothingAsked: string[] = [];
  const query = async (sql: string) => {
    asked.push(sql);
    return { rows: sql.includes("FROM valo_runtime_identity") ? [row] : [] };
  };
  let installs = 0;
  const install = async () => {
    installs += 1;
    return ["paymentEvents"];
  };
  const word = { ...env, VALO_PAYMENT_JOBS_SCHEDULE: "approved-payment-jobs" };
  // Without both approvals in the code, nothing is asked of the database.
  for (const [label, launch, payments] of [
    ["the code's approvals", LAUNCH_APPROVAL, LIVE_PAYMENTS_APPROVAL],
    ["no approval of live payments", approval, null],
    ["no launch", null, paymentsApproval],
  ] as const)
    await assert.rejects(
      scheduleLivePayments(query, word, install, launch, payments),
      /LIVE_PAYMENTS_APPROVAL_REQUIRED/,
      label,
    );
  await assert.rejects(scheduleLivePayments(query, word, install), /LIVE_PAYMENTS_APPROVAL_REQUIRED/);
  // Nor without the operator's own word for it, which no other command's word stands in for.
  for (const VALO_PAYMENT_JOBS_SCHEDULE of [
    undefined,
    "",
    "approved-live-payments",
    "approved-production-launch",
  ])
    await assert.rejects(
      scheduleLivePayments(
        query,
        { ...env, VALO_PAYMENT_JOBS_SCHEDULE },
        install,
        approval,
        paymentsApproval,
      ),
      /EXPLICIT_PAYMENT_JOBS_SCHEDULE_REQUIRED/,
      String(VALO_PAYMENT_JOBS_SCHEDULE),
    );
  assert.deepEqual(asked, nothingAsked);
  // Only this configuration's launched database: not the rehearsal's, staging's, development's, another database
  // or one with other private files.
  for (const other of [
    { environment: "production-rehearsal" },
    { environment: "staging" },
    { environment: "development", storage_fingerprint: null },
    { instance_id: "33333333-3333-4333-8333-333333333334" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    row = { ...launched, ...other };
    await assert.rejects(
      scheduleLivePayments(query, word, install, approval, paymentsApproval),
      /LAUNCHED_DATABASE_REQUIRED/,
      JSON.stringify(other),
    );
  }
  assert.equal(installs, 0);
  row = launched;
  asked.length = 0;
  assert.deepEqual(await scheduleLivePayments(query, word, install, approval, paymentsApproval), {
    scheduled: ["paymentEvents"],
  });
  assert.equal(installs, 1);
  // The identity row is read, and held, before the schedules are written.
  assert.deepEqual(asked, [
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  ]);
});

// docs/valo/live-payments-runbook.md: before a launched production goes back to a build without the owner's approval of
// live payments, whose worker refuses a schedule it does not expect, the operator takes the payment jobs' schedules off.
test("the payment jobs' schedules are taken off a launched production's own database only with the operator's word for it", async () => {
  const config = rehearsalConfiguration(env);
  const launched = {
    instance_id: config.databaseId,
    environment: "production",
    storage_fingerprint: config.storageFingerprint,
  };
  let row: Record<string, unknown> = launched;
  const asked: string[] = [];
  const query = async (sql: string) => {
    asked.push(sql);
    return { rows: sql.includes("FROM valo_runtime_identity") ? [row] : [] };
  };
  let removals = 0;
  const remove = async () => {
    removals += 1;
    return ["paymentEvents", "refunds"];
  };
  // Only with its own word: not the schedule's, nor any other command's, and nothing is asked of the database first.
  for (const VALO_PAYMENT_JOBS_SCHEDULE of [
    undefined,
    "",
    "approved-payment-jobs",
    "approved-live-payments",
    "approved-production-launch",
  ])
    await assert.rejects(
      unscheduleLivePayments(query, { ...env, VALO_PAYMENT_JOBS_SCHEDULE }, remove),
      /EXPLICIT_PAYMENT_JOBS_REMOVAL_REQUIRED/,
      String(VALO_PAYMENT_JOBS_SCHEDULE),
    );
  assert.deepEqual(asked, []);
  const word = { ...env, VALO_PAYMENT_JOBS_SCHEDULE: "approved-payment-jobs-removal" };
  // And the schedule command refuses the removal's word.
  await assert.rejects(
    scheduleLivePayments(query, word, remove, approval, paymentsApproval),
    /EXPLICIT_PAYMENT_JOBS_SCHEDULE_REQUIRED/,
  );
  // Only this configuration's launched database: not the rehearsal's, staging's, development's, another database
  // or one with other private files.
  for (const other of [
    { environment: "production-rehearsal" },
    { environment: "staging" },
    { environment: "development", storage_fingerprint: null },
    { instance_id: "33333333-3333-4333-8333-333333333334" },
    { storage_fingerprint: "0".repeat(64) },
  ]) {
    row = { ...launched, ...other };
    await assert.rejects(
      unscheduleLivePayments(query, word, remove),
      /LAUNCHED_DATABASE_REQUIRED/,
      JSON.stringify(other),
    );
  }
  assert.equal(removals, 0);
  row = launched;
  asked.length = 0;
  assert.deepEqual(await unscheduleLivePayments(query, word, remove), {
    removed: ["paymentEvents", "refunds"],
  });
  assert.equal(removals, 1);
  // The identity row is read, and held, before the schedules are taken off.
  assert.deepEqual(asked, [
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  ]);
});

test("operational schedule sync requires launch approval, explicit opt-in word, and the launched database", async () => {
  const approval = { approvedOn: "2026-11-29", checklistSha256: "a".repeat(64) };
  const config = rehearsalConfiguration(env, approval);
  const launched = {
    instance_id: config.databaseId,
    environment: "production",
    storage_fingerprint: config.storageFingerprint,
  };
  let row: Record<string, unknown> = launched;
  const asked: string[] = [];
  const query = async (sql: string) => {
    asked.push(sql);
    return { rows: sql.includes("FROM valo_runtime_identity") ? [row] : [] };
  };
  let runs = 0;
  const sync = async () => {
    runs += 1;
    return { createdQueue: false, added: ["messages"], removed: [] };
  };
  const word = { ...env, VALO_OPERATIONS_SYNC: "approved-schedule-sync" };
  await assert.rejects(syncOperationalSchedules(query, word, sync), /LAUNCH_APPROVAL_REQUIRED/);
  for (const VALO_OPERATIONS_SYNC of [undefined, "", "approved-payment-jobs"])
    await assert.rejects(
      syncOperationalSchedules(query, { ...env, VALO_OPERATIONS_SYNC }, sync, approval),
      /EXPLICIT_OPERATIONS_SYNC_REQUIRED/,
    );
  row = { ...launched, environment: "production-rehearsal" };
  await assert.rejects(syncOperationalSchedules(query, word, sync, approval), /LAUNCHED_DATABASE_REQUIRED/);
  assert.equal(runs, 0);
  row = launched;
  asked.length = 0;
  assert.deepEqual(await syncOperationalSchedules(query, word, sync, approval), {
    synced: { createdQueue: false, added: ["messages"], removed: [] },
  });
  assert.equal(runs, 1);
  assert.deepEqual(asked, [
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  ]);
});
