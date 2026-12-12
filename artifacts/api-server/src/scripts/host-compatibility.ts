/**
 * OPS-007's checks of the host it runs on (docs/architecture/host-compatibility.md): run by the operator
 * in a deployed profile's own configuration, with the API's own login as DATABASE_URL. It changes
 * nothing. One JSON line per check, then the count; it exits with 1 when any check failed. `--only`
 * takes a comma-separated list of checks. The network checks ask each host one question without a
 * credential.
 */
import { Client } from "pg";
import {
  checkBrowser,
  checkDatabase,
  checkDomain,
  checkProviders,
  checkSignin,
  COMPATIBILITY_CHECKS,
  type CheckResult,
} from "../modules/compatibility";
import { runtimeProfile } from "../platform/valo-development-runtime";
import { rehearsalConfiguration, stagingConfiguration } from "../platform/valo-runtime-activation";
import { environment, setting } from "../platform/settings";
import { workerPaused } from "../platform/worker-topology";

const args = process.argv.slice(2);
const chosen =
  args.length === 0
    ? COMPATIBILITY_CHECKS.filter((name) => name !== "browser" || !workerPaused())
    : args.length === 2 && args[0] === "--only"
      ? args[1]!.split(",")
      : undefined;
let client: Client | undefined;
let connected = false;
try {
  if (!chosen || chosen.some((name) => !(COMPATIBILITY_CHECKS as readonly string[]).includes(name)))
    throw Error("HOST_COMPATIBILITY_USAGE");
  // Only a deployed profile has a host to check, and its own configuration says what its processes use.
  const profile = runtimeProfile();
  if (profile === "staging") stagingConfiguration(environment());
  else if (profile === "production") rehearsalConfiguration(environment());
  else throw Error("HOST_COMPATIBILITY_DEPLOYED_ONLY");
  const results: CheckResult[] = [];
  if (chosen.includes("browser")) results.push(await checkBrowser());
  if (chosen.includes("database")) {
    client = new Client({
      connectionString: setting("DATABASE_URL"),
      connectionTimeoutMillis: 5000,
      query_timeout: 10000,
    });
    results.push(
      await checkDatabase(async (sql) => {
        await client!.connect();
        connected = true;
        return client!.query(sql);
      }, environment()),
    );
  }
  if (chosen.includes("domain")) results.push(await checkDomain(environment(), profile, fetch));
  if (chosen.includes("sign-in")) results.push(await checkSignin(environment(), fetch));
  if (chosen.includes("providers")) results.push(await checkProviders(environment(), fetch));
  for (const result of results) console.log(JSON.stringify(result));
  const passed = results.filter((result) => result.passed).length;
  console.log(JSON.stringify({ checks: results.length, passed }));
  process.exitCode = passed === results.length ? 0 : 1;
} catch (error) {
  // Only the command's own reason: a driver's message may name the database or its host.
  console.error(
    error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message)
      ? error.message
      : "HOST_COMPATIBILITY_FAILED",
  );
  process.exitCode = 1;
} finally {
  if (connected) await client?.end();
}
