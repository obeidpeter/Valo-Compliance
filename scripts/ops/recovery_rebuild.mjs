// Rebuild an unpacked recovery bundle in an isolated environment, and check it whole against what its
// capture recorded. Synthetic bundles only, for the restore drill: a development or production bundle
// holds real records, and restoring one is a reviewed, approved procedure of its own.
//
//   node scripts/ops/recovery_rebuild.mjs <unpacked bundle> <new object directory>
//
// The bundle is one that recovery_restore.py unpacked and verified. Its controls must carry the
// capture's HMAC under SESSION_SECRET, and its dump and object index must be the ones those controls
// name. The database is restored into DATABASE_URL: an empty database on loopback, in a cluster that
// holds none of the source's roles, reached as that cluster's owner. Each of the source's roles is made
// again there first, never a superuser and never able to log in, with the memberships the capture
// recorded; then the dump, in one transaction; then the restored database's schema, grants, row-level
// security, roles, memberships and every table's rows are compared with the capture's, and each
// captured file is written to the new object directory in the portable layout the API's tests read
// (one file per object, named by the SHA-256 of its key) and checked against its hash and the restored
// database's record of it. Nothing starts the API or the worker, and nothing else is written.
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, writeFile, stat, realpath } from "node:fs/promises";
import { join, resolve, dirname } from "node:path";
import assert from "node:assert/strict";
import { rows, snapshot } from "./recovery_inventory.mjs";
const exec = promisify(execFile),
  root = resolve(process.env.VALO_RECOVERY_SOURCE_ROOT || ".");
const require = createRequire(join(root, "artifacts/api-server/package.json")),
  { Client } = require("pg");
const hash = (x) => createHash("sha256").update(x).digest("hex");
const ident = (x) => '"' + x.replaceAll('"', '""') + '"';
const safeEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => /^(PATH|LANG|LC_ALL|TMP|TEMP|LD_LIBRARY_PATH)$/.test(k)),
);
const objectPattern =
  /^valo\/development\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(docx|pdf|json)$/;
// The tables a capture counts and digests; the same query as recovery_capture.mjs.
const TABLES =
  "SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','valo_jobs','drizzle') AND c.relkind IN('r','p') ORDER BY n.nspname,c.relname";
const ROLES =
  "SELECT rolname,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls FROM pg_roles WHERE rolname NOT LIKE 'pg_%' ORDER BY rolname";
const MEMBERSHIPS =
  "SELECT r.rolname AS role,m.rolname AS member,a.admin_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member WHERE r.rolname NOT LIKE 'pg_%' AND m.rolname NOT LIKE 'pg_%' ORDER BY r.rolname,m.rolname";
const since = (start) => Math.round(performance.now() - start);
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The parts of two inventories that differ, by name only: a table's or a part's name is not private. */
function differences(restored, source) {
  const names = new Set([...Object.keys(restored), ...Object.keys(source)]);
  return [...names]
    .filter((name) => JSON.stringify(restored[name]) !== JSON.stringify(source[name]))
    .sort(byText);
}

/** Every file the manifest lists, with its hash and size checked, and nothing it does not list. */
async function readBundle(bundle) {
  assert.equal(await realpath(bundle), bundle, "CANONICAL_BUNDLE_REQUIRED");
  const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8"));
  assert.ok(
    manifest &&
      manifest.version === 1 &&
      /^[a-f0-9]{40}$/.test(manifest.releaseSha) &&
      Array.isArray(manifest.files),
    "MANIFEST_INVALID",
  );
  assert.equal(manifest.scope, "synthetic", "SYNTHETIC_BUNDLE_REQUIRED");
  const files = new Map();
  for (const entry of manifest.files) {
    assert.ok(
      /^(database\.dump|recovery-controls\.json|object-index\.json|objects\/[a-f0-9]{64}\.bin)$/.test(
        entry.path,
      ) && !files.has(entry.path),
      "BUNDLE_PATH_INVALID",
    );
    const bytes = await readFile(join(bundle, entry.path));
    assert.ok(bytes.length === entry.bytes && hash(bytes) === entry.sha256, "BUNDLE_CHECKSUM_MISMATCH");
    files.set(entry.path, { sha256: entry.sha256, bytes });
  }
  const objects = await readdir(join(bundle, "objects")).catch(() => []);
  const present = [
    ...(await readdir(bundle)).filter((name) => name !== "objects" && name !== "manifest.json"),
    ...objects.map((name) => "objects/" + name),
  ];
  assert.deepEqual(present.sort(byText), [...files.keys()].sort(byText), "UNMANIFESTED_BUNDLE_FILE");
  for (const name of ["database.dump", "recovery-controls.json", "object-index.json"])
    assert.ok(files.has(name), "RECOVERY_COMPONENTS_REQUIRED");
  return { manifest, files };
}

/** The capture's controls, authenticated, and bound to this bundle's dump, index and release. */
function authenticatedControls(manifest, files) {
  const key = process.env.SESSION_SECRET;
  assert.ok(key && Buffer.byteLength(key) >= 32, "SIGNING_KEY_REQUIRED");
  const { payload, authentication } = JSON.parse(files.get("recovery-controls.json").bytes.toString("utf8"));
  assert.ok(
    authentication?.algorithm === "HMAC-SHA256" &&
      authentication.keyId === "session-" + hash(key).slice(0, 20),
    "CONTROLS_KEY_MISMATCH",
  );
  const expected = createHmac("sha256", key).update(JSON.stringify(payload)).digest(),
    mac = Buffer.from(String(authentication.mac), "hex");
  assert.ok(
    mac.length === expected.length && timingSafeEqual(mac, expected),
    "CONTROLS_AUTHENTICATION_FAILED",
  );
  assert.ok(
    payload.version === 1 &&
      payload.kind === "native-synthetic-snapshot-controls" &&
      payload.releaseSha === manifest.releaseSha &&
      payload.databaseSha256 === files.get("database.dump").sha256 &&
      payload.objectIndexSha256 === files.get("object-index.json").sha256 &&
      Array.isArray(payload.sourceRoles) &&
      Array.isArray(payload.sourceRoleMemberships),
    "CONTROLS_DO_NOT_NAME_THIS_BUNDLE",
  );
  return payload;
}

function targetEnvironment() {
  const u = new URL(process.env.DATABASE_URL);
  assert.ok(["postgres:", "postgresql:"].includes(u.protocol));
  return {
    ...safeEnv,
    PGHOST: u.hostname,
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: u.searchParams.get("sslmode") || "prefer",
  };
}

let client;
try {
  process.umask(0o077);
  const started = performance.now();
  const [bundleArgument, objectArgument] = process.argv.slice(2);
  assert.ok(process.argv.length === 4, "REBUILD_ARGUMENTS_INVALID");
  assert.ok(
    process.env.NODE_ENV === "development" &&
      process.env.VALO_ISOLATED_RECOVERY === "synthetic-local-only" &&
      !Object.keys(process.env).some((k) => k.startsWith("REPLIT_DEPLOYMENT") && process.env[k]),
    "SYNTHETIC_ISOLATED_REBUILD_ONLY",
  );
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(process.env.DATABASE_URL).hostname),
    "LOOPBACK_ISOLATED_TARGET_REQUIRED",
  );
  const bundle = resolve(bundleArgument),
    objects = resolve(objectArgument);
  assert.equal(await realpath(dirname(objects)), dirname(objects), "CANONICAL_OBJECT_PARENT_REQUIRED");
  assert.ok(!(await stat(objects).catch(() => null)), "NEW_OBJECT_DIRECTORY_REQUIRED");
  const parent = await stat(dirname(objects));
  assert.ok(parent.uid === process.getuid() && !(parent.mode & 0o077), "PRIVATE_OBJECT_PARENT_REQUIRED");
  const { manifest, files } = await readBundle(bundle);
  const payload = authenticatedControls(manifest, files);
  const index = JSON.parse(files.get("object-index.json").bytes.toString("utf8"));
  assert.ok(
    index.version === 1 &&
      index.scope === "synthetic" &&
      index.snapshotCutoff === payload.cutoff &&
      Array.isArray(index.objects),
    "OBJECT_INDEX_INVALID",
  );

  client = new Client({
    connectionString: process.env.DATABASE_URL,
    application_name: "valo-isolated-recovery-rebuild",
    connectionTimeoutMillis: 10000,
  });
  client.on("error", () => {}); // A lost connection fails the query that needed it; this only keeps it from crashing the process.
  await client.connect();
  const target = (
    await client.query(
      "SELECT current_database() AS database,current_user AS actor,inet_server_addr()::text AS address,current_setting('server_version_num') AS version,(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS owner",
    )
  ).rows[0];
  assert.ok(target.owner, "ISOLATED_CLUSTER_OWNER_REQUIRED");
  assert.notEqual(
    hash(JSON.stringify([target.database, target.actor, target.address, target.version])),
    payload.sourceIdentitySha256,
    "ISOLATED_TARGET_REQUIRED",
  );
  const occupied = (
    await client.query(
      `SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema','pg_toast') AND n.nspname NOT LIKE 'pg_temp_%' AND n.nspname NOT LIKE 'pg_toast_temp_%')
        + (SELECT count(*) FROM pg_namespace WHERE nspname NOT IN ('public','pg_catalog','information_schema','pg_toast') AND nspname NOT LIKE 'pg_temp_%' AND nspname NOT LIKE 'pg_toast_temp_%')
        + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public')
        + (SELECT count(*) FROM pg_extension WHERE extname<>'plpgsql') AS n`,
    )
  ).rows[0].n;
  assert.equal(Number(occupied), 0, "EMPTY_ISOLATED_DATABASE_REQUIRED");

  // The source's owner and other superusers are not made again: the restored objects belong to this
  // cluster's owner, and no superuser or login comes back from a bundle.
  const superusers = new Set(payload.sourceRoles.filter((r) => r.rolsuper).map((r) => r.rolname));
  const restoredRoles = payload.sourceRoles.filter((r) => !r.rolsuper);
  const existing = new Set((await client.query("SELECT rolname FROM pg_roles")).rows.map((r) => r.rolname));
  assert.ok(
    restoredRoles.every((r) => /^[a-z_][a-z0-9_]{0,62}$/.test(r.rolname) && !existing.has(r.rolname)),
    "ISOLATED_CLUSTER_REQUIRED",
  );
  const memberships = payload.sourceRoleMemberships.filter(
    (m) => !superusers.has(m.role) && !superusers.has(m.member),
  );
  const restoreStarted = performance.now();
  await client.query("BEGIN");
  for (const r of restoredRoles)
    await client.query(
      `CREATE ROLE ${ident(r.rolname)} NOLOGIN NOSUPERUSER NOREPLICATION ${r.rolinherit ? "INHERIT" : "NOINHERIT"} ${r.rolcreaterole ? "CREATEROLE" : "NOCREATEROLE"} ${r.rolcreatedb ? "CREATEDB" : "NOCREATEDB"} ${r.rolbypassrls ? "BYPASSRLS" : "NOBYPASSRLS"}`,
    );
  for (const m of memberships)
    await client.query(
      `GRANT ${ident(m.role)} TO ${ident(m.member)}${m.admin_option ? " WITH ADMIN OPTION" : ""}`,
    );
  await client.query("COMMIT");
  try {
    await exec(
      "pg_restore",
      [
        "--no-owner",
        "--exit-on-error",
        "--single-transaction",
        "-d",
        target.database,
        join(bundle, "database.dump"),
      ],
      { cwd: root, env: targetEnvironment(), timeout: 3600000, maxBuffer: 8_000_000 },
    );
  } catch {
    throw Error("DATABASE_RESTORE_FAILED");
  }
  const restoreMs = since(restoreStarted);

  const verifyStarted = performance.now();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  const tables = (await client.query(TABLES)).rows;
  const schemaDifferences = differences(await snapshot(client, [target.actor]), payload.sourceSchema);
  assert.deepEqual(schemaDifferences, [], "SCHEMA_MISMATCH:" + schemaDifferences.join(","));
  const rowDifferences = differences(await rows(client, tables), payload.sourceRows);
  assert.deepEqual(rowDifferences, [], "ROWS_MISMATCH:" + rowDifferences.join(","));
  const roles = (await client.query(ROLES)).rows.filter((r) =>
    restoredRoles.some((s) => s.rolname === r.rolname),
  );
  assert.deepEqual(
    roles,
    restoredRoles.map((r) => ({ ...r, rolcanlogin: false })),
    "ROLES_MISMATCH",
  );
  const restoredMemberships = (await client.query(MEMBERSHIPS)).rows.filter(
    (m) =>
      !superusers.has(m.role) &&
      !superusers.has(m.member) &&
      m.member !== target.actor &&
      m.role !== target.actor,
  );
  assert.deepEqual(restoredMemberships, memberships, "ROLE_MEMBERSHIPS_MISMATCH");
  const assets = (
    await client.query("SELECT object_key,checksum,size FROM valo_file_assets ORDER BY object_key")
  ).rows;
  await client.query("COMMIT");

  // Each captured file, written once into the new directory and read back against its hashes.
  await mkdir(objects, { mode: 0o700 });
  let written = 0,
    bytesWritten = 0,
    absent = 0;
  const restored = new Map();
  for (const item of index.objects) {
    assert.match(item.key, objectPattern, "OBJECT_KEY_INVALID");
    if (item.physicalState !== "captured") {
      assert.ok(
        item.physicalState === "absent_nonreadable_reservation" && !item.required,
        "OBJECT_STATE_INVALID",
      );
      absent++;
      continue;
    }
    const captured = files.get(item.payload);
    assert.ok(
      captured &&
        item.payload === "objects/" + item.capturedSha256 + ".bin" &&
        hash(captured.bytes) === item.capturedSha256 &&
        captured.bytes.length === item.capturedBytes &&
        (!item.checksum || item.checksum === item.capturedSha256),
      "OBJECT_PAYLOAD_MISMATCH",
    );
    await writeFile(join(objects, hash(item.key)), captured.bytes, { mode: 0o600, flag: "wx" });
    restored.set(item.key, item.capturedSha256);
    written++;
    bytesWritten += captured.bytes.length;
  }
  const names = await readdir(objects);
  assert.equal(names.length, written, "OBJECT_DIRECTORY_MISMATCH");
  for (const [key, sha256] of restored)
    assert.equal(hash(await readFile(join(objects, hash(key)))), sha256, "OBJECT_READ_BACK_MISMATCH");
  // Every file the restored database records is there, with the bytes it records.
  for (const asset of assets)
    assert.ok(
      restored.get(asset.object_key) === asset.checksum && Number(asset.size) >= 0,
      "RESTORED_FILE_MISSING",
    );
  console.log(
    JSON.stringify({
      version: 1,
      kind: "isolated-rebuild",
      scope: manifest.scope,
      releaseSha: manifest.releaseSha,
      cutoff: payload.cutoff,
      walCutoff: payload.walCutoff,
      tables: tables.length,
      schemaParts: Object.keys(payload.sourceSchema).sort(byText),
      policiesCompared: payload.sourceSchema.policies?.length ?? 0,
      rolesMade: restoredRoles.length,
      membershipsMade: memberships.length,
      objectsWritten: written,
      objectBytes: bytesWritten,
      absentReservations: absent,
      fileAssetsMatched: assets.length,
      restoreMs,
      verifyMs: since(verifyStarted),
      elapsedMs: since(started),
      loginsEnabled: 0,
      applicationAccessEnabled: false,
    }),
  );
} catch (error) {
  // Only this script's own codes are printed, from the first line of its own assertions (the lines
  // after it hold the values compared): never a path, a row or a connection string.
  const first = String(error?.message ?? "").split("\n")[0];
  const code = /^[A-Z_]+(:[a-z0-9_.,]*)?$/.test(first) ? first : "REBUILD_STEP_FAILED";
  console.error("RECOVERY_REBUILD_FAILED " + code);
  process.exitCode = 1;
} finally {
  if (client) {
    await client.query("ROLLBACK").catch(() => {}); // Nothing open after a completed rebuild; after a failure, ends what is.
    await client.end().catch(() => {}); // A connection that is already gone has nothing to close.
  }
}
