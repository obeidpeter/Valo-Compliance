import assert from "node:assert/strict";
import test from "node:test";
import { execute, verifiedDatabaseUrl } from "./catalogue_carry_target.mjs";

const instance = "67df17bf-96b1-447b-b716-b9074d01bf64";
const fingerprint = "1".repeat(64);
const proof = { packageSha256: "2".repeat(64), sourceEvidenceSha256: "3".repeat(64), heldRegulatory: [] };
const receipt = {
  package_sha256: proof.packageSha256,
  source_evidence_sha256: proof.sourceEvidenceSha256,
  article_count: 82,
  template_count: 40,
  held_regulatory: [],
  released_article_count: 82,
  held_article_count: 0,
  released_template_count: 40,
  status: "imported",
};

function testDb({
  login = "valo_publisher_login",
  marker = "production-rehearsal",
  publicAccess = false,
  ownsDatabase = false,
  result = receipt,
} = {}) {
  const commands = [];
  return {
    commands,
    connectionParameters: { host: "catalogue.example", ssl: { rejectUnauthorized: true } },
    connection: {
      stream: {
        encrypted: true,
        authorized: true,
        getPeerCertificate: () => ({ subjectaltname: "DNS:catalogue.example" }),
      },
    },
    query(statement) {
      commands.push(statement);
      if (statement.includes("nonowning_database"))
        return {
          rows: [
            {
              login,
              actor: login,
              primary: true,
              restricted: true,
              nonowning_database: !ownsDatabase,
              nonowning_schema: true,
              nonowning_tables: true,
            },
          ],
        };
      if (statement.includes("valo_catalogue_import_target"))
        return { rows: [{ environment: marker, instance_id: instance, storage_fingerprint: fingerprint }] };
      if (statement.includes("to_regprocedure"))
        return {
          rows: [
            {
              prosecdef: true,
              publisher_can_call: true,
              denied_public: !publicAccess,
              denied_other_logins: true,
            },
          ],
        };
      if (statement.includes("valo_import_catalogue_release")) return { rows: [result] };
      if (statement.includes("import_governance_carry")) return { rows: [result] };
      if (statement.includes("valo_stage_catalogue_candidates")) return { rows: [{ count: 2 }] };
      return { rows: [] };
    },
  };
}

test("preflight only reads the bound unlaunched target", async () => {
  const db = testDb();
  assert.equal(
    (await execute(db, "target-preflight", instance, fingerprint, proof)).productionWritten,
    false,
  );
  assert.match(db.commands[0], /read only/);
  assert.equal(db.commands.at(-1), "rollback");
  assert.equal(
    db.commands.some((sql) => sql.includes("valo_import_catalogue_release")),
    false,
  );
});

test("the client requires verified TLS and a certificate for its configured host even behind a proxy", async () => {
  assert.throws(
    () =>
      verifiedDatabaseUrl("postgresql://login@catalogue.example/db", { NODE_TLS_REJECT_UNAUTHORIZED: "0" }),
    /VERIFIED_DATABASE_TLS_REQUIRED/,
  );
  assert.equal(
    new URL(verifiedDatabaseUrl("postgresql://login@catalogue.example/db?sslmode=require")).searchParams.get(
      "sslmode",
    ),
    "verify-full",
  );
  for (const ssl of ["sslmode=disable", "sslmode=no-verify", "ssl=false", "host=another.example"])
    assert.throws(() => verifiedDatabaseUrl("postgresql://login@catalogue.example/db?" + ssl));
  for (const socket of [
    { encrypted: false },
    { authorized: false },
    { authorizationError: "UNVERIFIED" },
    { getPeerCertificate: () => ({ subjectaltname: "DNS:another.example" }) },
  ]) {
    const db = testDb();
    Object.assign(db.connection.stream, socket);
    await assert.rejects(execute(db, "import", instance, fingerprint, proof));
    assert.deepEqual(db.commands, []);
  }
});

test("a database-owning publisher is refused even when pg_database_owner owns the public schema", async () => {
  const db = testDb({ ownsDatabase: true });
  await assert.rejects(
    execute(db, "import", instance, fingerprint, proof),
    /PRODUCTION_PUBLISHER_CONNECTION/,
  );
  assert.equal(db.commands.at(-1), "rollback");
});

test("refuses a different database, an owning login, or public access before invoking the publisher", async () => {
  for (const setting of [{ marker: "development" }, { login: "schema_owner" }, { publicAccess: true }]) {
    const db = testDb(setting);
    await assert.rejects(execute(db, "import", instance, fingerprint, proof));
    assert.equal(db.commands.at(-1), "rollback");
    assert.equal(
      db.commands.some((sql) => sql.includes("valo_import_catalogue_release")),
      false,
    );
  }
});

test("an invalid or incomplete import receipt rolls back", async () => {
  const db = testDb({ result: { ...receipt, template_count: 39 } });
  await assert.rejects(execute(db, "import", instance, fingerprint, proof), /IMPORT_RECEIPT_MISMATCH/);
  assert.equal(db.commands.at(-1), "rollback");
});

test("the same protected routine supports rollback rehearsal and an idempotent retry", async () => {
  const db = testDb();
  const rehearsal = await execute(db, "dry-run", instance, fingerprint, proof);
  assert.equal(rehearsal.status, "rolled_back");
  assert.equal(db.commands.at(-1), "rollback");
  const repeated = testDb({ result: { ...receipt, status: "already_imported" } });
  const actual = await execute(repeated, "import", instance, fingerprint, proof);
  assert.equal(actual.productionWritten, false);
  assert.equal(repeated.commands.at(-1), "commit");
});

test("private reviewed candidates use a separate restricted login", async () => {
  await assert.rejects(execute(testDb(), "stage-reviewed", instance, fingerprint, proof));
  const db = testDb({ login: "valo_drafter_login" });
  assert.equal((await execute(db, "rehearse-reviewed", instance, fingerprint, proof)).status, "rolled_back");
  assert.equal(db.commands.at(-1), "rollback");
});

test("an eligible import records the exact private regulatory editions and reasons", async () => {
  const held = [
    { sourceId: "GUD-01", edition: instance, codes: ["CURRENT_REGULATORY_EVIDENCE_HELD_OR_CHANGED"] },
  ];
  const limited = { ...receipt, held_regulatory: held, released_article_count: 81, held_article_count: 1 };
  const scopedProof = { ...proof, heldRegulatory: held };
  const result = await execute(testDb({ result: limited }), "dry-run", instance, fingerprint, scopedProof);
  assert.deepEqual(result.heldRegulatory, held);
  assert.equal(result.eligibleArticles, 81);
  const wrongEdition = testDb({
    result: { ...limited, held_regulatory: [{ ...held[0], sourceId: "GUD-02" }] },
  });
  await assert.rejects(
    execute(wrongEdition, "import", instance, fingerprint, scopedProof),
    /IMPORT_RECEIPT_MISMATCH/,
  );
  assert.equal(wrongEdition.commands.at(-1), "rollback");
});

test("governance carry supports dry-run rollback, commit, and idempotent replay", async () => {
  const bundle = { schemaVersion: 1, bundleSha256: "9".repeat(64), ruleCount: 3, salePolicyCount: 1 };
  const govReceipt = {
    bundle_sha256: bundle.bundleSha256,
    rule_count: 3,
    sale_policy_count: 1,
    status: "imported",
  };
  const dryDb = testDb({ result: govReceipt });
  const dry = await execute(dryDb, "dry-run-governance", instance, fingerprint, bundle);
  assert.equal(dry.status, "rolled_back");
  assert.equal(dry.productionWritten, false);
  assert.equal(dryDb.commands.at(-1), "rollback");
  const liveDb = testDb({ result: govReceipt });
  const live = await execute(liveDb, "import-governance", instance, fingerprint, bundle);
  assert.equal(live.status, "imported");
  assert.equal(live.productionWritten, true);
  assert.equal(live.ruleReleases, 3);
  assert.equal(live.salePolicies, 1);
  assert.equal(liveDb.commands.at(-1), "commit");
  const replayDb = testDb({ result: { ...govReceipt, status: "already_imported" } });
  const replay = await execute(replayDb, "import-governance", instance, fingerprint, bundle);
  assert.equal(replay.status, "already_imported");
  assert.equal(replay.productionWritten, false);
  assert.equal(replayDb.commands.at(-1), "commit");
});
