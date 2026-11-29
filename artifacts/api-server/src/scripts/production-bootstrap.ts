import { Client } from "pg";
import { assignEmptyDatabase, prepareEmptyQueue } from "../lib/valo-production-bootstrap";
import { readFile } from "node:fs/promises";
import { runtimeProfile } from "../platform/valo-development-runtime";
import {
  rehearsalConfiguration,
  stagingConfiguration,
  verifyRuntimeDatabase,
} from "../platform/valo-runtime-activation";
import { environment, setting } from "../platform/settings";
import { scheduledDomains, writeOperationsQueue } from "../modules/operations";
// The rehearsal's database, or staging's: each named by its own option, and only by a process of that profile.
const profile = ({ "--assign-empty-rehearsal": "production", "--assign-empty-staging": "staging" } as const)[
  process.argv.slice(2).join(" ") as "--assign-empty-rehearsal" | "--assign-empty-staging"
];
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
  const construction = await readFile(
    new URL("../../../lib/db/drizzle/pg-boss-development.sql", import.meta.url),
    "utf8",
  );
  // The operational jobs this profile schedules, with their queue: staging's eight, production's none.
  const domains = scheduledDomains();
  await prepareEmptyQueue(
    profile,
    (sql, values) => client!.query(sql, values),
    environment(),
    construction,
    domains.length ? (query) => writeOperationsQueue(query, domains) : undefined,
  );
  const result = await assignEmptyDatabase(
    profile,
    (sql, values) => client!.query(sql, values),
    environment(),
  );
  await verifyRuntimeDatabase((sql) => client!.query(sql), environment());
  await client.query("COMMIT");
  console.log(JSON.stringify(result));
} catch {
  // Best-effort rollback; the failure itself is reported below.
  await client?.query("ROLLBACK").catch(() => {});
  console.error(
    profile === "staging" ? "EMPTY_STAGING_BOOTSTRAP_FAILED" : "EMPTY_REHEARSAL_BOOTSTRAP_FAILED",
  );
  process.exitCode = 1;
} finally {
  await client?.end();
}
