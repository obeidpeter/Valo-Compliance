import { Client } from "pg";
import {
  assignEmptyDatabase,
  launchProductionDatabase,
  prepareEmptyQueue,
  recordIdentityKeys,
  scheduleLivePayments,
  syncOperationalSchedules,
  syncStagingOperationalSchedules,
  unscheduleLivePayments,
  type OperationsInstall,
} from "../lib/valo-production-bootstrap";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { releaseMigrationsFolder } from "../platform/database-migrations";
import { runtimeProfile } from "../platform/valo-development-runtime";
import {
  rehearsalConfiguration,
  stagingConfiguration,
  verifyRehearsalDatabase,
  verifyRuntimeDatabase,
} from "../platform/valo-runtime-activation";
import { environment, setting } from "../platform/settings";
import {
  addOperationsSchedules,
  PAYMENT_DOMAINS,
  removeOperationsSchedules,
  scheduledDomains,
  syncOperationsQueue,
  writeOperationsQueue,
} from "../modules/operations";
// The rehearsal's database, or staging's: each named by its own option, and only by a process of that profile.
// An empty one is marked once; one already marked records the sign-in instance and payment mode its
// configuration names, after a key is added or changed (launch-profiles.md, slice 5). A rehearsal's becomes
// production's once, on a build with the owner's approval of the launch (launch-change.md, slice 2). A launched
// production's gets the payment jobs' schedules once, on a build with the owner's approval of live payments too
// (live-payments.md), and has them taken off again before it goes back to a build without that approval
// (live-payments-runbook.md).
const OPTIONS = {
  "--assign-empty-rehearsal": ["production", "assign"],
  "--assign-empty-staging": ["staging", "assign"],
  "--record-rehearsal-keys": ["production", "record-keys"],
  "--record-staging-keys": ["staging", "record-keys"],
  "--launch-production": ["production", "launch"],
  "--schedule-live-payments": ["production", "schedule-payments"],
  "--unschedule-live-payments": ["production", "unschedule-payments"],
  "--sync-operational-schedules": ["production", "sync-operations"],
  "--sync-staging-schedules": ["staging", "sync-operations"],
} as const;
const option = process.argv.slice(2).join(" ");
const [profile, operation] = Object.hasOwn(OPTIONS, option) ? OPTIONS[option as keyof typeof OPTIONS] : [];
const FAILED = {
  assign: { production: "EMPTY_REHEARSAL_BOOTSTRAP_FAILED", staging: "EMPTY_STAGING_BOOTSTRAP_FAILED" },
  "record-keys": { production: "REHEARSAL_KEYS_RECORD_FAILED", staging: "STAGING_KEYS_RECORD_FAILED" },
  launch: { production: "PRODUCTION_LAUNCH_FAILED", staging: "PRODUCTION_LAUNCH_FAILED" },
  "schedule-payments": {
    production: "LIVE_PAYMENTS_SCHEDULE_FAILED",
    staging: "LIVE_PAYMENTS_SCHEDULE_FAILED",
  },
  "unschedule-payments": {
    production: "LIVE_PAYMENTS_UNSCHEDULE_FAILED",
    staging: "LIVE_PAYMENTS_UNSCHEDULE_FAILED",
  },
  "sync-operations": {
    production: "OPERATIONS_SCHEDULE_SYNC_FAILED",
    staging: "OPERATIONS_SCHEDULE_SYNC_FAILED",
  },
} as const;
let client: Client | undefined;
try {
  if (!profile || runtimeProfile() !== profile) throw Error("EXPLICIT_EMPTY_DATABASE_BOOTSTRAP_REQUIRED");
  if (profile === "staging") stagingConfiguration(environment());
  else rehearsalConfiguration(environment());
  // The migration's own login, the schema's owner, installs the queue's schema and marks the database; the
  // API's own, which owns nothing outside development, could do neither (launch-profiles.md, slice 4).
  const url = setting("VALO_MIGRATION_DATABASE_URL");
  if (!url) throw Error("VALO_MIGRATION_DATABASE_URL_REQUIRED");
  client = new Client({
    connectionString: url,
    connectionTimeoutMillis: 5000,
    query_timeout: 10000,
  });
  await client.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout='5s'");
  const query = (sql: string, values?: unknown[]) => client!.query(sql, values);
  let result: unknown;
  // The operational jobs this profile schedules, with their queue: staging's eight, and a launched
  // production's from the launch; a rehearsal's database schedules none.
  const domains = scheduledDomains();
  const operations: OperationsInstall | undefined = domains.length
    ? (q) => writeOperationsQueue(q, domains)
    : undefined;
  if (operation === "record-keys") result = await recordIdentityKeys(profile, query, environment());
  else if (operation === "launch") result = await launchProductionDatabase(query, environment(), operations);
  else if (operation === "schedule-payments")
    result = await scheduleLivePayments(query, environment(), (q) =>
      addOperationsSchedules(q, PAYMENT_DOMAINS),
    );
  else if (operation === "unschedule-payments")
    result = await unscheduleLivePayments(query, environment(), (q) =>
      removeOperationsSchedules(q, PAYMENT_DOMAINS),
    );
  else if (operation === "sync-operations")
    result =
      profile === "staging"
        ? await syncStagingOperationalSchedules(query, environment(), (q) => syncOperationsQueue(q, domains))
        : await syncOperationalSchedules(query, environment(), (q) => syncOperationsQueue(q, domains));
  else {
    const construction = await readFile(
      join(releaseMigrationsFolder(import.meta.dirname), "pg-boss-development.sql"),
      "utf8",
    );
    await prepareEmptyQueue(
      profile,
      query,
      environment(),
      construction,
      profile === "staging" ? operations : undefined,
    );
    result = await assignEmptyDatabase(profile, query, environment());
  }
  // A process of this configuration now finds the database its own, with its keys: a production database the
  // bootstrap marks is the rehearsal's, whichever build marked it, and waits for the launch on a launched one.
  if (operation === "assign" && profile === "production")
    await verifyRehearsalDatabase((sql) => client!.query(sql), environment());
  else await verifyRuntimeDatabase((sql) => client!.query(sql), environment());
  await client.query("COMMIT");
  console.log(JSON.stringify(result));
} catch (error) {
  // Best-effort rollback; the failure itself is reported below.
  await client?.query("ROLLBACK").catch(() => {});
  // With the command's own reason, and no other message: a driver's may name the database or its host.
  const reason =
    error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? `: ${error.message}` : "";
  console.error(FAILED[operation ?? "assign"][profile ?? "production"] + reason);
  process.exitCode = 1;
} finally {
  await client?.end();
}
