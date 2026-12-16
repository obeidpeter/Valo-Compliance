import {
  paymentMode,
  rehearsalConfiguration,
  signinInstance,
  stagingConfiguration,
} from "../platform/valo-runtime-activation";
import { launchedProduction, livePayments } from "../platform/profile-capabilities";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import {
  LIVE_PAYMENTS_APPROVAL,
  type LivePaymentsApproval,
} from "@workspace/valo-core/live-payments-approval";
import { createHash } from "node:crypto";
type Query = (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
/** Writes the operational jobs' queue and its schedules in the bootstrap's transaction. The bootstrap command
 * gives it for a profile that schedules any (modules/operations, `writeOperationsQueue`), so that this file
 * loads no database module and the drills can call it in a process of their own. */
export type OperationsInstall = (query: Query) => Promise<unknown>;
/** The deployed profiles an empty database may be given to: each with its own approval word and marker. */
export type BootstrapProfile = "staging" | "production";
const APPROVAL = { production: "approved-empty-rehearsal", staging: "approved-empty-staging" } as const;
const MARKER = { production: "production-rehearsal", staging: "staging" } as const;
const configuration = (profile: BootstrapProfile, env: Record<string, string | undefined>) =>
  profile === "staging" ? stagingConfiguration(env) : rehearsalConfiguration(env);
/** Install the reviewed, pinned pg-boss 46 construction only in a fresh empty
 * rehearsal database. The caller's transaction also covers identity assignment. */
export async function prepareEmptyRehearsalQueue(
  query: Query,
  env: Record<string, string | undefined>,
  construction: string,
) {
  return prepareEmptyQueue("production", query, env, construction);
}
/** The same for a fresh, empty database of either deployed profile. */
export async function prepareEmptyQueue(
  profile: BootstrapProfile,
  query: Query,
  env: Record<string, string | undefined>,
  construction: string,
  installOperations?: OperationsInstall,
) {
  // A rehearsal's database schedules no operational job: the launch writes a launched production's.
  if (installOperations && profile === "production") throw Error("REHEARSAL_SCHEDULES_NO_OPERATIONAL_JOBS");
  const config = configuration(profile, env);
  if (env.VALO_EMPTY_DATABASE_BOOTSTRAP !== APPROVAL[profile])
    throw Error("EXPLICIT_EMPTY_DATABASE_BOOTSTRAP_REQUIRED");
  await query("LOCK TABLE valo_workspaces,valo_privacy_cases,valo_orders IN SHARE ROW EXCLUSIVE MODE");
  const marker = await query(
    "SELECT instance_id,environment FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "development"
  )
    throw Error("NEW_DATABASE_IDENTITY_REQUIRED");
  const contents = await query(
    "SELECT EXISTS(SELECT 1 FROM valo_workspaces) OR EXISTS(SELECT 1 FROM valo_privacy_cases) OR EXISTS(SELECT 1 FROM valo_orders) AS populated",
  );
  if (contents.rows.length !== 1 || contents.rows[0]?.populated !== false)
    throw Error("EMPTY_DATABASE_REQUIRED");
  const existing = await query("SELECT to_regnamespace('valo_jobs') AS installed");
  if (existing.rows[0]?.installed) return; // Existing schemas are checked by preflight, never repaired.
  await installRuntimeQueues(query, construction, installOperations);
}

/** Called by an operator in the transaction that verified the database and locked its identity. */
export async function installRuntimeQueues(
  query: Query,
  construction: string,
  installOperations?: OperationsInstall,
) {
  const sql = construction.replaceAll("\r\n", "\n");
  if (
    createHash("sha256").update(sql).digest("hex") !==
    "be7a0612df5b9359833f32d2eea50fcdb8a5e60f36667646351c6abbd6f49b50"
  )
    throw Error("PINNED_QUEUE_CONSTRUCTION_REQUIRED");
  const body = sql.trim();
  if (!body.startsWith("BEGIN;") || !body.endsWith("COMMIT;")) throw Error("QUEUE_TRANSACTION_SHAPE_INVALID");
  await query(body.slice("BEGIN;".length, -"COMMIT;".length));
  await query("SELECT valo_jobs.create_queue($1,$2::jsonb)", [
    "valo-manual-export-v1",
    JSON.stringify({ policy: "standard", retryLimit: 2, retryDelay: 5, expireInSeconds: 120 }),
  ]);
  await query("SELECT valo_jobs.create_queue($1,$2::jsonb)", [
    "valo-workspace-data-v1",
    JSON.stringify({ policy: "standard", retryLimit: 0, expireInSeconds: 360 }),
  ]);
  // The operational jobs' queue and a schedule for each task the profile schedules: staging's eight
  // (docs/architecture/launch-profiles.md, slice 3). A rehearsal's database schedules none: the launch command
  // writes a launched production's (docs/architecture/launch-change.md, slice 2).
  if (installOperations) await installOperations(query);
  // The service login works the queues and owns none of them (slice 4): it uses the schema, its rows, its
  // sequences and its functions, as the migration gave it public's.
  for (const statement of QUEUE_SERVICE_GRANTS) await query(statement);
}
/** What the service role, through which the API and the worker log in outside development, may do in the
 * queue's schema. */
export const QUEUE_SERVICE_GRANTS = [
  "GRANT USAGE ON SCHEMA valo_jobs TO valo_service",
  "GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA valo_jobs TO valo_service",
  "GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA valo_jobs TO valo_service",
  "GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA valo_jobs TO valo_service",
  "ALTER DEFAULT PRIVILEGES IN SCHEMA valo_jobs GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO valo_service",
] as const;
/** Caller owns a transaction. Never run automatically at process startup. */
export async function assignEmptyRehearsalDatabase(query: Query, env: Record<string, string | undefined>) {
  return assignEmptyDatabase("production", query, env);
}
/** Marks a fresh, empty database as the given profile's, once; a copy of any other database is refused. */
export async function assignEmptyDatabase(
  profile: BootstrapProfile,
  query: Query,
  env: Record<string, string | undefined>,
) {
  const config = configuration(profile, env);
  if (env.VALO_EMPTY_DATABASE_BOOTSTRAP !== APPROVAL[profile])
    throw Error("EXPLICIT_EMPTY_DATABASE_BOOTSTRAP_REQUIRED");
  await query(
    "LOCK TABLE valo_workspaces,valo_privacy_cases,valo_orders,valo_jobs.job IN SHARE ROW EXCLUSIVE MODE",
  );
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "development" ||
    marker.rows[0]?.storage_fingerprint !== null
  )
    throw Error("NEW_DATABASE_IDENTITY_REQUIRED");
  const contents =
    await query(`SELECT EXISTS(SELECT 1 FROM valo_workspaces) OR EXISTS(SELECT 1 FROM valo_privacy_cases)
    OR EXISTS(SELECT 1 FROM valo_orders) OR EXISTS(SELECT 1 FROM valo_jobs.job) AS populated`);
  if (contents.rows.length !== 1 || contents.rows[0]?.populated !== false)
    throw Error("EMPTY_DATABASE_REQUIRED");
  // The sign-in instance and payment mode this environment is set up with, which start-up then requires
  // (launch profiles, slice 5).
  await query(
    "UPDATE valo_runtime_identity SET environment=$2,storage_fingerprint=$1,signin_instance=$3,payment_mode=$4 WHERE singleton=true",
    [config.storageFingerprint, MARKER[profile], signinInstance(env), paymentMode(env)],
  );
  return { assigned: true, environment: MARKER[profile], customerTrafficEnabled: false };
}
const KEYS_APPROVAL = { production: "approved-rehearsal-keys", staging: "approved-staging-keys" } as const;
/**
 * Records, on a database already marked as the profile's own, the sign-in instance and payment mode its
 * configuration now names: after a key is added or changed, start-up refuses the configuration until this
 * is run (launch profiles, slice 5). A launched build's production database is the launched one. Caller owns
 * a transaction. Never run automatically at process startup. Only a test passes an approval.
 */
export async function recordIdentityKeys(
  profile: BootstrapProfile,
  query: Query,
  env: Record<string, string | undefined>,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
) {
  const config = configuration(profile, env);
  if (env.VALO_IDENTITY_KEYS_RECORD !== KEYS_APPROVAL[profile])
    throw Error("EXPLICIT_IDENTITY_KEYS_RECORD_REQUIRED");
  const recorded = { signinInstance: signinInstance(env), paymentMode: paymentMode(env) };
  const expected =
    profile === "production" && launchedProduction(env, approval) ? "production" : MARKER[profile];
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint,signin_instance,payment_mode FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  const row = marker.rows[0];
  if (
    !row ||
    marker.rows.length !== 1 ||
    row.instance_id !== config.databaseId ||
    row.environment !== expected ||
    row.storage_fingerprint !== config.storageFingerprint
  )
    throw Error("ENVIRONMENT_DATABASE_REQUIRED");
  await query("UPDATE valo_runtime_identity SET signin_instance=$1,payment_mode=$2 WHERE singleton=true", [
    recorded.signinInstance,
    recorded.paymentMode,
  ]);
  return {
    recorded: true,
    environment: expected,
    before: { signinInstance: row.signin_instance ?? null, paymentMode: row.payment_mode ?? null },
    after: recorded,
  };
}
const LAUNCH_WORD = "approved-production-launch";
/**
 * The launch (docs/architecture/launch-change.md, slice 2): on a build that carries the owner's approval of the
 * launch, the rehearsal's database becomes production's, once, in the caller's transaction, with the API and
 * the worker stopped. It must be this configuration's rehearsal database and hold no fixture: no workspace,
 * order, privacy request or erasure. The operational jobs a launched production schedules are written with it,
 * and its identity row then says production, which the row's own trigger lets only a rehearsal's row become,
 * as it is. Never run automatically at process startup. Only a test passes an approval.
 */
export async function launchProductionDatabase(
  query: Query,
  env: Record<string, string | undefined>,
  installOperations?: OperationsInstall,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
) {
  if (!launchedProduction(env, approval)) throw Error("LAUNCH_APPROVAL_REQUIRED");
  const config = rehearsalConfiguration(env, approval);
  if (env.VALO_PRODUCTION_LAUNCH !== LAUNCH_WORD) throw Error("EXPLICIT_PRODUCTION_LAUNCH_REQUIRED");
  await query(
    "LOCK TABLE valo_workspaces,valo_privacy_cases,valo_privacy_tombstones,valo_orders IN SHARE ROW EXCLUSIVE MODE",
  );
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "production-rehearsal" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    throw Error("REHEARSAL_DATABASE_REQUIRED");
  const contents =
    await query(`SELECT EXISTS(SELECT 1 FROM valo_workspaces) OR EXISTS(SELECT 1 FROM valo_privacy_cases)
    OR EXISTS(SELECT 1 FROM valo_privacy_tombstones) OR EXISTS(SELECT 1 FROM valo_orders) AS populated`);
  if (contents.rows.length !== 1 || contents.rows[0]?.populated !== false)
    throw Error("REHEARSAL_FIXTURES_REMAIN");
  if (installOperations) await installOperations(query);
  await query("UPDATE valo_runtime_identity SET environment='production' WHERE singleton=true");
  return { launched: true, environment: "production", customerTrafficEnabled: true };
}

const PAYMENT_JOBS_WORD = "approved-payment-jobs";
/**
 * Schedules the payment jobs on a launched production's database once the owner has approved live payments
 * (docs/architecture/live-payments.md): `production-bootstrap --schedule-live-payments`, with
 * `VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs` and the migration's own login, run once by the operator on
 * the first build with both approvals, with the worker stopped: from that build on the worker expects the payment
 * jobs' schedules, and refuses to start without them. A launch on a build that already holds both schedules them
 * itself. Only this configuration's launched database, and only the jobs it does not hold yet. The jobs take no
 * payment until live payments are switched on (VALO_LIVE_PAYMENTS), and none once they are switched off.
 */
export async function scheduleLivePayments(
  query: Query,
  env: Record<string, string | undefined>,
  installSchedules: OperationsInstall,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
) {
  if (!livePayments(env, approval, payments)) throw Error("LIVE_PAYMENTS_APPROVAL_REQUIRED");
  const config = rehearsalConfiguration(env, approval, payments);
  if (env.VALO_PAYMENT_JOBS_SCHEDULE !== PAYMENT_JOBS_WORD)
    throw Error("EXPLICIT_PAYMENT_JOBS_SCHEDULE_REQUIRED");
  await holdLaunchedDatabase(query, config);
  return { scheduled: await installSchedules(query) };
}
const PAYMENT_JOBS_REMOVAL_WORD = "approved-payment-jobs-removal";
/**
 * Takes the payment jobs' schedules off a launched production's database again (docs/valo/live-payments-runbook.md):
 * `production-bootstrap --unschedule-live-payments`, with `VALO_PAYMENT_JOBS_SCHEDULE=approved-payment-jobs-removal`
 * and the migration's own login, run by the operator with the worker stopped, before production goes back to a
 * build that does not hold the owner's approval of live payments, whose worker refuses a schedule it does not expect.
 * A build that holds the approval refuses to work without them, until `--schedule-live-payments` adds them again.
 * Only this configuration's launched database. Switching live payments off needs none of this: the jobs then take
 * no payment.
 */
export async function unscheduleLivePayments(
  query: Query,
  env: Record<string, string | undefined>,
  removeSchedules: OperationsInstall,
) {
  const config = rehearsalConfiguration(env);
  if (env.VALO_PAYMENT_JOBS_SCHEDULE !== PAYMENT_JOBS_REMOVAL_WORD)
    throw Error("EXPLICIT_PAYMENT_JOBS_REMOVAL_REQUIRED");
  await holdLaunchedDatabase(query, config);
  return { removed: await removeSchedules(query) };
}
const OPERATIONS_SYNC_WORD = "approved-schedule-sync";
/**
 * Idempotently reconciles the operational jobs' queue and schedules on a launched production's database
 * to match the domains the current build's profile expects (`production-bootstrap --sync-operational-schedules`
 * with `VALO_OPERATIONS_SYNC=approved-schedule-sync`), run with the worker stopped whenever a release adds or
 * removes scheduled domains.
 */
export async function syncOperationalSchedules(
  query: Query,
  env: Record<string, string | undefined>,
  syncQueue: OperationsInstall,
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
) {
  if (!launchedProduction(env, approval)) throw Error("LAUNCH_APPROVAL_REQUIRED");
  const config = rehearsalConfiguration(env, approval, payments);
  if (env.VALO_OPERATIONS_SYNC !== OPERATIONS_SYNC_WORD) throw Error("EXPLICIT_OPERATIONS_SYNC_REQUIRED");
  await holdLaunchedDatabase(query, config);
  return { synced: await syncQueue(query) };
}
/**
 * Idempotently reconciles the operational jobs' queue and schedules on staging's database (for example
 * when moving staging from web-only Autoscale to Reserved VM with an active worker).
 */
export async function syncStagingOperationalSchedules(
  query: Query,
  env: Record<string, string | undefined>,
  syncQueue: OperationsInstall,
) {
  const config = stagingConfiguration(env);
  if (env.VALO_OPERATIONS_SYNC !== OPERATIONS_SYNC_WORD) throw Error("EXPLICIT_OPERATIONS_SYNC_REQUIRED");
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "staging" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    throw Error("STAGING_DATABASE_REQUIRED");
  return { synced: await syncQueue(query) };
}
/**
 * Holds the identity row of this configuration's launched production database until the transaction ends, and
 * refuses any other: the rehearsal's, staging's, development's, another database or one with other private files.
 */
async function holdLaunchedDatabase(
  query: Query,
  config: Pick<ReturnType<typeof rehearsalConfiguration>, "databaseId" | "storageFingerprint">,
) {
  const marker = await query(
    "SELECT instance_id,environment,storage_fingerprint FROM valo_runtime_identity WHERE singleton=true FOR UPDATE",
  );
  if (
    marker.rows.length !== 1 ||
    marker.rows[0]?.instance_id !== config.databaseId ||
    marker.rows[0]?.environment !== "production" ||
    marker.rows[0]?.storage_fingerprint !== config.storageFingerprint
  )
    throw Error("LAUNCHED_DATABASE_REQUIRED");
}
