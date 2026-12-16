// Explicit development or production capture, or a synthetic one for the restore drill
// (VALO_RECOVERY_OBJECT_SOURCE, below). All source transactions are read-only.
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, createHmac } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readFile, writeFile, chmod, stat, realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { signJournal, privacyTable } from "./recovery_contract.mjs";
import { rows, snapshot } from "./recovery_inventory.mjs";
import { captureExportRetention } from "./export_retention_contract.mjs";
const exec = promisify(execFile),
  root = resolve(process.env.VALO_RECOVERY_SOURCE_ROOT || ".");
const require = createRequire(join(root, "artifacts/api-server/package.json")),
  { Client } = require("pg");
const hash = (x) =>
  createHash("sha256")
    .update(Buffer.isBuffer(x) || typeof x === "string" ? x : JSON.stringify(x))
    .digest("hex");
async function hashFileStream(filePath) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) digest.update(chunk);
  return digest.digest("hex");
}
const ident = (x) => '"' + x.replaceAll('"', '""') + '"';
const safeEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => /^(PATH|LANG|LC_ALL|TMP|TEMP|LD_LIBRARY_PATH)$/.test(k)),
);
async function command(file, args, env = safeEnv) {
  try {
    return await exec(file, args, { cwd: root, env, timeout: 180000, maxBuffer: 8_000_000 });
  } catch {
    throw Error("CAPTURE_SUBPROCESS_FAILED");
  }
}
function backupEnvironment() {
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
    PGOPTIONS: "-c default_transaction_read_only=on",
  };
}
/** Replit's private object storage, through its authenticated sidecar, scoped by runtime environment. */
function nativeObjectStore(scope = "development") {
  const { Client: Storage } = require("@replit/object-storage");
  const rawDir =
    scope === "production" ? process.env.VALO_PRODUCTION_PRIVATE_OBJECT_DIR : process.env.PRIVATE_OBJECT_DIR;
  const parts = String(rawDir || "")
      .replace(/^\/+|\/+$/g, "")
      .split("/"),
    bucket = parts.shift();
  assert.ok(
    bucket &&
      /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket) &&
      parts.length &&
      parts.every((p) => /^[a-zA-Z0-9._-]+$/.test(p) && p !== "." && p !== ".."),
  );
  const prefix = parts.join("/"),
    storage = new Storage({ bucketId: bucket });
  return {
    scope,
    fingerprint: hash([scope, bucket, prefix]),
    async exists(key) {
      const exists = await storage.exists(prefix + "/" + key);
      assert.ok(exists.ok, "Object existence check failed");
      return exists.value;
    },
    async read(key) {
      const read = await storage.downloadAsBytes(prefix + "/" + key);
      assert.ok(read.ok, "Private object read failed");
      return read.value[0];
    },
  };
}

/**
 * The restore drill's store: the portable private files the API's tests write (test-support/
 * private-file-process.mts), one file per object named by the SHA-256 of its key, in a directory named
 * valo-portable-private-*. Only a loopback database whose every workspace and membership belongs to a
 * synthetic restore-drill identity is captured this way, never with the native store configured, and its
 * bundle is marked synthetic: the archive keeps a synthetic bundle only in a local repository, never in B2.
 */
async function syntheticObjectStore(c) {
  assert.ok(!process.env.PRIVATE_OBJECT_DIR, "SYNTHETIC_CAPTURE_WITHOUT_NATIVE_STORAGE");
  assert.ok(
    ["127.0.0.1", "localhost", "[::1]"].includes(new URL(process.env.DATABASE_URL).hostname),
    "LOOPBACK_SYNTHETIC_SOURCE_REQUIRED",
  );
  const others = await c.query(
    `SELECT (SELECT count(*) FROM valo_workspaces WHERE owner_identity_id NOT LIKE 'synthetic-restore-drill-%')
      + (SELECT count(*) FROM valo_memberships WHERE identity_id NOT LIKE 'synthetic-restore-drill-%') AS n`,
  );
  assert.equal(Number(others.rows[0].n), 0, "SYNTHETIC_RESTORE_DRILL_WORKSPACES_REQUIRED");
  const directory = await realpath(process.env.VALO_TEST_PRIVATE_FILE_DIR || "");
  assert.match(directory, /\/valo-portable-private-[^/]+$/, "PORTABLE_PRIVATE_FILES_REQUIRED");
  const file = (key) => join(directory, hash(key));
  return {
    scope: "synthetic",
    fingerprint: hash(["synthetic", "portable", directory]),
    exists: async (key) => (await stat(file(key)).catch(() => null))?.isFile() === true,
    read: (key) => readFile(file(key)),
  };
}

async function capturePrivateObjects(c, boundary, bundle, store) {
  const inventory = new Map();
  const keyScope = store.scope === "production" ? "production" : "development";
  const maxObjects = store.scope === "production" ? 50_000 : 1000;
  const maxTotalBytes = store.scope === "production" ? 5 * 1024 * 1024 * 1024 : 100 * 1024 * 1024;
  const objectPattern = new RegExp(
    `^valo/${keyScope}/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\\.(docx|pdf|json)$`,
  );
  function add(key, table, metadata, required, checksum, size) {
    const item = inventory.get(key) || { key, required: false, sources: [] };
    item.required ||= required;
    item.sources.push({ table, metadata });
    assert.match(key, objectPattern, "Invalid private object key prevents archive");
    if (checksum) {
      assert.match(checksum, /^[a-f0-9]{64}$/);
      if (item.checksum) assert.equal(item.checksum, checksum);
      item.checksum = checksum;
    }
    if (size !== null && size !== undefined) {
      const n = Number(size);
      assert.ok(Number.isSafeInteger(n) && n >= 0 && n <= 50 * 1024 * 1024);
      if (item.size !== undefined) assert.equal(item.size, n);
      item.size = n;
    }
    inventory.set(key, item);
  }
  for (const row of (
    await c.query(
      "SELECT id,workspace_id,job_id,object_key,checksum,size,retention_at FROM valo_file_assets ORDER BY object_key",
    )
  ).rows)
    add(row.object_key, "valo_file_assets", row, true, row.checksum, row.size);
  for (const row of (await c.query("SELECT * FROM valo_export_objects ORDER BY object_key")).rows)
    add(row.object_key, "valo_export_objects", row, row.state === "retained");
  for (const row of (
    await c.query(`SELECT a.*,j.status AS job_status,j.checksum,j.size,j.current_attempt_id=a.id AS current
    FROM valo_workspace_export_attempts a JOIN valo_workspace_exports j ON j.id=a.job_id AND j.workspace_id=a.workspace_id ORDER BY a.object_key`)
  ).rows)
    add(
      row.object_key,
      "valo_workspace_export_attempts",
      row,
      row.status === "ready" &&
        !(row.job_status === "expired" && !row.current && row.cleanup_checked_at !== null),
      row.current ? row.checksum : undefined,
      row.current ? row.size : undefined,
    );
  assert.ok(inventory.size <= maxObjects, "Bounded capture size limit exceeded");
  await mkdir(bundle, { mode: 0o700 });
  await mkdir(join(bundle, "objects"), { mode: 0o700 });
  const payloads = new Map();
  let totalBytes = 0,
    absent = 0;
  for (const item of inventory.values()) {
    if (!(await store.exists(item.key))) {
      assert.ok(!item.required, "Required completed object is absent");
      item.physicalState = "absent_nonreadable_reservation";
      absent++;
      continue;
    }
    const bytes = await store.read(item.key),
      digest = hash(bytes);
    assert.ok(bytes.length <= 50 * 1024 * 1024);
    if (item.checksum) assert.equal(digest, item.checksum);
    if (item.size !== undefined) assert.equal(bytes.length, item.size);
    // Unknown cleanup/incomplete bytes receive a second read, never a success state.
    if (!item.checksum) assert.equal(hash(await store.read(item.key)), digest, "Unstable nonready object");
    totalBytes += bytes.length;
    assert.ok(totalBytes <= maxTotalBytes, "Bounded capture byte limit exceeded");
    const relative = "objects/" + digest + ".bin";
    if (!payloads.has(relative)) {
      await writeFile(join(bundle, relative), bytes, { mode: 0o600, flag: "wx" });
      payloads.set(relative, { path: relative, sha256: digest, bytes: bytes.length });
    }
    item.physicalState = "captured";
    item.payload = relative;
    item.capturedSha256 = digest;
    item.capturedBytes = bytes.length;
  }
  const index = {
    version: 1,
    scope: store.scope,
    snapshotCutoff: boundary.cutoff,
    storageScopeFingerprint: store.fingerprint,
    consistency:
      "Completed immutable bytes verified against snapshot checksums; nonready reservations remain nonreadable and require recovery reconciliation",
    objects: [...inventory.values()],
  };
  const encoded = JSON.stringify(index) + "\n";
  await writeFile(join(bundle, "object-index.json"), encoded, { mode: 0o600 });
  const files = [
    ...payloads.values(),
    { path: "object-index.json", sha256: hash(encoded), bytes: Buffer.byteLength(encoded) },
  ];
  return {
    files,
    logicalKeys: inventory.size,
    physicalFiles: inventory.size - absent,
    absentNonreadableReservations: absent,
    physicalBytes: totalBytes,
  };
}

let client;
try {
  process.umask(0o077);
  const [mode, destination, expectedIdentity, releaseSha] = process.argv.slice(2),
    out = resolve(destination || "");
  assert.ok(["snapshot", "journal"].includes(mode) && process.argv.length === 6, "CAPTURE_ARGUMENTS_INVALID");
  const objectSource = process.env.VALO_RECOVERY_OBJECT_SOURCE || "native";
  assert.ok(["native", "synthetic-portable"].includes(objectSource), "CAPTURE_OBJECT_SOURCE_INVALID");
  const scope = process.env.VALO_RECOVERY_SCOPE || "development";
  assert.ok(["development", "production"].includes(scope), "CAPTURE_SCOPE_INVALID");
  if (scope === "development") {
    assert.ok(
      process.env.NODE_ENV === "development" &&
        !Object.keys(process.env).some((k) => k.startsWith("REPLIT_DEPLOYMENT") && process.env[k]),
      "DEVELOPMENT_CAPTURE_ONLY",
    );
  } else {
    assert.ok(process.env.NODE_ENV === "production", "PRODUCTION_CAPTURE_ONLY");
    assert.ok(objectSource === "native", "PRODUCTION_NATIVE_STORAGE_REQUIRED");
    assert.ok(
      Boolean(process.env.VALO_PRODUCTION_PRIVATE_OBJECT_DIR) && !process.env.PRIVATE_OBJECT_DIR,
      "PRODUCTION_PRIVATE_STORAGE_REQUIRED",
    );
  }
  assert.match(expectedIdentity, /^[a-f0-9]{64}$/);
  assert.match(releaseSha, /^[a-f0-9]{40}$/);
  // Production containers omit .git and ship artifacts/api-server/dist/release.json instead.
  let observedReleaseSha;
  if (scope === "production") {
    const manifestPath = join(root, "artifacts/api-server/dist/release.json");
    const manifestInfo = await stat(manifestPath).catch(() => null);
    if (manifestInfo?.isFile()) {
      const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
      assert.ok(
        manifest?.version === 1 && typeof manifest.releaseSha === "string",
        "PINNED_RELEASE_REQUIRED",
      );
      observedReleaseSha = manifest.releaseSha;
    }
  }
  if (!observedReleaseSha) observedReleaseSha = (await command("git", ["rev-parse", "HEAD"])).stdout.trim();
  assert.equal(observedReleaseSha, releaseSha, "PINNED_RELEASE_REQUIRED");
  assert.equal(await realpath(root), root);
  assert.equal(await realpath(resolve(out, "..")), resolve(out, ".."));
  assert.ok(!(await stat(out).catch(() => null)), "NEW_CAPTURE_DIRECTORY_REQUIRED");
  await mkdir(out, { mode: 0o700 });
  client = new Client({
    connectionString: process.env.DATABASE_URL,
    application_name: "valo-read-only-recovery-capture",
    connectionTimeoutMillis: 10000,
  });
  client.on("error", () => {});
  await client.connect();
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  await client.query("SET LOCAL statement_timeout='60s'");
  await client.query("SET LOCAL lock_timeout='3s'");
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  const identity = (
    await client.query(
      "SELECT current_database() AS database,current_user AS actor,inet_server_addr()::text AS address,current_setting('server_version_num') AS version,current_setting('transaction_read_only') AS read_only",
    )
  ).rows[0];
  assert.equal(identity.read_only, "on");
  assert.equal(
    hash([identity.database, identity.actor, identity.address, identity.version]),
    expectedIdentity,
    "SOURCE_IDENTITY_MISMATCH",
  );
  const boundary = (
    await client.query(
      "SELECT pg_export_snapshot() AS id,clock_timestamp() AS cutoff,pg_current_wal_lsn() AS lsn",
    )
  ).rows[0];
  const tables = (
    await client.query(
      "SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','valo_jobs','drizzle') AND c.relkind IN('r','p') ORDER BY n.nspname,c.relname",
    )
  ).rows;
  const controlTables = tables.filter((t) => t.schema === "public" && privacyTable(t.name)),
    controls = {};
  for (const t of controlTables) {
    const result = await client.query(
      `SELECT to_jsonb(t) AS row FROM ${ident(t.name)} t ORDER BY to_jsonb(t)::text LIMIT 250001`,
    );
    assert.ok(result.rowCount <= 250000, "BOUNDED_JOURNAL_REQUIRED");
    controls[t.name] = result.rows.map((r) => r.row);
  }
  const key = process.env.SESSION_SECRET;
  assert.ok(key && Buffer.byteLength(key) >= 32, "INDEPENDENT_SIGNING_KEY_REQUIRED");
  const keys = process.env.VALO_PRIVACY_KEYRING
    ? JSON.parse(process.env.VALO_PRIVACY_KEYRING).keys
    : { ["session-" + hash(key).slice(0, 20)]: key, "session-derived-v1": key };
  const regs = (await client.query("SELECT id,fingerprint FROM valo_privacy_key_versions")).rows;
  assert.ok(
    regs.every((r) => keys[r.id] && hash(keys[r.id]) === r.fingerprint),
    "PRIVACY_KEY_COVERAGE_REQUIRED",
  );
  if (mode === "journal") {
    const rawFingerprints = await rows(client, controlTables),
      fingerprints = Object.fromEntries(Object.entries(rawFingerprints).map(([k, v]) => [k.slice(7), v]));
    const exportRetention = await captureExportRetention(
      client,
      scope,
      process.env.VALO_PRODUCTION_DATABASE_ID,
    );
    const journal = signJournal(
      {
        version: 1,
        kind: `current-${scope}-privacy-journal`,
        sourceIdentitySha256: expectedIdentity,
        releaseSha,
        cutoff: boundary.cutoff,
        walCutoff: boundary.lsn,
        controls,
        fingerprints,
        exportRetention,
      },
      key,
    );
    const encoded = JSON.stringify(journal) + "\n";
    assert.ok(Buffer.byteLength(encoded) <= 20_000_000, "BOUNDED_JOURNAL_REQUIRED");
    await writeFile(join(out, "privacy-journal.json"), encoded, { mode: 0o600, flag: "wx" });
    console.log(
      JSON.stringify({
        version: 1,
        kind: "privacy-journal",
        sourceIdentitySha256: expectedIdentity,
        cutoff: boundary.cutoff,
        sha256: hash(encoded),
        controlTables: controlTables.length,
        retentionEntries: exportRetention.entries.length,
        sourceWrites: 0,
      }),
    );
  } else {
    const bundle = join(out, "bundle"),
      sourceSchema = await snapshot(client, [identity.actor]),
      sourceRows = await rows(client, tables);
    const sourceRoles = (
      await client.query(
        "SELECT rolname,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls FROM pg_roles WHERE rolname NOT LIKE 'pg_%' ORDER BY rolname",
      )
    ).rows;
    // Which role is granted to which: global, so not in the dump, and what a restored login needs to act.
    const sourceRoleMemberships = (
      await client.query(
        "SELECT r.rolname AS role,m.rolname AS member,a.admin_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member WHERE r.rolname NOT LIKE 'pg_%' AND m.rolname NOT LIKE 'pg_%' ORDER BY r.rolname,m.rolname",
      )
    ).rows;
    const store =
      objectSource === "synthetic-portable" ? await syntheticObjectStore(client) : nativeObjectStore(scope);
    const captured = await capturePrivateObjects(client, boundary, bundle, store),
      dump = join(bundle, "database.dump");
    await command(
      "pg_dump",
      [
        "-Fc",
        "--compress=0",
        "--snapshot",
        boundary.id,
        "--no-publications",
        "--no-subscriptions",
        "-f",
        dump,
      ],
      backupEnvironment(),
    );
    await chmod(dump, 0o600);
    const dumpSize = (await stat(dump)).size;
    const maxDumpBytes = scope === "production" ? 2 * 1024 * 1024 * 1024 : 100 * 1024 * 1024;
    assert.ok(dumpSize <= maxDumpBytes, "BOUNDED_DUMP_REQUIRED");
    const dumpSha256 = await hashFileStream(dump);
    const payload = {
      version: 1,
      kind: `native-${store.scope}-snapshot-controls`,
      releaseSha,
      sourceIdentitySha256: expectedIdentity,
      cutoff: boundary.cutoff,
      walCutoff: boundary.lsn,
      databaseSha256: dumpSha256,
      objectIndexSha256: hash(await readFile(join(bundle, "object-index.json"))),
      privacyControls: controls,
      sourceSchema,
      sourceRows,
      sourceRoles,
      sourceRoleMemberships,
    };
    const controlBytes =
      JSON.stringify({
        payload,
        authentication: {
          algorithm: "HMAC-SHA256",
          keyId: "session-" + hash(key).slice(0, 20),
          mac: createHmac("sha256", key).update(JSON.stringify(payload)).digest("hex"),
        },
        latestIndependentJournal: false,
        independentSigningKeyCustody: false,
      }) + "\n";
    await writeFile(join(bundle, "recovery-controls.json"), controlBytes, { mode: 0o600, flag: "wx" });
    const manifest = {
      version: 1,
      scope: store.scope,
      releaseSha,
      files: [
        ...captured.files,
        { path: "database.dump", sha256: dumpSha256, bytes: dumpSize },
        {
          path: "recovery-controls.json",
          sha256: hash(controlBytes),
          bytes: Buffer.byteLength(controlBytes),
        },
      ],
    };
    await writeFile(join(bundle, "manifest.json"), JSON.stringify(manifest) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    console.log(
      JSON.stringify({
        version: 1,
        kind: "snapshot",
        sourceIdentitySha256: expectedIdentity,
        cutoff: boundary.cutoff,
        releaseSha,
        databaseSha256: dumpSha256,
        tables: tables.length,
        physicalFiles: captured.physicalFiles,
        physicalBytes: captured.physicalBytes,
        sourceWrites: 0,
      }),
    );
  }
} catch (error) {
  // Only the capture's own codes are added, from the first line of its own assertions (the lines after
  // it hold the values compared): never a path, a row or a connection string.
  const first = String(error?.message ?? "").split("\n")[0];
  const code = /^[A-Z_]+$/.test(first) ? " " + first : "";
  console.error("RECOVERY_CAPTURE_FAILED" + code);
  process.exitCode = 1;
} finally {
  if (client) {
    await client.query("ROLLBACK").catch(() => {});
    await client.end().catch(() => {});
  }
}
