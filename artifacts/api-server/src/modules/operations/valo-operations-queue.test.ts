import test from "node:test";
import assert from "node:assert/strict";
import {
  OPERATIONAL_DOMAINS,
  OPERATIONAL_DOMAIN_NEEDS,
  OPERATIONS_CRON,
  OPERATIONS_QUEUE,
  assertOperationsSchedules,
  installOperationsQueue,
  operationalJobRunner,
  operationsHealthy,
  scheduledDomains,
  writeOperationsQueue,
  type OperationalDomain,
} from "./valo-operations-queue";
import { PROFILE_CAPABILITIES, type Capability } from "../../platform/profile-capabilities";

const staging = { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" };

const runners = (overrides: Partial<Record<OperationalDomain, () => Promise<unknown>>> = {}) => {
  const called: OperationalDomain[] = [];
  const all = Object.fromEntries(
    OPERATIONAL_DOMAINS.map((domain) => [
      domain,
      overrides[domain] ??
        (async () => {
          called.push(domain);
        }),
    ]),
  ) as Record<OperationalDomain, () => Promise<unknown>>;
  return { all, called };
};

test("failed or waiting reminders cannot stop payment events, refunds or reconciliation", async () => {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { all, called } = runners({
    reminders: async () => {
      await waiting;
      throw Error("CONTROLLED_REMINDER_FAILURE");
    },
  });
  const health = new Map<OperationalDomain, boolean>();
  const run = operationalJobRunner(all, (domain, healthy) => health.set(domain, healthy));
  // Each domain is its own job: the waiting reminder holds back no other domain's job.
  const reminder = run({ domain: "reminders" });
  for (const domain of OPERATIONAL_DOMAINS.filter((d) => d !== "reminders")) await run({ domain });
  assert.deepEqual(
    called,
    OPERATIONAL_DOMAINS.filter((d) => d !== "reminders"),
  );
  assert.equal(operationsHealthy(health), true);
  release();
  // The failure reaches the queue, which keeps the job as failed, and marks the worker unhealthy.
  await assert.rejects(reminder, /CONTROLLED_REMINDER_FAILURE/);
  assert.equal(health.get("reminders"), false);
  assert.equal(operationsHealthy(health), false);
  // The next successful run of the domain restores health.
  const recovered = operationalJobRunner(runners().all, (domain, healthy) => health.set(domain, healthy));
  await recovered({ domain: "reminders" });
  assert.equal(operationsHealthy(health), true);
});

test("a job naming no known task runs nothing", async () => {
  const { all, called } = runners();
  const recorded: string[] = [];
  const run = operationalJobRunner(all, (domain) => recorded.push(domain));
  for (const data of [{ domain: "everything" }, {}, { domain: "refunds", extra: true }, null])
    await assert.rejects(run(data), { name: "ZodError" }, JSON.stringify(data));
  assert.deepEqual([called, recorded], [[], []]);
});

test("the reviewed setup installs one stately queue and an every-minute schedule per task", async () => {
  const calls: unknown[][] = [];
  await installOperationsQueue({
    createQueue: async (...args: unknown[]) => {
      calls.push(["createQueue", ...args]);
    },
    schedule: async (...args: unknown[]) => {
      calls.push(["schedule", ...args]);
    },
  } as unknown as Parameters<typeof installOperationsQueue>[0]);
  assert.deepEqual(calls, [
    ["createQueue", OPERATIONS_QUEUE, { policy: "stately", retryLimit: 0, expireInSeconds: 300 }],
    ...OPERATIONAL_DOMAINS.map((domain) => [
      "schedule",
      OPERATIONS_QUEUE,
      OPERATIONS_CRON,
      { domain },
      { key: domain, singletonKey: domain },
    ]),
  ]);
  assert.equal(OPERATIONS_CRON, "* * * * *");
});

test("each profile schedules the tasks it has the capabilities for: development all eleven, staging the eight that are not content tools, production none", () => {
  assert.deepEqual(scheduledDomains({ NODE_ENV: "development" }), OPERATIONAL_DOMAINS);
  assert.deepEqual(scheduledDomains(staging), [
    "reminders",
    "paymentEvents",
    "refunds",
    "disputes",
    "disputeActions",
    "paymentReconciliation",
    "historyIntegrity",
    "messages",
  ]);
  // The three it does not schedule are the content tools, which staging does not have.
  assert.deepEqual(
    OPERATIONAL_DOMAINS.filter((domain) => !scheduledDomains(staging).includes(domain)),
    ["sources", "guidance", "preparations"],
  );
  for (const domain of ["sources", "guidance", "preparations"] as const)
    assert.equal(OPERATIONAL_DOMAIN_NEEDS[domain], "content-tools");
  assert.deepEqual(PROFILE_CAPABILITIES["content-tools"], ["development"]);
  // Production, and settings that name no profile, schedule nothing.
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "preview" },
    { NODE_ENV: "development", VALO_ENVIRONMENT: "staging" },
    { NODE_ENV: "test" },
    {},
  ])
    assert.deepEqual(scheduledDomains(env), [], JSON.stringify(env));
});

test("a task is scheduled only where the profile has the operational jobs' capability and the task's own", () => {
  const denying = (denied: Capability) => (capability: Capability) => capability !== denied;
  assert.deepEqual(
    scheduledDomains({}, () => true),
    OPERATIONAL_DOMAINS,
  );
  // Without the schedule's own capability nothing is scheduled, whatever else the profile has.
  assert.deepEqual(scheduledDomains({}, denying("operational-jobs")), []);
  // Without a task's own capability that task is not scheduled, and the others are.
  assert.deepEqual(scheduledDomains({}, denying("test-payments")), [
    "sources",
    "reminders",
    "guidance",
    "preparations",
    "historyIntegrity",
    "messages",
  ]);
  assert.deepEqual(scheduledDomains({}, denying("content-tools")), scheduledDomains(staging));
});

test("a job for a task the profile does not schedule runs nothing and fails as one", async () => {
  const { all, called } = runners();
  const health = new Map<OperationalDomain, boolean>();
  const run = operationalJobRunner(
    all,
    (domain, healthy) => health.set(domain, healthy),
    scheduledDomains(staging),
  );
  await run({ domain: "messages" });
  assert.equal(operationsHealthy(health), true);
  for (const domain of ["sources", "guidance", "preparations"] as const)
    await assert.rejects(run({ domain }), /OPERATIONAL_DOMAIN_NOT_SCHEDULED/, domain);
  assert.deepEqual(called, ["messages"]);
  assert.equal(health.get("sources"), false);
  assert.equal(operationsHealthy(health), false);
});

test("the worker refuses a task's missing schedule, and a schedule for a task its profile does not schedule", () => {
  const tasks = scheduledDomains(staging);
  assert.doesNotThrow(() => assertOperationsSchedules(tasks, tasks));
  assert.doesNotThrow(() => assertOperationsSchedules(OPERATIONAL_DOMAINS, OPERATIONAL_DOMAINS));
  for (const domain of tasks)
    assert.throws(
      () =>
        assertOperationsSchedules(
          tasks.filter((d) => d !== domain),
          tasks,
        ),
      /WORKER_SCHEDULES_MISSING/,
      domain,
    );
  for (const extra of ["sources", "guidance", "preparations", "unknown"])
    assert.throws(
      () => assertOperationsSchedules([...tasks, extra], tasks),
      /WORKER_SCHEDULES_UNEXPECTED/,
      extra,
    );
});

test("a deployed profile's bootstrap writes the queue through the schema's function and a schedule row for each task it is given", async () => {
  const calls: [string, unknown[] | undefined][] = [];
  await writeOperationsQueue(
    async (sql, values) => {
      calls.push([sql, values]);
    },
    ["reminders", "messages"],
  );
  const insert =
    "INSERT INTO valo_jobs.schedule (name,key,kind,cron,timezone,data,options) VALUES ($1,$2,'cron',$3,'UTC',$4::jsonb,$5::jsonb)";
  assert.deepEqual(calls, [
    [
      "SELECT valo_jobs.create_queue($1,$2::jsonb)",
      [OPERATIONS_QUEUE, JSON.stringify({ policy: "stately", retryLimit: 0, expireInSeconds: 300 })],
    ],
    ...(["reminders", "messages"] as const).map((domain) => [
      insert,
      [
        OPERATIONS_QUEUE,
        domain,
        OPERATIONS_CRON,
        JSON.stringify({ domain }),
        JSON.stringify({ key: domain, singletonKey: domain }),
      ],
    ]),
  ]);
});
