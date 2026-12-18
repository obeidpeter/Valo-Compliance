import { pool } from "@workspace/db";
import { initializeApplicationRuntime } from "./platform/valo-runtime-activation";
import { allows } from "./platform/profile-capabilities";
import app from "./app";
import { logger } from "./platform/logger";
import { setting } from "./platform/settings";
import { pageTimingsOn, startPageTimingWriter, startRequestCountWriter } from "./modules/operations";
import { closePrivacyErasureLocks } from "./modules/privacy";
import { developmentRuleChecks } from "./modules/sources";
import { logConnectionFailures } from "./platform/database-failures";
import { requestLimits } from "./lib/valo-quota-policy";

const rawPort = setting("PORT");

if (!rawPort) {
  throw new Error("PORT environment variable is required but was not provided.");
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Each request limit is a setting: a value outside its bounds stops the API here, before it serves (SEC-005).
requestLimits();
// A database connection that fails while idle is logged, and the API carries on.
logConnectionFailures(logger);
await initializeApplicationRuntime();
let stopping = false;
const ruleChecks = developmentRuleChecks();
const revalidate = () => {
  if (stopping) return;
  void ruleChecks.tick();
};

const listener = { port, host: process.argv.includes("--loopback") ? "127.0.0.1" : undefined };
const server = app.listen(listener, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  revalidate();
});
// Keep idle sockets open past reverse-proxy defaults (60s) while bounding slowloris headers/requests.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;
server.requestTimeout = 30_000;

// The request counts reach the database once a minute (docs/architecture/alerts.md, part 3), wherever
// customers' requests are served. Production, which serves only the health check until the launch, has
// nothing to count until then.
const stopCounting = allows("request-counts")
  ? startRequestCountWriter(logger, undefined, undefined, revalidate)
  : async () => {};
// The page timings the public pages report reach the database once a minute too, where they are counted
// at all (docs/architecture/page-timing.md).
const stopTimings = pageTimingsOn() ? startPageTimingWriter(logger) : async () => {};

for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    // Prevent new background rule checks immediately while awaiting any in-flight check.
    const stopRuleChecks = ruleChecks.stop();
    // The last minute's counts are written once no request is left, then DB pools close cleanly.
    server.close(
      () =>
        void Promise.allSettled([stopCounting(), stopTimings(), stopRuleChecks])
          .then(() => Promise.allSettled([closePrivacyErasureLocks(), pool.end()]))
          .finally(() => process.exit(0)),
    );
    setTimeout(() => process.exit(1), 75000).unref();
  });
