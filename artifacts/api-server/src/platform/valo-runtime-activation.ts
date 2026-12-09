import { createHash } from "node:crypto";
import { isPublishableKey, parsePublishableKey, publishableKeyFromHost } from "@clerk/shared/keys";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import {
  LIVE_PAYMENTS_APPROVAL,
  type LivePaymentsApproval,
} from "@workspace/valo-core/live-payments-approval";
import { businessDetails } from "./business-details";
import { launchedProduction, LIVE_PAYMENTS_WORD, livePayments } from "./profile-capabilities";
import { assertDevelopmentRuntime, runtimeProfile, type RuntimeProfile } from "./valo-development-runtime";
import { externalMonitorConfiguration } from "./valo-external-monitor";
import { deployedPreflight, productionPreflight } from "./valo-production-readiness";
import { privateStorageScope, privateObjectName } from "./valo-storage-scope";
import { parseSiteOrigin } from "./site-origin";
import { environment, setting } from "./settings";
import { workerPaused } from "./worker-topology";

type Environment = Record<string, string | undefined>;
type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;
const profile = "private-rehearsal-v1";
let verifiedBinding: string | undefined;
const fail = (code: string): never => {
  throw Object.assign(Error(code), { code });
};
function binding(env: Environment) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        // oxlint-disable-next-line typescript/require-array-sort-compare -- entries sort by their unique keys; this order is part of the fingerprint
        Object.entries(env)
          .filter(([k]) => /^(NODE_ENV|DATABASE_URL|PRIVATE_OBJECT_DIR|VALO_|REPLIT_DEPLOYMENT)/.test(k))
          .sort(),
      ),
    )
    .digest("hex");
}
/** A rehearsal can run the real export worker; it cannot open customer HTTP traffic.
 * Development flags, an arbitrary NODE_ENV or storage canary cannot activate it. Only a test passes an approval;
 * everything else reads the ones in the code. */
export function rehearsalConfiguration(
  env: Environment,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
) {
  if (
    !productionPreflight(env).configurationValid ||
    env.VALO_RUNTIME_ACTIVATION !== profile ||
    !/^[1-9][0-9]{0,4}$/.test(env.PORT ?? "") ||
    Number(env.PORT) > 65535 ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(
      env.VALO_PRODUCTION_DATABASE_ID ?? "",
    ) ||
    (!workerPaused(env) &&
      (env.VALO_EXTERNAL_MONITORING !== "healthchecks" ||
        !env.VALO_WORKER_MONITOR_URL ||
        !env.VALO_OPERATIONS_MONITOR_URL)) ||
    // Without trusted proxy ranges every anonymous client behind the ingress shares one quota.
    !env.VALO_TRUSTED_PROXY_CIDRS?.trim()
  )
    fail("PRODUCTION_REHEARSAL_CONFIGURATION_REQUIRED");
  // Production carries none of staging's own settings, so neither can be pointed at the other's.
  if (env.VALO_STAGING_DATABASE_ID || env.VALO_STAGING_PRIVATE_OBJECT_DIR)
    fail("PRODUCTION_CARRIES_STAGING_SETTING");
  for (const name of [
    "VALO_CUSTOMER_AI_ENABLED",
    "VALO_SANDBOX_CHECKOUT_ENABLED",
    "VALO_SANDBOX_REFUNDS_ENABLED",
    "VALO_SANDBOX_DISPUTES_ENABLED",
  ])
    if (env[name] !== "false") fail("PRODUCTION_REHEARSAL_EFFECTS_MUST_BE_DISABLED");
  // Live payments only in a launched production whose code holds the owner's approval of them, only with a live
  // key, and only with the business details a live receipt names its seller with (docs/architecture/live-payments.md).
  if (env.VALO_LIVE_PAYMENTS !== undefined && env.VALO_LIVE_PAYMENTS !== "") {
    if (env.VALO_LIVE_PAYMENTS !== LIVE_PAYMENTS_WORD || !livePayments(env, approval, payments))
      fail("LIVE_PAYMENTS_APPROVAL_REQUIRED");
    if (!env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_")) fail("LIVE_PAYMENTS_KEY_REQUIRED");
    if (!businessDetails(env)) fail("LIVE_PAYMENTS_BUSINESS_DETAILS_REQUIRED");
  }
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail("PRODUCTION_SIGNING_KEY_REQUIRED");
  externalMonitorConfiguration(env);
  if (env.VALO_ISOLATED_RECOVERY) fail("RECOVERY_CANNOT_ACTIVATE_PRODUCTION");
  return {
    profile,
    databaseId: env.VALO_PRODUCTION_DATABASE_ID,
    storageFingerprint: privateStorageScope("production", env).fingerprint,
  };
}
const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
/** Staging (docs/architecture/launch-profiles.md): a production build with its own database, private files
 * and identity, which opens to sign-in but holds no live key and calls no provider that costs money.
 * Customer AI stays off; payments run only in the provider's test mode, with its test key. */
export function stagingConfiguration(env: Environment) {
  if (
    env.NODE_ENV !== "production" ||
    env.VALO_ENVIRONMENT !== "staging" ||
    !deployedPreflight(env, "staging").configurationValid ||
    !/^[1-9][0-9]{0,4}$/.test(env.PORT ?? "") ||
    Number(env.PORT) > 65535 ||
    !uuid4.test(env.VALO_STAGING_DATABASE_ID ?? "") ||
    (!workerPaused(env) &&
      (env.VALO_EXTERNAL_MONITORING !== "healthchecks" ||
        !env.VALO_WORKER_MONITOR_URL ||
        !env.VALO_OPERATIONS_MONITOR_URL)) ||
    !env.VALO_TRUSTED_PROXY_CIDRS?.trim()
  )
    fail("STAGING_CONFIGURATION_REQUIRED");
  // Staging carries none of production's own settings, its activation included.
  if (
    env.VALO_RUNTIME_ACTIVATION ||
    env.VALO_PRODUCTION_DATABASE_ID ||
    env.VALO_PRODUCTION_PRIVATE_OBJECT_DIR ||
    env.VALO_LIVE_PAYMENTS
  )
    fail("STAGING_CARRIES_PRODUCTION_SETTING");
  if (env.VALO_CUSTOMER_AI_ENABLED !== "false") fail("STAGING_EFFECTS_MUST_BE_DISABLED");
  // A live key of the payment provider or the sign-in provider never reaches staging.
  for (const [name, test] of [
    ["PAYSTACK_SECRET_KEY", "sk_test_"],
    ["CLERK_SECRET_KEY", "sk_test_"],
    ["CLERK_PUBLISHABLE_KEY", "pk_test_"],
  ] as const)
    if (env[name] !== undefined && !env[name]!.startsWith(test)) fail("STAGING_LIVE_KEY_REFUSED");
  // Staging takes payments in test mode only (its test-payments capability): each sandbox switch says
  // whether it is on, and one that is on needs the provider's test key.
  for (const name of [
    "VALO_SANDBOX_CHECKOUT_ENABLED",
    "VALO_SANDBOX_REFUNDS_ENABLED",
    "VALO_SANDBOX_DISPUTES_ENABLED",
  ]) {
    if (env[name] !== "true" && env[name] !== "false") fail("STAGING_SANDBOX_SWITCH_REQUIRED");
    if (env[name] === "true" && workerPaused(env)) fail("AUTOSCALE_SANDBOX_PAYMENTS_FORBIDDEN");
    if (env[name] === "true" && !env.PAYSTACK_SECRET_KEY) fail("STAGING_TEST_KEY_REQUIRED");
  }
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) fail("STAGING_SIGNING_KEY_REQUIRED");
  externalMonitorConfiguration(env);
  if (env.VALO_ISOLATED_RECOVERY) fail("RECOVERY_CANNOT_ACTIVATE_STAGING");
  return {
    profile: "staging-v1",
    databaseId: env.VALO_STAGING_DATABASE_ID,
    storageFingerprint: privateStorageScope("staging", env).fingerprint,
  };
}
async function verifyExportQueues(query: Query, prefix: "PRODUCTION" | "STAGING") {
  const version = await query("SELECT version FROM valo_jobs.version");
  if (version.rows.length !== 1 || version.rows[0]?.version !== 46) fail(`${prefix}_QUEUE_VERSION_MISMATCH`);
  const queues = await query(
    "SELECT name,policy,retry_limit,expire_seconds FROM valo_jobs.queue WHERE name IN ('valo-manual-export-v1','valo-workspace-data-v1')",
  );
  if (
    queues.rows.length !== 2 ||
    !queues.rows.some(
      (q) =>
        q.name === "valo-manual-export-v1" &&
        q.policy === "standard" &&
        q.retry_limit === 2 &&
        q.expire_seconds === 120,
    ) ||
    !queues.rows.some(
      (q) =>
        q.name === "valo-workspace-data-v1" &&
        q.policy === "standard" &&
        q.retry_limit === 0 &&
        q.expire_seconds === 360,
    )
  )
    fail(`${prefix}_QUEUE_PREFLIGHT_FAILED`);
}
/**
 * The sign-in provider's instance a configuration signs in with, or null without a key: the host its
 * publishable key encodes, for a test key; for a live key, the one the provider derives from the site's
 * own host, as the API's identity middleware and the web app do. The empty-database bootstrap records it
 * on the identity row (launch profiles, slice 5).
 */
export function signinInstance(env: Environment): string | null {
  const configured = env.CLERK_PUBLISHABLE_KEY;
  if (!configured) return null;
  if (!isPublishableKey(configured)) return fail("SIGNIN_KEY_INVALID");
  let key = configured;
  if (configured.startsWith("pk_live_")) {
    // Outside development the site's origin is VALO_TRUSTED_ORIGIN, over https (lib/valo-site-origin).
    const origin = parseSiteOrigin(env.VALO_TRUSTED_ORIGIN, false);
    if (!origin) return fail("SIGNIN_SITE_ORIGIN_REQUIRED");
    key = publishableKeyFromHost(new URL(origin).host, configured);
  }
  const host = parsePublishableKey(key)?.frontendApi.toLowerCase();
  if (host && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(host)) return host;
  return fail("SIGNIN_KEY_INVALID");
}
/** Whether a configuration takes payments in Paystack's test or live mode, or null without a key. */
export function paymentMode(env: Environment): "test" | "live" | null {
  const key = env.PAYSTACK_SECRET_KEY;
  if (!key) return null;
  if (key.startsWith("sk_test_")) return "test";
  if (key.startsWith("sk_live_")) return "live";
  return fail("PAYMENT_KEY_INVALID");
}
/**
 * The sign-in instance and payment mode the database recorded when it was set up must be this
 * configuration's, so that a process pointed at another environment's sign-in provider, or at another
 * payment mode, does not start. A key added or changed later needs its record changed with it.
 */
function verifyRecordedKeys(
  row: Record<string, unknown>,
  env: Environment,
  prefix: "STAGING" | "PRODUCTION",
) {
  if (row.signin_instance !== signinInstance(env)) fail(`${prefix}_SIGNIN_INSTANCE_MISMATCH`);
  if (row.payment_mode !== paymentMode(env)) fail(`${prefix}_PAYMENT_MODE_MISMATCH`);
}
/** Read-only. Staging's marker is assigned once, to an empty database, by the bootstrap; a copy of another
 * environment's database keeps that one's marker and is refused. */
export async function verifyStagingDatabase(query: Query, env: Environment) {
  const config = stagingConfiguration(env);
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint,signin_instance,payment_mode FROM valo_runtime_identity WHERE singleton=true",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "staging" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    fail("STAGING_DATABASE_IDENTITY_MISMATCH");
  verifyRecordedKeys(marker.rows[0]!, env, "STAGING");
  await verifyExportQueues(query, "STAGING");
  return { databaseBound: true, queuesVerified: true, launchReady: false, customerTrafficEnabled: false };
}
/**
 * Staging and production log in as a login that owns nothing (docs/architecture/launch-profiles.md, slice
 * 4): no superuser or role that administers the database, no member of a role that owns a table or the
 * public schema, and unable to create schemas or objects in public. Only the migration's own login changes
 * the schema. Development keeps its owning login.
 */
export async function verifyRuntimeLogin(query: Query, env: Environment = environment()) {
  const profile = runtimeProfile(env);
  if (profile === "development") return undefined;
  const login =
    await query(`SELECT r.rolsuper OR r.rolbypassrls OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication AS administers,
      has_database_privilege(current_user, current_database(), 'CREATE') AS creates_schemas,
      has_schema_privilege(current_user, 'public', 'CREATE') AS creates_objects,
      pg_has_role(current_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'public'), 'USAGE') AS owns_public,
      EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname !~ '^pg_(toast|temp_|toast_temp_)'
          AND pg_has_role(current_user, c.relowner, 'USAGE')) AS owns_tables
    FROM pg_roles r WHERE r.rolname = current_user`);
  const row = login.rows[0];
  if (
    login.rows.length !== 1 ||
    row?.administers !== false ||
    row.creates_schemas !== false ||
    row.creates_objects !== false ||
    row.owns_public !== false ||
    row.owns_tables !== false
  )
    fail(`${profile === "staging" ? "STAGING" : "PRODUCTION"}_DATABASE_LOGIN_OWNS_SCHEMA`);
  return { ownsNothing: true };
}
/** The database check for this process's profile: none in development, and in production the launched
 * database's once the owner's approval of the launch is in the code, the rehearsal's until then. Only a test
 * passes an approval. */
export async function verifyRuntimeDatabase(
  query: Query,
  env: Environment = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
) {
  const profile = runtimeProfile(env);
  if (profile === "staging") return verifyStagingDatabase(query, env);
  if (profile === "production")
    return launchedProduction(env, approval)
      ? verifyLaunchedDatabase(query, env)
      : verifyRehearsalDatabase(query, env);
  return undefined;
}
/**
 * Read-only. A launched production's database (docs/architecture/launch-change.md, slice 2): its identity row
 * says production, as only the launch command makes a rehearsal's, with this configuration's database id,
 * private files and keys. It holds customers' data, so it is not required to hold fixtures only; a database
 * still marked as the rehearsal's waits for the launch command.
 */
async function verifyLaunchedDatabase(query: Query, env: Environment) {
  const config = rehearsalConfiguration(env);
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint,signin_instance,payment_mode FROM valo_runtime_identity WHERE singleton=true",
  );
  if (
    marker.rows.length === 1 &&
    marker.rows[0]?.instance_id === config.databaseId &&
    marker.rows[0]?.environment === "production-rehearsal"
  )
    fail("PRODUCTION_LAUNCH_COMMAND_REQUIRED");
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "production" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    fail("PRODUCTION_DATABASE_IDENTITY_MISMATCH");
  verifyRecordedKeys(marker.rows[0]!, env, "PRODUCTION");
  await verifyExportQueues(query, "PRODUCTION");
  return { databaseBound: true, queuesVerified: true, launched: true, customerTrafficEnabled: true };
}
/** Read-only. The marker is assigned once by a separately reviewed fresh-DB bootstrap.
 * Restoring/copying development retains its development marker and is rejected, and so is a launched
 * database, which only a build with the owner's approval of the launch serves. */
export async function verifyRehearsalDatabase(query: Query, env: Environment) {
  const config = rehearsalConfiguration(env);
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint,signin_instance,payment_mode FROM valo_runtime_identity WHERE singleton=true",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "production-rehearsal" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    fail("PRODUCTION_DATABASE_IDENTITY_MISMATCH");
  verifyRecordedKeys(marker.rows[0]!, env, "PRODUCTION");
  const unsafe =
    await query(`SELECT EXISTS(SELECT 1 FROM valo_workspaces WHERE owner_identity_id NOT LIKE 'synthetic-production-%')
    OR EXISTS(SELECT 1 FROM valo_orders) OR EXISTS(SELECT 1 FROM valo_privacy_tombstones)
    OR EXISTS(SELECT 1 FROM valo_privacy_cases WHERE kind='deletion') AS unsafe`);
  if (unsafe.rows.length !== 1 || unsafe.rows[0]?.unsafe !== false)
    fail("PRODUCTION_REHEARSAL_REQUIRES_FIXTURE_ONLY_DATABASE");
  await verifyExportQueues(query, "PRODUCTION");
  return {
    databaseBound: true,
    fixtureOnly: true,
    queuesVerified: true,
    launchReady: false,
    customerTrafficEnabled: false,
  };
}
/** Outside a production build only development may start, and refuses as it always has; a production build
 * is staging or production, or refuses. */
const startingProfile = () => (setting("NODE_ENV") === "production" ? runtimeProfile() : "development");
export async function initializeApplicationRuntime() {
  const profile = startingProfile();
  if (profile === "development") {
    assertDevelopmentRuntime();
    return;
  }
  const prefix = profile === "staging" ? "STAGING_" : "PRODUCTION_";
  // Fail before connecting if configuration is incomplete.
  if (profile === "staging") stagingConfiguration(environment());
  else rehearsalConfiguration(environment());
  const { Client } = await import("pg");
  const client = new Client({
    connectionString: setting("DATABASE_URL"),
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  try {
    await client.connect();
    await client.query("BEGIN READ ONLY");
    await verifyRuntimeLogin((sql) => client.query(sql), environment());
    await verifyRuntimeDatabase((sql) => client.query(sql), environment());
    await client.query("ROLLBACK");
    verifiedBinding = binding(environment());
  } catch (error) {
    const code = (error as { code?: string }).code;
    fail(code?.startsWith(prefix) ? code : `${prefix}DATABASE_PREFLIGHT_FAILED`);
  } finally {
    await client.end();
  }
}
export function assertApplicationRuntime() {
  const profile = startingProfile();
  if (profile === "development") {
    assertDevelopmentRuntime();
    return;
  }
  if (profile === "staging") stagingConfiguration(environment());
  else rehearsalConfiguration(environment());
  if (!verifiedBinding || verifiedBinding !== binding(environment()))
    fail(profile === "staging" ? "STAGING_RUNTIME_NOT_VERIFIED" : "PRODUCTION_RUNTIME_NOT_VERIFIED");
}
export function runtimeEnvironment(): RuntimeProfile {
  assertApplicationRuntime();
  return startingProfile();
}
export function runtimePrivateScope() {
  return privateStorageScope(runtimeEnvironment());
}
export function assertRuntimeObjectScope(workspaceId: string, key: string) {
  const environment = runtimeEnvironment();
  privateObjectName({ environment, prefix: "private" }, key);
  if (key.split("/")[2] !== workspaceId) fail("PRIVATE_OBJECT_WORKSPACE_MISMATCH");
}
