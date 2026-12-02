/**
 * Applies the release's own migrations to the database an operator names, or checks them
 * (docs/architecture/packaging.md, slice 3):
 *
 *   VALO_MIGRATION_DATABASE_URL=<connection> node dist/database-migrate.mjs [--check | --preflight-empty]
 *
 * The migrations are the ones this release carries, `lib/db/drizzle` beside it, each applied in a
 * transaction of its own with its ledger row, under lock and statement timeouts. It refuses a database
 * with tables but no migration ledger (never migrate the Replit development database this way), a ledger
 * holding a migration the release does not have or has changed, a journal out of time order, and a second
 * migration while one runs. With --check it changes nothing and says what is pending.
 *
 * Exit status: 0 when the database holds every migration of the release, 3 when --check finds some
 * pending, 1 when it refuses or fails. When a migration fails it is undone, those before it stay applied,
 * and the command says which failed, how many the ledger holds and the database's own error. The
 * connection is never printed.
 */
import {
  MigrationFailed,
  preflightEmptyDatabase,
  releaseMigrationsFolder,
  runMigrations,
} from "../platform/database-migrations";
import { setting } from "../platform/settings";

const args = process.argv.slice(2);
const url = setting("VALO_MIGRATION_DATABASE_URL");
try {
  if (args.length > 1 || args.some((arg) => arg !== "--check" && arg !== "--preflight-empty"))
    throw new Error("Usage: database-migrate [--check | --preflight-empty]");
  if (!url)
    throw new Error(
      "VALO_MIGRATION_DATABASE_URL must be set to the database to migrate; the API's own connection is never used.",
    );
  if (args.includes("--preflight-empty")) {
    const result = await preflightEmptyDatabase(url);
    process.stdout.write(`${JSON.stringify({ preflight: "empty database", ...result })}\n`);
    process.exitCode = result.ok ? 0 : 1;
  } else {
    const check = args.includes("--check");
    const outcome = await runMigrations({ url, folder: releaseMigrationsFolder(import.meta.dirname), check });
    const migrations = !outcome.ok
      ? "refused"
      : outcome.pending.length > 0
        ? "pending"
        : outcome.migrated.length > 0
          ? "migrated"
          : "up to date";
    process.stdout.write(`${JSON.stringify({ migrations, ...outcome })}\n`);
    process.exitCode = !outcome.ok ? 1 : outcome.pending.length > 0 ? 3 : 0;
  }
} catch (error) {
  // The database's own error, which Drizzle wraps, says which statement of a migration failed. Any other
  // database error is named by its code alone, since a connection's errors name parts of it.
  let cause: unknown = error;
  for (let depth = 0; depth < 8 && cause instanceof Error && !sqlState(cause); depth++) cause = cause.cause;
  const code = cause instanceof Error ? sqlState(cause) : undefined;
  if (error instanceof MigrationFailed)
    process.stdout.write(
      `${JSON.stringify({ migrations: "failed", at: error.at, recorded: error.recorded, shipped: error.shipped })}\n`,
    );
  process.stderr.write(
    `${
      error instanceof MigrationFailed
        ? `DATABASE_MIGRATION_FAILED${code ? ` ${code}: ${(cause as Error).message}` : ""}`
        : code
          ? `DATABASE_MIGRATION_FAILED ${code}`
          : error instanceof Error &&
              /^(Usage|VALO_MIGRATION_DATABASE_URL|RELEASE_MIGRATIONS|MIGRATION_)/.test(error.message)
            ? error.message
            : "DATABASE_MIGRATION_FAILED"
    }\n`,
  );
  process.exitCode = 1;
}

function sqlState(error: Error) {
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
}
