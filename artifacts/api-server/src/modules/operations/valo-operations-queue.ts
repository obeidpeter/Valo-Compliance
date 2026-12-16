import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { allows, previewWorker, type Capability } from "../../platform/profile-capabilities";
import { environment } from "../../platform/settings";

/**
 * The background tasks the worker runs once a minute, where its profile has the operational jobs
 * (development and staging; docs/architecture/launch-profiles.md, slice 3). Each runs as its own
 * scheduled queue job, so one failing or slow task never stops another, a failed run stays visible
 * as a failed job, and with several workers each task still runs once a minute in all.
 */
export const OPERATIONS_QUEUE = "valo-operations-v1";
export const OPERATIONAL_DOMAINS = [
  "sources",
  "reminders",
  "paymentEvents",
  "refunds",
  "disputes",
  "disputeActions",
  "paymentReconciliation",
  // A published regulatory guide's daily source check (docs/architecture/guidance-currency.md).
  "guidance",
  // A candidate a Content editor asked for from review work (docs/architecture/source-register.md, slice 4).
  "preparations",
  // The hourly count of every history against its digest (docs/architecture/audit-trail.md, slice 3).
  "historyIntegrity",
  // Each message Valo owes, offered to the configured sender (docs/architecture/messages.md, slice 1a).
  "messages",
] as const;
export type OperationalDomain = (typeof OPERATIONAL_DOMAINS)[number];
/**
 * What each task needs besides the schedule itself: the capability its own code asks for, or none. The
 * sources' captures and checks, the guidance's daily check and the preparations are content tools; the
 * payment tasks run where payments are taken, in test mode or, once the owner approves them, in live mode;
 * reminders hold each one with no mailer, and messages go to the configured sender or wait, so neither needs
 * more than the schedule.
 */
export const OPERATIONAL_DOMAIN_NEEDS = {
  sources: "content-tools",
  reminders: null,
  paymentEvents: "payments",
  refunds: "payments",
  disputes: "payments",
  disputeActions: "payments",
  paymentReconciliation: "payments",
  guidance: "content-tools",
  preparations: "content-tools",
  historyIntegrity: null,
  messages: null,
} as const satisfies Record<OperationalDomain, Capability | null>;
/**
 * The tasks this process's profile schedules: none without the operational jobs, and otherwise each whose
 * own capability the profile has too. Development schedules all eleven, staging the eight that are not
 * content tools, and production none until the launch change gives it the operational jobs. `allowed` is
 * a test's, to ask of a table other than the profiles'.
 */
export function scheduledDomains(
  env: Record<string, string | undefined> = environment(),
  allowed: (capability: Capability, env: Record<string, string | undefined>) => boolean = allows,
): readonly OperationalDomain[] {
  if (!allowed("operational-jobs", env)) return [];
  return OPERATIONAL_DOMAINS.filter((domain) => {
    const needs: Capability | null = OPERATIONAL_DOMAIN_NEEDS[domain];
    // The private release preview has a frozen catalogue and no connected payment providers.
    return needs === null || (!previewWorker(env) && allowed(needs, env));
  });
}
/**
 * `stately` with each domain's name as the singleton key allows at most one queued and one active
 * job per domain: a slow run never piles up behind itself. There are no retries, because the next
 * minute's job runs the task again; a run that hangs expires after five minutes.
 */
export const OPERATIONS_QUEUE_OPTIONS = { policy: "stately", retryLimit: 0, expireInSeconds: 300 } as const;
export const OPERATIONS_CRON = "* * * * *";
const operationalJob = z.object({ domain: z.enum(OPERATIONAL_DOMAINS) }).strict();

/** Each domain's schedule as pg-boss stores it: its data and options. */
const scheduleOf = (domain: OperationalDomain) => ({
  data: { domain },
  options: { key: domain, singletonKey: domain },
});

/** Reviewed development setup only (queue-migration.ts): the queue and one schedule per domain. */
export async function installOperationsQueue(boss: Pick<PgBoss, "createQueue" | "schedule">) {
  await boss.createQueue(OPERATIONS_QUEUE, { ...OPERATIONS_QUEUE_OPTIONS });
  for (const domain of OPERATIONAL_DOMAINS) {
    const { data, options } = scheduleOf(domain);
    await boss.schedule(OPERATIONS_QUEUE, OPERATIONS_CRON, data, options);
  }
}

type Query = (sql: string, values?: unknown[]) => Promise<unknown>;
/** The tasks of payments, which a launched production schedules only once the owner approves live payments. */
export const PAYMENT_DOMAINS = OPERATIONAL_DOMAINS.filter(
  (domain) => OPERATIONAL_DOMAIN_NEEDS[domain] === "payments",
);
const insertSchedule = (query: Query, name: string, domain: OperationalDomain) => {
  const { data, options } = scheduleOf(domain);
  return query(
    "INSERT INTO valo_jobs.schedule (name,key,kind,cron,timezone,data,options) VALUES ($1,$2,'cron',$3,'UTC',$4::jsonb,$5::jsonb)",
    [name, domain, OPERATIONS_CRON, JSON.stringify(data), JSON.stringify(options)],
  );
};
/**
 * The same queue, and the schedules of the domains given, written in a deployed profile's bootstrap
 * transaction before any worker starts (lib/valo-production-bootstrap.ts): the queue through the pinned
 * construction's own function, as the export queues are, and each schedule as the row pg-boss's
 * `schedule` writes for it. `name` is a test's, to write them beside the reviewed setup's own.
 */
export async function writeOperationsQueue(
  query: Query,
  domains: readonly OperationalDomain[],
  name: string = OPERATIONS_QUEUE,
) {
  await query("SELECT valo_jobs.create_queue($1,$2::jsonb)", [
    name,
    JSON.stringify(OPERATIONS_QUEUE_OPTIONS),
  ]);
  for (const domain of domains) await insertSchedule(query, name, domain);
}

/**
 * The schedules of the domains given that the queue does not hold yet, written as the bootstrap writes them: live
 * payments' jobs, added to a launched production's queue once the owner approves them
 * (docs/architecture/live-payments.md). Returns the domains it scheduled.
 */
export async function addOperationsSchedules(
  query: Query,
  domains: readonly OperationalDomain[],
  name: string = OPERATIONS_QUEUE,
): Promise<OperationalDomain[]> {
  const { rows } = (await query("SELECT key FROM valo_jobs.schedule WHERE name=$1", [name])) as {
    rows: { key: string }[];
  };
  const held = new Set(rows.map((row) => row.key));
  const added = domains.filter((domain) => !held.has(domain));
  for (const domain of added) await insertSchedule(query, name, domain);
  return added;
}
/**
 * Takes the schedules of the domains given off the queue: live payments' jobs, before a launched production goes
 * back to a build without the owner's approval of live payments, whose worker refuses a schedule it does not expect
 * (docs/valo/live-payments-runbook.md). Returns the domains whose schedule it removed, in the order given.
 */
export async function removeOperationsSchedules(
  query: Query,
  domains: readonly OperationalDomain[],
  name: string = OPERATIONS_QUEUE,
): Promise<OperationalDomain[]> {
  const { rows } = (await query(
    "DELETE FROM valo_jobs.schedule WHERE name=$1 AND key=ANY($2::text[]) RETURNING key",
    [name, [...domains]],
  )) as { rows: { key: string }[] };
  const removed = new Set(rows.map((row) => row.key));
  return domains.filter((domain) => removed.has(domain));
}

/**
 * Reconciles the operational jobs' queue and its schedules idempotently against the domains the
 * current build's profile schedules: creates the queue when absent, adds missing schedules, and
 * removes unexpected schedules so forward upgrades or rollbacks across schedule changes never
 * strand the worker.
 */
export async function syncOperationsQueue(
  query: Query,
  domains: readonly OperationalDomain[],
  name: string = OPERATIONS_QUEUE,
): Promise<{ createdQueue: boolean; added: OperationalDomain[]; removed: string[] }> {
  const { rows: queues } = (await query("SELECT 1 FROM valo_jobs.queue WHERE name=$1", [name])) as {
    rows: unknown[];
  };
  let createdQueue = false;
  if (queues.length === 0) {
    await query("SELECT valo_jobs.create_queue($1,$2::jsonb)", [
      name,
      JSON.stringify(OPERATIONS_QUEUE_OPTIONS),
    ]);
    createdQueue = true;
  }
  const { rows } = (await query("SELECT key FROM valo_jobs.schedule WHERE name=$1", [name])) as {
    rows: { key: string }[];
  };
  const held = new Set(rows.map((row) => row.key));
  const expected = new Set<string>(domains);
  const added = domains.filter((domain) => !held.has(domain));
  for (const domain of added) await insertSchedule(query, name, domain);
  const unexpected = [...held].filter((key) => !expected.has(key)).sort((a, b) => a.localeCompare(b));
  let removed: string[] = [];
  if (unexpected.length > 0) {
    const { rows: deleted } = (await query(
      "DELETE FROM valo_jobs.schedule WHERE name=$1 AND key=ANY($2::text[]) RETURNING key",
      [name, unexpected],
    )) as { rows: { key: string }[] };
    const removedSet = new Set(deleted.map((row) => row.key));
    removed = unexpected.filter((key) => removedSet.has(key));
  }
  return { createdQueue, added, removed };
}

/**
 * The worker's check of the schedules it found: one for each task its profile schedules, and none for a
 * task it does not, whose job would ask for a capability the profile lacks and fail each minute.
 */
export function assertOperationsSchedules(keys: Iterable<string>, domains: readonly OperationalDomain[]) {
  const found = new Set(keys);
  if (domains.some((domain) => !found.has(domain))) throw Error("WORKER_SCHEDULES_MISSING");
  const scheduled: ReadonlySet<string> = new Set(domains);
  if ([...found].some((key) => !scheduled.has(key))) throw Error("WORKER_SCHEDULES_UNEXPECTED");
}

/**
 * Runs one scheduled job's task. The outcome is recorded for the worker's health; a failure is
 * then rethrown, so the queue keeps the job as failed. Other domains' jobs are unaffected. A job for
 * a task the profile does not schedule runs nothing and fails as one.
 */
export function operationalJobRunner(
  runners: Record<OperationalDomain, () => Promise<unknown>>,
  record: (domain: OperationalDomain, healthy: boolean) => void,
  scheduled: readonly OperationalDomain[] = OPERATIONAL_DOMAINS,
) {
  return async (data: unknown) => {
    const { domain } = operationalJob.parse(data);
    if (!scheduled.includes(domain)) {
      record(domain, false);
      throw Error("OPERATIONAL_DOMAIN_NOT_SCHEDULED");
    }
    try {
      await runners[domain]();
    } catch (error) {
      record(domain, false);
      throw error;
    }
    record(domain, true);
  };
}

/** The worker is healthy only while every domain's latest run succeeded. */
export function operationsHealthy(latest: ReadonlyMap<OperationalDomain, boolean>) {
  return [...latest.values()].every(Boolean);
}
