import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

// UAT-08's restore drill, and NFR-005's "Restore into isolated environment, verify data/permissions",
// on synthetic records only. A source cluster of its own, with every migration applied and synthetic
// workspaces, documents and exported files made through the API's own services, is captured by the
// real capture (scripts/ops/recovery_capture.mjs, its synthetic object source) and archived by the
// real archive into a local restic repository (recovery_archive.py, synthetic-local-only). A record
// is written after the capture; then the source is lost whole: its database, its cluster and its
// files. Recovery starts from the repository, the receipt and the signing key alone: the archive is
// fetched back by its receipt, unpacked by recovery_restore.py under an operator's name and reason,
// and rebuilt by recovery_rebuild.mjs in a second, isolated cluster, which compares the restored
// database and files with everything the capture recorded. The drill then checks the restored
// records itself, that the record written after the capture is lost and nothing before it, and how
// long the loss window and the recovery were, against NFR-005's targets. Its report is kept as the
// CI artifact uat-08-restore-drill. It proves the chain and measures this run on a small synthetic
// database; it does not prove production RPO or RTO, the provider's backups, transport off the host,
// or a restore by the person on call.
const exec = promisify(execFile);
const apiRoot = resolve(import.meta.dirname, "../../..");
const RECOVERY_POINT_TARGET_MS = 60 * 60 * 1000;
const RECOVERY_TIME_TARGET_MS = 4 * 60 * 60 * 1000;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const synthetic = () => `synthetic-restore-drill-${randomBytes(18).toString("hex")}`;

async function freePort() {
  const server = createServer();
  await new Promise<void>((ok, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", ok);
  });
  const address = server.address();
  await new Promise((ok) => server.close(ok));
  assert.ok(address && typeof address === "object");
  return address.port;
}

/** A recovery command as an operator runs it: its own settings only, and its stderr, which holds
 * nothing but the command's own code, in the failure. */
async function run(file: string, args: string[], env: Record<string, string>, cwd: string) {
  try {
    const { stdout } = await exec(file, args, { cwd, env, timeout: 600000, maxBuffer: 16_000_000 });
    return stdout;
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    throw new Error(`${args[0] ?? file} failed: ${String(stderr ?? "").trim()}`, { cause: error });
  }
}

/** A cluster of its own, reached only on loopback with a password. */
async function startCluster(directory: string, name: string, owner: string, password: string) {
  const data = join(directory, name),
    port = await freePort(),
    passwordFile = join(directory, name + "-password");
  await writeFile(passwordFile, password + "\n", { mode: 0o600 });
  const tools = { cwd: directory, env: { PATH: process.env.PATH ?? "" } };
  await exec(
    "initdb",
    [
      "-D",
      data,
      "-U",
      owner,
      "--auth=scram-sha-256",
      `--pwfile=${passwordFile}`,
      "-E",
      "UTF8",
      "--no-locale",
    ],
    tools,
  );
  await rm(passwordFile);
  await exec(
    "pg_ctl",
    [
      "-D",
      data,
      "-l",
      join(directory, name + ".log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -k ${directory}`,
      "-w",
      "start",
    ],
    tools,
  );
  return {
    data,
    url: (database: string) => `postgresql://${owner}:${password}@127.0.0.1:${port}/${database}`,
    stop: () => exec("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"], tools),
  };
}

test("a synthetic backup restores from its archive alone into an isolated cluster whole, with its roles unable to log in and its guards in force; what was written after the capture is lost, and the loss window and the recovery time are within NFR-005's targets; and the rebuild refuses a bundle it cannot authenticate, a target that is not empty and isolated, and a restore that differs from its capture (UAT-08, NFR-005, OPS-008)", async () => {
  assert.equal(
    process.env.VALO_RUN_RESTORE_DRILL,
    "synthetic-isolated-only",
    "Explicit isolated-cluster drill opt-in required",
  );
  assert.notEqual(userInfo().uid, 0, "PostgreSQL's own tools refuse to run as root");
  const root = await realpath(resolve(apiRoot, "../.."));
  const directory = await realpath(await mkdtemp(join(tmpdir(), "valo-restore-drill-")));
  const store = join(directory, "valo-portable-private-drill"),
    owner = "valo_drill_owner",
    key = synthetic() + "-signing-key",
    path = process.env.PATH ?? "";
  const clusters: { stop: () => Promise<unknown> }[] = [];
  let poolEnded = false,
    endPool: () => Promise<void> = async () => undefined,
    openSource: pg.Client | undefined;
  try {
    await mkdir(store, { mode: 0o700 });
    const source = await startCluster(directory, "source", owner, synthetic());
    clusters.push(source);
    const admin = new pg.Client({ connectionString: source.url("postgres") });
    await admin.connect();
    await admin.query("CREATE DATABASE valo_drill_source");
    await admin.end();
    const sourceUrl = source.url("valo_drill_source");
    const sourceClient = new pg.Client({ connectionString: sourceUrl });
    openSource = sourceClient;
    // The source's cluster is stopped under it on purpose; a failure is reported by the query that met it.
    sourceClient.on("error", () => undefined);
    await sourceClient.connect();
    const { drizzle } = await import("drizzle-orm/node-postgres");
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(drizzle(sourceClient), { migrationsFolder: join(root, "lib/db/drizzle") });

    // Synthetic records made by the API's own services, and each exported file's bytes in the
    // portable private files that the capture's synthetic source reads.
    Object.assign(process.env, { NODE_ENV: "development", DATABASE_URL: sourceUrl, SESSION_SECRET: key });
    const { pool } = await import("@workspace/db");
    endPool = () => pool.end();
    const { resolveWorkspace } = await import("../workspaces");
    const { createDocument } = await import("../documents");
    const { syntheticDocument } = await import("../../test-support/valo-test-fixtures");
    type Fixture = {
      workspaceId: string;
      documentId: string;
      assetId: string;
      objectKey: string;
      bytes: Buffer;
    };
    const record = async (label: string, actor: Awaited<ReturnType<typeof resolveWorkspace>>) => {
      const document = await createDocument(actor, structuredClone(syntheticDocument));
      const assetId = randomUUID(),
        jobId = randomUUID(),
        objectKey = `valo/development/${actor.workspaceId}/${assetId}.docx`,
        bytes = Buffer.from(`Synthetic restore drill file: ${label}`);
      await sourceClient.query(
        `INSERT INTO valo_export_jobs(id,workspace_id,document_id,revision_id,revision,format,render_version,source_hash,requested_by,queue_id,status)
         VALUES($1,$2,$3,$4,1,'docx','restore-drill-fixture',$5,$6,$7,'ready')`,
        [
          jobId,
          actor.workspaceId,
          document.id,
          document.revisionId,
          "a".repeat(64),
          actor.identityId,
          randomUUID(),
        ],
      );
      await sourceClient.query(
        `INSERT INTO valo_file_assets(id,workspace_id,job_id,object_key,checksum,mime,size)
         VALUES($1,$2,$3,$4,$5,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',$6)`,
        [assetId, actor.workspaceId, jobId, objectKey, sha256(bytes), bytes.length],
      );
      await writeFile(join(store, sha256(objectKey)), bytes, { mode: 0o600, flag: "wx" });
      return {
        workspaceId: actor.workspaceId,
        documentId: document.id,
        assetId,
        objectKey,
        bytes,
      } satisfies Fixture;
    };
    const actors = [];
    for (let i = 0; i < 3; i++) actors.push(await resolveWorkspace(synthetic()));
    const before: Fixture[] = [];
    for (const [i, actor] of actors.entries())
      before.push(await record(`before the capture ${i + 1}`, actor));

    // The backup, as the scheduled cycle makes it: the capture, then the archive and its read-back.
    const releaseSha = (await exec("git", ["rev-parse", "HEAD"], { cwd: root })).stdout.trim();
    const identity = (
      await sourceClient.query<{ database: string; actor: string; address: string; version: string }>(
        "SELECT current_database() AS database,current_user AS actor,inet_server_addr()::text AS address,current_setting('server_version_num') AS version",
      )
    ).rows[0]!;
    const sourceIdentity = sha256(
      JSON.stringify([identity.database, identity.actor, identity.address, identity.version]),
    );
    const captureEnv = {
      PATH: path,
      NODE_ENV: "development",
      DATABASE_URL: sourceUrl,
      SESSION_SECRET: key,
      VALO_RECOVERY_SOURCE_ROOT: root,
      VALO_RECOVERY_OBJECT_SOURCE: "synthetic-portable",
      VALO_TEST_PRIVATE_FILE_DIR: store,
    };
    const snapshotInto = (into: string, env: Record<string, string> = captureEnv) =>
      run(
        process.execPath,
        [join(root, "scripts/ops/recovery_capture.mjs"), "snapshot", into, sourceIdentity, releaseSha],
        env,
        root,
      );
    const refusedCapture = async (name: string, env?: Record<string, string>) => {
      const into = join(directory, name);
      const failure = await snapshotInto(into, env).then(
        () => "captured",
        (error: Error) => error.message,
      );
      const manifest = await stat(join(into, "bundle", "manifest.json")).then(
        () => true,
        () => false,
      );
      assert.equal(manifest, false, "a refused capture leaves no bundle");
      return failure;
    };
    // The synthetic source captures nothing but the drill's own records: not with a member of another
    // identity in the database, nor with the native store configured.
    const stranger = randomUUID();
    await sourceClient.query(
      "INSERT INTO valo_memberships(id,workspace_id,identity_id,role) VALUES($1,$2,$3,'member')",
      [stranger, actors[1]!.workspaceId, `privacy-fixture-restore-drill-${randomBytes(9).toString("hex")}`],
    );
    assert.match(
      await refusedCapture("refused-stranger"),
      /RECOVERY_CAPTURE_FAILED SYNTHETIC_RESTORE_DRILL_WORKSPACES_REQUIRED$/,
    );
    await sourceClient.query("DELETE FROM valo_memberships WHERE id=$1", [stranger]);
    assert.match(
      await refusedCapture("refused-native", { ...captureEnv, PRIVATE_OBJECT_DIR: "synthetic-bucket/valo" }),
      /RECOVERY_CAPTURE_FAILED SYNTHETIC_CAPTURE_WITHOUT_NATIVE_STORAGE$/,
    );
    const capture = join(directory, "capture");
    let started = performance.now();
    const captured = JSON.parse(await snapshotInto(capture)) as {
      cutoff: string;
      tables: number;
      physicalFiles: number;
      sourceWrites: number;
    };
    const captureMs = performance.now() - started;
    assert.equal(captured.physicalFiles, before.length);
    assert.equal(captured.sourceWrites, 0);
    const cutoff = new Date(captured.cutoff);

    const repository = join(directory, "repository"),
      passwordFile = join(directory, "restic-password");
    await writeFile(passwordFile, randomBytes(32).toString("hex"), { mode: 0o600 });
    const restic = { PATH: path, RESTIC_REPOSITORY: repository, RESTIC_PASSWORD_FILE: passwordFile };
    await run("restic", ["init", "--repository-version", "2"], restic, directory);
    const archiveEnv = {
      ...restic,
      VALO_RECOVERY_ARCHIVE_MODE: "synthetic-local-only",
      NODE_ENV: "development",
    };
    const receiptFile = join(directory, "receipt.json");
    started = performance.now();
    const receipt = JSON.parse(
      await run(
        "python3",
        [
          join(root, "scripts/ops/recovery_archive.py"),
          "backup-and-verify",
          join(capture, "bundle"),
          receiptFile,
        ],
        archiveEnv,
        root,
      ),
    ) as { snapshotId: string; bundleSha256: string; backend: string; scope: string };
    const archiveMs = performance.now() - started;
    assert.equal(receipt.scope, "synthetic");
    // The plaintext bundle goes, as a cycle removes it: from here on the archive is in the repository only.
    await rm(capture, { recursive: true });

    // A record written after the capture, which the backup cannot hold.
    const late = await record("after the capture", actors[0]!);
    const lateAt = (
      await sourceClient.query<{ created_at: Date }>("SELECT created_at FROM valo_documents WHERE id=$1", [
        late.documentId,
      ])
    ).rows[0]!.created_at;
    const lastBefore = (
      await sourceClient.query<{ last: Date }>(
        "SELECT max(created_at) AS last FROM valo_documents WHERE id <> $1",
        [late.documentId],
      )
    ).rows[0]!.last;
    assert.ok(
      lastBefore <= cutoff && lateAt > cutoff,
      "the capture's cutoff falls between the records before it and after it",
    );

    // The failure: the source is lost whole, its database, its cluster and its files.
    await pool.end();
    poolEnded = true;
    await sourceClient.end();
    openSource = undefined;
    const failedAt = new Date();
    const failed = performance.now();
    await clusters.shift()!.stop();
    await rm(source.data, { recursive: true });
    await rm(store, { recursive: true });

    // Recovery, from the repository, the receipt and the signing key alone, into an isolated cluster.
    const phases: Record<string, number> = {};
    started = performance.now();
    const target = await startCluster(directory, "target", owner, synthetic());
    clusters.push(target);
    const targetAdmin = new pg.Client({ connectionString: target.url("postgres") });
    await targetAdmin.connect();
    await targetAdmin.query("CREATE DATABASE valo_drill_restored");
    await targetAdmin.end();
    phases.isolatedClusterMs = performance.now() - started;
    const recovery = join(directory, "recovery");
    await mkdir(recovery, { mode: 0o700 });
    started = performance.now();
    const fetched = JSON.parse(
      await run(
        "python3",
        [join(root, "scripts/ops/recovery_archive.py"), "fetch", receiptFile, join(recovery, "archive.tar")],
        archiveEnv,
        root,
      ),
    ) as { bundleSha256: string };
    phases.fetchMs = performance.now() - started;
    assert.equal(fetched.bundleSha256, receipt.bundleSha256);
    const journal = join(directory, "operator-journal");
    await mkdir(journal, { mode: 0o700 });
    started = performance.now();
    const unpacked = JSON.parse(
      await run(
        "python3",
        [
          join(root, "scripts/ops/recovery_restore.py"),
          join(recovery, "archive.tar"),
          join(recovery, "bundle"),
          receipt.bundleSha256,
          "--operator",
          "synthetic-drill-operator",
          "--reason",
          "Scheduled synthetic restore drill in CI, isolated clusters only",
        ],
        { PATH: path, VALO_OPERATOR_JOURNAL: journal },
        join(root, "scripts/ops"),
      ),
    ) as { status: string; scope: string };
    phases.unpackMs = performance.now() - started;
    assert.deepEqual([unpacked.status, unpacked.scope], ["verified", "synthetic"]);
    const objects = join(recovery, "objects"),
      bundle = join(recovery, "bundle"),
      restoredUrl = target.url("valo_drill_restored");
    const rebuildEnv = {
      PATH: path,
      NODE_ENV: "development",
      VALO_ISOLATED_RECOVERY: "synthetic-local-only",
      DATABASE_URL: restoredUrl,
      SESSION_SECRET: key,
      VALO_RECOVERY_SOURCE_ROOT: root,
    };
    started = performance.now();
    const rebuilt = JSON.parse(
      await run(
        process.execPath,
        [join(root, "scripts/ops/recovery_rebuild.mjs"), bundle, objects],
        rebuildEnv,
        root,
      ),
    ) as {
      tables: number;
      schemaParts: string[];
      policiesCompared: number;
      rolesMade: number;
      membershipsMade: number;
      objectsWritten: number;
      fileAssetsMatched: number;
      restoreMs: number;
      verifyMs: number;
      loginsEnabled: number;
      applicationAccessEnabled: boolean;
    };
    phases.rebuildMs = performance.now() - started;
    const recoveredAt = new Date();
    const recoveryMs = performance.now() - failed;
    assert.equal(rebuilt.tables, captured.tables);
    assert.equal(rebuilt.objectsWritten, before.length);
    assert.equal(rebuilt.fileAssetsMatched, before.length);
    assert.ok(rebuilt.rolesMade > 0 && rebuilt.membershipsMade > 0);
    assert.deepEqual([rebuilt.loginsEnabled, rebuilt.applicationAccessEnabled], [0, false]);
    assert.ok(
      rebuilt.schemaParts.includes("policies") && rebuilt.policiesCompared > 0,
      "the restored row-level security was compared with the capture's",
    );

    // The restored records, read by the drill itself: each made before the capture, whole, with its
    // file; the record written after it, absent, with its file.
    const restored = new pg.Client({ connectionString: target.url("valo_drill_restored") });
    await restored.connect();
    try {
      for (const fixture of before) {
        const { rows } = await restored.query(
          `SELECT d.workspace_id,a.checksum FROM valo_documents d JOIN valo_file_assets a ON a.workspace_id=d.workspace_id
            WHERE d.id=$1 AND a.id=$2`,
          [fixture.documentId, fixture.assetId],
        );
        assert.deepEqual(rows, [{ workspace_id: fixture.workspaceId, checksum: sha256(fixture.bytes) }]);
        assert.deepEqual(await readFile(join(objects, sha256(fixture.objectKey))), fixture.bytes);
      }
      const lost = await restored.query(
        "SELECT (SELECT count(*) FROM valo_documents WHERE id=$1)+(SELECT count(*) FROM valo_file_assets WHERE id=$2) AS n",
        [late.documentId, late.assetId],
      );
      assert.equal(Number(lost.rows[0].n), 0, "the record written after the capture is not restored");
      assert.equal((await readdir(objects)).includes(sha256(late.objectKey)), false);

      // Permissions: no restored role can log in, even once given a password, and the database's
      // guards and the workspace scope's row-level security are in force.
      const logins = await restored.query(
        "SELECT rolname FROM pg_roles WHERE rolcanlogin AND rolname <> current_user AND rolname NOT LIKE 'pg_%'",
      );
      assert.deepEqual(logins.rows, [], "no restored role can log in");
      const password = synthetic();
      await restored.query(`ALTER ROLE valo_workspace_login PASSWORD '${password}'`);
      const workspaceLogin = new URL(target.url("valo_drill_restored"));
      workspaceLogin.username = "valo_workspace_login";
      workspaceLogin.password = password;
      const attempt = new pg.Client({ connectionString: workspaceLogin.href, connectionTimeoutMillis: 5000 });
      const refused = await attempt.connect().then(
        () => "connected",
        (error: { code?: string }) => error.code,
      );
      await attempt.end().catch(() => undefined); // A refused client has nothing left to close.
      assert.equal(refused, "28000", "the workspace login came back unable to log in");
      await assert.rejects(restored.query("TRUNCATE valo_dispute_transitions"), { code: "23514" });
      const scoped = await restored.query(
        "SELECT count(*) AS n FROM pg_policies WHERE schemaname='public' AND 'valo_workspace_scope'=ANY(roles)",
      );
      assert.ok(Number(scoped.rows[0].n) > 0, "the workspace scope's row-level security is restored");
    } finally {
      await restored.end();
    }
    const entries = (await readFile(join(journal, "operator-journal.jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { operator: string; outcome: string });
    assert.deepEqual(
      entries.map((entry) => [entry.operator, entry.outcome]),
      [
        ["synthetic-drill-operator", "started"],
        ["synthetic-drill-operator", "completed"],
      ],
    );

    // The rebuild refuses what it cannot trust, and writes no file when it does: a bundle under another
    // key, controls changed without the key, a changed dump, a bundle not marked synthetic, a database
    // that is not empty, a cluster that already holds the bundle's roles, and, each in a fresh cluster,
    // a restore that differs from what its capture recorded, in a table's rows or in the row-level
    // security.
    type Controls = {
      payload: {
        sourceRows: Record<string, { count: string; digest: string }>;
        sourceSchema: { policies: unknown[] };
      };
      authentication: { mac: string };
    };
    type Manifest = { scope: string; files: { path: string; sha256: string; bytes: number }[] };
    const changedBundle = async (
      name: string,
      change: (controls: Controls, manifest: Manifest, copy: string) => Promise<void> | void,
      resign = false,
    ) => {
      const copy = join(recovery, name);
      await cp(bundle, copy, { recursive: true });
      const controls = JSON.parse(await readFile(join(copy, "recovery-controls.json"), "utf8")) as Controls;
      const manifest = JSON.parse(await readFile(join(copy, "manifest.json"), "utf8")) as Manifest;
      await change(controls, manifest, copy);
      // The drill holds the signing key, so it can sign changed controls as a capture would: the
      // rebuild must then find that the restore differs from them.
      if (resign)
        controls.authentication.mac = createHmac("sha256", key)
          .update(JSON.stringify(controls.payload))
          .digest("hex");
      const bytes = JSON.stringify(controls) + "\n";
      await writeFile(join(copy, "recovery-controls.json"), bytes);
      const entry = manifest.files.find((file) => file.path === "recovery-controls.json")!;
      Object.assign(entry, { sha256: sha256(bytes), bytes: Buffer.byteLength(bytes) });
      await writeFile(join(copy, "manifest.json"), JSON.stringify(manifest) + "\n");
      return copy;
    };
    const refusedRebuild = async (from: string, databaseUrl: string, signingKey = key) => {
      const into = join(recovery, `refused-objects-${randomBytes(4).toString("hex")}`);
      const failure = await run(
        process.execPath,
        [join(root, "scripts/ops/recovery_rebuild.mjs"), from, into],
        { ...rebuildEnv, DATABASE_URL: databaseUrl, SESSION_SECRET: signingKey },
        root,
      ).then(
        () => "rebuilt",
        (error: Error) => error.message,
      );
      const wrote = await stat(into).then(
        () => true,
        () => false,
      );
      assert.equal(wrote, false, "a refused rebuild writes no file");
      return failure;
    };
    const refusals: string[] = [];
    const refused = (failure: string, code: string) => {
      assert.ok(failure.endsWith(`RECOVERY_REBUILD_FAILED ${code}`), `refused with ${code}, not: ${failure}`);
      refusals.push(code);
    };
    refused(await refusedRebuild(bundle, restoredUrl, synthetic() + "-another-key"), "CONTROLS_KEY_MISMATCH");
    const unsigned = await changedBundle("unsigned", (controls) => {
      controls.payload.sourceRows["public.valo_documents"]!.count = "0";
    });
    refused(await refusedRebuild(unsigned, restoredUrl), "CONTROLS_AUTHENTICATION_FAILED");
    const changedDump = await changedBundle("changed-dump", async (_controls, _manifest, copy) => {
      await writeFile(join(copy, "database.dump"), "synthetic", { flag: "a" });
    });
    refused(await refusedRebuild(changedDump, restoredUrl), "BUNDLE_CHECKSUM_MISMATCH");
    const development = await changedBundle("development", (_controls, manifest) => {
      manifest.scope = "development";
    });
    refused(await refusedRebuild(development, restoredUrl), "SYNTHETIC_BUNDLE_REQUIRED");
    refused(await refusedRebuild(bundle, restoredUrl), "EMPTY_ISOLATED_DATABASE_REQUIRED");
    const second = new pg.Client({ connectionString: target.url("postgres") });
    await second.connect();
    await second.query("CREATE DATABASE valo_drill_second");
    await second.end();
    refused(await refusedRebuild(bundle, target.url("valo_drill_second")), "ISOLATED_CLUSTER_REQUIRED");
    const differs = async (name: string, change: (controls: Controls) => void, code: string) => {
      const changed = await changedBundle(name, change, true);
      const fresh = await startCluster(directory, name + "-cluster", owner, synthetic());
      clusters.push(fresh);
      const freshAdmin = new pg.Client({ connectionString: fresh.url("postgres") });
      await freshAdmin.connect();
      await freshAdmin.query("CREATE DATABASE valo_drill_check");
      await freshAdmin.end();
      refused(await refusedRebuild(changed, fresh.url("valo_drill_check")), code);
    };
    await differs(
      "one-more-document",
      (controls) => {
        const documents = controls.payload.sourceRows["public.valo_documents"]!;
        documents.count = String(Number(documents.count) + 1);
      },
      "ROWS_MISMATCH:public.valo_documents",
    );
    await differs(
      "one-policy-fewer",
      (controls) => {
        controls.payload.sourceSchema.policies.pop();
      },
      "SCHEMA_MISMATCH:policies",
    );

    // NFR-005's targets, for this run: what the backup lost, and how long the recovery took.
    const lossWindowMs = failedAt.getTime() - cutoff.getTime();
    assert.ok(
      lossWindowMs >= 0 && lossWindowMs <= RECOVERY_POINT_TARGET_MS,
      `loss window ${lossWindowMs} ms`,
    );
    assert.ok(recoveryMs <= RECOVERY_TIME_TARGET_MS, `recovery took ${recoveryMs} ms`);
    const report = {
      version: 1,
      kind: "synthetic-restore-drill",
      scope:
        "Synthetic records on disposable local PostgreSQL 16 clusters and a local restic repository. It proves the chain from capture to a verified restore in an isolated cluster and measures this run; it does not prove production RPO or RTO, the provider's backups, transport off the host, or a restore by the person on call.",
      releaseSha,
      capture: {
        cutoff: captured.cutoff,
        tables: captured.tables,
        files: captured.physicalFiles,
        ms: Math.round(captureMs),
      },
      archive: {
        backend: receipt.backend,
        snapshotId: receipt.snapshotId,
        bundleSha256: receipt.bundleSha256,
        ms: Math.round(archiveMs),
      },
      lateWrite: { at: lateAt.toISOString(), restored: false },
      failure: { at: failedAt.toISOString(), lost: ["database", "cluster", "files"] },
      recovery: {
        ...Object.fromEntries(Object.entries(phases).map(([name, ms]) => [name, Math.round(ms)])),
        databaseRestoreMs: rebuilt.restoreMs,
        verificationMs: rebuilt.verifyMs,
        rolesMade: rebuilt.rolesMade,
        membershipsMade: rebuilt.membershipsMade,
        filesRestored: rebuilt.objectsWritten,
        recoveredAt: recoveredAt.toISOString(),
      },
      refusals: {
        capture: ["SYNTHETIC_RESTORE_DRILL_WORKSPACES_REQUIRED", "SYNTHETIC_CAPTURE_WITHOUT_NATIVE_STORAGE"],
        rebuild: refusals,
      },
      recoveryPoint: { lossWindowMs, targetMs: RECOVERY_POINT_TARGET_MS, within: true },
      recoveryTime: { elapsedMs: Math.round(recoveryMs), targetMs: RECOVERY_TIME_TARGET_MS, within: true },
    };
    const output = join(apiRoot, "generated-artifacts/valo-recovery");
    await mkdir(output, { recursive: true });
    await writeFile(join(output, "restore-drill.json"), JSON.stringify(report, null, 2) + "\n");
  } finally {
    if (!poolEnded) await endPool().catch(() => undefined); // A pool whose cluster is gone has nothing to close.
    await openSource?.end().catch(() => undefined); // Nor has a connection whose cluster is gone.
    for (const cluster of clusters) await cluster.stop().catch(() => undefined); // Stopped already, or never fully started: either way it is down.
    await rm(directory, { recursive: true, force: true });
  }
});
