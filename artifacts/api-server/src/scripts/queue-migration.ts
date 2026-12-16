import { getConstructionPlans } from "pg-boss";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { pool } from "@workspace/db";
import { exportQueue, EXPORT_QUEUE } from "../modules/exports";
import { WORKSPACE_EXPORT_QUEUE } from "../modules/privacy";
import { installOperationsQueue } from "../modules/operations";
import { assertDevelopmentRuntime } from "../platform/valo-development-runtime";
import { previewWorker } from "../platform/profile-capabilities";
import { installRuntimeQueues } from "../lib/valo-production-bootstrap";
import { scheduledDomains, writeOperationsQueue } from "../modules/operations";
import { homedir } from "node:os";
import { join } from "node:path";
const sqlPath = new URL("../../../../lib/db/drizzle/pg-boss-development.sql", import.meta.url);
try {
  if (process.argv[2] === "generate") {
    await writeFile(sqlPath, getConstructionPlans("valo_jobs"));
    console.log("Generated pinned pg-boss development construction SQL; review before applying.");
  } else if (process.argv[2] === "apply-workspace-preview") {
    assertDevelopmentRuntime();
    if (!previewWorker()) throw Error("PRIVATE_PREVIEW_REQUIRED");
    const state = join(homedir(), ".local/state/valo-customer-preview");
    const dsn = new URL(process.env.DATABASE_URL || "");
    if (
      dsn.hostname !== "localhost" ||
      dsn.pathname !== "/valo_preview" ||
      dsn.searchParams.get("host") !== join(state, "socket") ||
      dsn.searchParams.get("port") !== "5432" ||
      dsn.password ||
      dsn.port ||
      [...dsn.searchParams.keys()].sort().join(",") !== "host,port"
    )
      throw Error("PRIVATE_PREVIEW_SOCKET_REQUIRED");
    const persistent = new URL(
      "../../../../.local/valo-private-preview/runtime/release.json",
      import.meta.url,
    );
    const pins = JSON.parse(
      await readFile(existsSync(persistent) ? persistent : join(state, "release.json"), "utf8"),
    ) as { databaseId?: string };
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        "SELECT instance_id, environment, current_database() AS name, current_setting('listen_addresses') AS listener FROM valo_runtime_identity WHERE singleton FOR UPDATE",
      );
      if (
        !pins.databaseId ||
        rows.length !== 1 ||
        rows[0].instance_id !== pins.databaseId ||
        rows[0].environment !== "development" ||
        rows[0].name !== "valo_preview" ||
        rows[0].listener !== ""
      )
        throw Error("PRIVATE_PREVIEW_DATABASE_REQUIRED");
      const existing = await client.query("SELECT to_regnamespace('valo_jobs') AS installed");
      if (!existing.rows[0].installed) {
        await installRuntimeQueues(
          (sql, values) => client.query(sql, values),
          await readFile(sqlPath, "utf8"),
          (query) => writeOperationsQueue(query, scheduledDomains()),
        );
      }
      await client.query("COMMIT");
      console.log("Private preview queues prepared.");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } else {
    assertDevelopmentRuntime();
    if (
      process.argv[2] !== "apply-development" ||
      process.env.NODE_ENV === "production" ||
      process.env.VALO_DEV_QUEUE_MIGRATION !== "reviewed-synthetic-development"
    )
      throw new Error("DEVELOPMENT_MIGRATION_GUARD");
    const result = await pool.query("select to_regclass('valo_jobs.version') as installed");
    if (!result.rows[0].installed) await pool.query(await readFile(sqlPath, "utf8"));
    const boss = exportQueue();
    boss.on("error", () => console.error("QUEUE_DATABASE_ERROR"));
    await boss.start();
    await boss.createQueue(EXPORT_QUEUE, { retryLimit: 2, retryDelay: 5, expireInSeconds: 120 });
    await boss.createQueue(WORKSPACE_EXPORT_QUEUE, { retryLimit: 0, expireInSeconds: 360 });
    await installOperationsQueue(boss);
    await boss.stop();
    console.log(
      "Development queue schema, bounded export queues and the scheduled operations queue installed; no production migration performed.",
    );
  }
} catch (error) {
  console.error("Queue setup failed:", (error as { code?: string }).code || (error as Error).name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
