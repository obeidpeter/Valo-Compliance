/** Called by catalogue_carry.py. The SQL publisher owns the guarded import and idempotence. */
import { createRequire } from "node:module";
import { checkServerIdentity } from "node:tls";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const publisher = {
  login: "valo_publisher_login",
  routine: "public.valo_import_catalogue_release(jsonb)",
  urlEnv: "VALO_CATALOGUE_IMPORT_DATABASE_URL",
  otherRole: "valo_drafter_login",
};
const governancePublisher = {
  login: "valo_publisher_login",
  routine: "valo_catalogue_promotion.import_governance_carry(jsonb)",
  urlEnv: "VALO_CATALOGUE_IMPORT_DATABASE_URL",
  otherRole: "valo_drafter_login",
};
const drafter = {
  login: "valo_drafter_login",
  routine: "public.valo_stage_catalogue_candidates(jsonb)",
  urlEnv: "VALO_CATALOGUE_DRAFTER_DATABASE_URL",
  otherRole: "valo_publisher_login",
};
const hash = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function requireCheck(check, message) {
  if (!check) throw new Error(message);
}

/** TLS can terminate at Replit's PostgreSQL proxy. Verify the socket the client actually uses. */
export function verifiedDatabaseUrl(value, env = process.env) {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED === "0") throw new Error("VERIFIED_DATABASE_TLS_REQUIRED");
  const url = new URL(value);
  requireCheck(
    ["postgres:", "postgresql:"].includes(url.protocol) &&
      url.hostname &&
      (!url.searchParams.has("host") || url.searchParams.get("host") === url.hostname) &&
      !["disable", "no-verify"].includes(url.searchParams.get("sslmode")) &&
      !["0", "false", "no-verify"].includes(url.searchParams.get("ssl")),
    "VERIFIED_DATABASE_TLS_REQUIRED",
  );
  // This is also verified before any SQL. pg accepts Replit's usual 'require' DSN, but this
  // operator always requires a trusted certificate for the server named in its connection.
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

export function assertVerifiedTransport(db) {
  const parameters = db.connectionParameters;
  const socket = db.connection?.stream;
  requireCheck(
    parameters?.ssl &&
      parameters.ssl.rejectUnauthorized !== false &&
      typeof parameters.host === "string" &&
      parameters.host &&
      socket?.encrypted === true &&
      socket.authorized === true &&
      !socket.authorizationError &&
      typeof socket.getPeerCertificate === "function",
    "VERIFIED_DATABASE_TLS_REQUIRED",
  );
  const peer = socket.getPeerCertificate();
  requireCheck(
    peer && Object.keys(peer).length && !checkServerIdentity(parameters.host, peer),
    "DATABASE_CERTIFICATE_HOSTNAME_MISMATCH",
  );
}

export async function inspectTarget(db, instance, storageHash, binding = publisher) {
  assertVerifiedTransport(db);
  requireCheck(uuid.test(instance) && hash.test(storageHash), "PRODUCTION_TARGET_PIN");
  const { rows: roles } = await db.query(`
    select session_user as login, current_user as actor, not pg_is_in_recovery() as primary,
      not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) as restricted,
      not pg_has_role(session_user,d.datdba,'MEMBER') as nonowning_database,
      not exists(select from pg_namespace n where n.nspname='public'
        and pg_has_role(session_user,case when n.nspowner='pg_database_owner'::regrole then d.datdba else n.nspowner end,'MEMBER')) as nonowning_schema,
      not exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
        where n.nspname='public' and c.relkind in ('r','p') and pg_has_role(session_user,
          case when c.relowner='pg_database_owner'::regrole then d.datdba else c.relowner end,'MEMBER'))
        as nonowning_tables
    from pg_roles r cross join pg_database d where r.rolname=session_user and d.datname=current_database()`);
  const role = roles[0];
  requireCheck(
    roles.length === 1 &&
      role.login === binding.login &&
      role.actor === binding.login &&
      role.primary &&
      role.restricted &&
      role.nonowning_database &&
      role.nonowning_schema &&
      role.nonowning_tables,
    "PRODUCTION_PUBLISHER_CONNECTION",
  );
  const { rows } = await db.query("select * from public.valo_catalogue_import_target()");
  requireCheck(
    rows.length === 1 &&
      rows[0].environment === "production-rehearsal" &&
      rows[0].instance_id === instance &&
      rows[0].storage_fingerprint === storageHash,
    "PRODUCTION_TARGET_MISMATCH",
  );
  const { rows: procs } = await db.query(
    `
    select p.prosecdef,
      has_function_privilege(session_user,p.oid,'EXECUTE') as publisher_can_call,
      not exists (select from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where a.grantee=0 and a.privilege_type='EXECUTE') as denied_public,
      not exists (select from pg_roles r where r.rolname in ('valo_service','valo_service_login',
        'valo_workspace_login','valo_workspace_scope','valo_content_reviewer_dev',$2)
        and has_function_privilege(r.oid,p.oid,'EXECUTE')) as denied_other_logins
    from pg_proc p where p.oid=to_regprocedure($1)`,
    [binding.routine, binding.otherRole],
  );
  requireCheck(
    procs.length === 1 &&
      procs[0].prosecdef &&
      procs[0].publisher_can_call &&
      procs[0].denied_public &&
      procs[0].denied_other_logins,
    "PRODUCTION_CARRY_ROUTINE_OR_PERMISSIONS",
  );
}

export async function execute(db, action, instance, storageHash, payload) {
  assertVerifiedTransport(db);
  const staging = ["stage-reviewed", "rehearse-reviewed"].includes(action);
  const governance = ["dry-run-governance", "import-governance"].includes(action);
  requireCheck(staging || governance || ["target-preflight", "dry-run", "import"].includes(action), "ACTION");
  await db.query(
    action === "target-preflight"
      ? "begin isolation level repeatable read read only"
      : "begin isolation level serializable",
  );
  try {
    await db.query("set local lock_timeout='15s'");
    await db.query("set local statement_timeout='120s'");
    await inspectTarget(
      db,
      instance,
      storageHash,
      staging ? drafter : governance ? governancePublisher : publisher,
    );
    if (action === "target-preflight") {
      await db.query("rollback");
      return { action, status: "target_ready", productionWritten: false };
    }
    const release = { ...payload, expectedInstanceId: instance, expectedStorageSha256: storageHash };
    if (governance) {
      const { rows } = await db.query(
        "select * from valo_catalogue_promotion.import_governance_carry($1::jsonb)",
        [release],
      );
      requireCheck(rows.length === 1, "IMPORT_RECEIPT_MISSING");
      const receipt = rows[0];
      requireCheck(
        receipt.bundle_sha256 === payload.bundleSha256 &&
          receipt.rule_count === payload.ruleCount &&
          receipt.sale_policy_count === payload.salePolicyCount &&
          ["imported", "already_imported"].includes(receipt.status),
        "IMPORT_RECEIPT_MISMATCH",
      );
      await db.query(action === "import-governance" ? "commit" : "rollback");
      return {
        action,
        status: action === "dry-run-governance" ? "rolled_back" : receipt.status,
        bundleSha256: receipt.bundle_sha256,
        ruleReleases: receipt.rule_count,
        salePolicies: receipt.sale_policy_count,
        productionWritten: action === "import-governance" && receipt.status === "imported",
      };
    }
    if (staging) {
      const staged = await db.query("select public.valo_stage_catalogue_candidates($1::jsonb) as count", [
        release,
      ]);
      requireCheck(staged.rows.length === 1 && staged.rows[0].count === 2, "REVIEWED_STAGING_RECEIPT");
      await db.query(action === "stage-reviewed" ? "commit" : "rollback");
      return {
        action,
        status: action === "stage-reviewed" ? "private_candidates_ready" : "rolled_back",
        checkedCandidates: 2,
        packageSha256: payload.packageSha256,
        sourceEvidenceSha256: payload.sourceEvidenceSha256,
      };
    }
    const { rows } = await db.query("select * from public.valo_import_catalogue_release($1::jsonb)", [
      release,
    ]);
    requireCheck(rows.length === 1, "IMPORT_RECEIPT_MISSING");
    const receipt = rows[0];
    const held = payload.heldRegulatory;
    requireCheck(
      Array.isArray(held) &&
        isDeepStrictEqual(receipt.held_regulatory, held) &&
        receipt.released_article_count === 82 - held.length &&
        receipt.held_article_count === held.length &&
        receipt.released_template_count === 40 &&
        receipt.package_sha256 === payload.packageSha256 &&
        receipt.source_evidence_sha256 === payload.sourceEvidenceSha256 &&
        receipt.article_count === 82 &&
        receipt.template_count === 40 &&
        ["imported", "already_imported"].includes(receipt.status),
      "IMPORT_RECEIPT_MISMATCH",
    );
    await db.query(action === "import" ? "commit" : "rollback");
    return {
      action,
      status: action === "dry-run" ? "rolled_back" : receipt.status,
      packageSha256: receipt.package_sha256,
      sourceEvidenceSha256: receipt.source_evidence_sha256,
      articles: receipt.article_count,
      templates: receipt.template_count,
      eligibleArticles: receipt.released_article_count,
      eligibleTemplates: receipt.released_template_count,
      privateRegulatoryDrafts: receipt.held_article_count,
      heldRegulatory: receipt.held_regulatory,
      productionWritten: action === "import" && receipt.status === "imported",
    };
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}

async function main() {
  const [action, instance, storageHash] = process.argv.slice(2);
  const binding = ["stage-reviewed", "rehearse-reviewed"].includes(action) ? drafter : publisher;
  const url = process.env[binding.urlEnv];
  requireCheck(url && new URL(url).username === binding.login, "DEDICATED_CATALOGUE_CONNECTION_REQUIRED");
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    requireCheck(length <= 64 * 1024 * 1024, "IMPORT_PAYLOAD_SIZE");
    chunks.push(chunk);
  }
  const payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const require = createRequire(new URL("../../lib/db/package.json", import.meta.url));
  const { Client } = require("pg");
  const db = new Client({
    connectionString: verifiedDatabaseUrl(url),
    application_name: "valo_prelaunch_catalogue_carry",
    connectionTimeoutMillis: 15_000,
  });
  await db.connect();
  try {
    console.log(JSON.stringify(await execute(db, action, instance, storageHash, payload)));
  } finally {
    await db.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    // PostgreSQL can include complete row contents in an error. Only emit fixed reason codes or SQLSTATE.
    const message =
      typeof error.message === "string" && /^[A-Z_]{3,60}$/.test(error.message)
        ? error.message
        : "CATALOGUE_TARGET_ERROR";
    const sqlState =
      typeof error.code === "string" && /^[A-Z0-9]{5}$/.test(error.code) ? error.code : undefined;
    console.error(JSON.stringify({ error: message, sqlState }));
    process.exitCode = 1;
  });
}
