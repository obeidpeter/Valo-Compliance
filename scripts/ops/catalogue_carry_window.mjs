/** Run the approved import using short-lived, non-overlapping drafter and publisher credentials. */
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { assertVerifiedTransport, execute, verifiedDatabaseUrl } from "./catalogue_carry_target.mjs";

const roles = ["valo_drafter_login", "valo_publisher_login"];
const primaryHostDigest = "5508e29f15aaa7d243cb81defc49552d5d2440d88d36d564ad3679a5163cf827";
const hex64 = /^[a-f0-9]{64}$/;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
function check(value, reason) {
  if (!value) throw new Error(reason);
}

export function requiresNeonPassword(connectionString, requested) {
  if (requested === undefined) return false;
  const host = new URL(connectionString).hostname;
  check(
    requested === "1" && createHash("sha256").update(host).digest("hex") === primaryHostDigest,
    "NEON_PASSWORD_REQUIRES_PINNED_PRIMARY",
  );
  return true;
}

// Existing release operators import this name when checking the pinned database.
export { requiresNeonPassword as useNeonPassword };

// node-postgres selects PLUS when enabled and the server offers it. For a connection that
// explicitly requires binding, verify the selected mechanism before issuing any SQL.
export async function connectWindowClient(Client, connectionString, applicationName) {
  const binding = new URL(connectionString).searchParams.get("channel_binding");
  const db = new Client({
    connectionString,
    application_name: applicationName,
    connectionTimeoutMillis: 15000,
    enableChannelBinding: binding === "prefer" || binding === "require",
  });
  let usedPlus = false;
  if (binding === "require")
    db.connection.once("authenticationSASLContinue", () => {
      usedPlus = db.saslSession?.mechanism === "SCRAM-SHA-256-PLUS";
    });
  await db.connect();
  try {
    assertVerifiedTransport(db);
    check(binding !== "require" || usedPlus, "DATABASE_CHANNEL_BINDING_REQUIRED");
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}

export async function prepareNeonPassword(owner) {
  assertVerifiedTransport(owner);
  // The verified owner receives a result over TLS. No client SQL text or bind parameter
  // contains a password, even with statement and bind logging enabled.
  await owner.query(`create function pg_temp.valo_open_catalogue_login(target_role text, deadline timestamptz)
      returns text language plpgsql security invoker set search_path=pg_catalog,pg_temp as $function$
      declare new_secret text;
      begin
        if target_role not in ('valo_drafter_login','valo_publisher_login')
          or deadline <= clock_timestamp() or deadline > clock_timestamp()+interval '10 minutes'
          or target_role is null or deadline is null then
          raise exception 'NEON_PASSWORD_WINDOW_ARGUMENTS';
        end if;
        new_secret := 'vA7_' || replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
        begin
          execute format('alter role %I login password %L valid until %L',target_role,new_secret,deadline);
        exception when others then
          raise exception using errcode=sqlstate, message='NEON_NATIVE_ROLE_ACTIVATION_FAILED';
        end;
        return new_secret;
      end $function$`);
}

async function roleState(owner, name) {
  check(roles.includes(name), "UNEXPECTED_IMPORT_LOGIN");
  const result = await owner.query(
    `select rolcanlogin as enabled, rolvaliduntil::text as until,
      not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication) as restricted,
      (select count(*)::integer from pg_stat_activity a where a.usename=r.rolname) as sessions
    from pg_roles r where rolname=$1`,
    [name],
  );
  check(result.rows.length === 1 && result.rows[0].restricted, "UNSAFE_IMPORT_ROLE");
  return result.rows[0];
}

export async function closeWindow(owner, name, until) {
  const current = await roleState(owner, name);
  if (!current.enabled) return;
  // Another operator's credentials must never be changed. Compare timestamps at the database.
  const match = await owner.query("select $1::timestamptz=$2::timestamptz as ok", [current.until, until]);
  check(match.rows[0].ok, "IMPORT_ROLE_CHANGED_BY_ANOTHER_OPERATOR");
  const close = await owner.query(
    "select format('ALTER ROLE %I NOLOGIN PASSWORD NULL VALID UNTIL ''infinity''',$1::text) as sql",
    [name],
  );
  await owner.query(close.rows[0].sql);
  check(!(await roleState(owner, name)).enabled, "IMPORT_ROLE_CLEANUP_INCOMPLETE");
}

export async function inWindow(owner, name, journal, verifier, action, neonPassword = false) {
  const initial = await roleState(owner, name);
  check(!initial.enabled && initial.sessions === 0, "IMPORT_ROLE_ALREADY_IN_USE");
  const expires = await owner.query(
    "select date_trunc('milliseconds',clock_timestamp())+interval '10 minutes' as expires_at",
  );
  const until = expires.rows[0].expires_at.toISOString();
  // Persist only the cleanup identity before opening the role. It contains no password or verifier.
  await journal.save({ name, until });
  try {
    let password;
    if (neonPassword) {
      const opened = await owner.query(
        "select pg_temp.valo_open_catalogue_login($1::text,$2::timestamptz) as credential",
        [name, until],
      );
      password = opened.rows[0]?.credential;
      check(
        typeof password === "string" && /^vA7_[0-9a-f]{64}$/.test(password),
        "TEMPORARY_CREDENTIAL_MISSING",
      );
    } else {
      password = randomBytes(32).toString("base64url");
      const prepared = await owner.query(
        "select format('ALTER ROLE %I LOGIN PASSWORD %L VALID UNTIL %L',$1::text,$2::text,$3::text) as sql",
        [name, verifier(password), until],
      );
      await owner.query(prepared.rows[0].sql);
    }
    return await action(password);
  } finally {
    // Leave the journal available for explicit recovery if checking or cleanup loses its connection.
    await closeWindow(owner, name, until);
    await journal.clear();
  }
}

async function pinOwner(owner, instance, storage, payload) {
  assertVerifiedTransport(owner);
  const { rows } = await owner.query(`select environment,instance_id,storage_fingerprint,
      not pg_is_in_recovery() as primary,
      pg_has_role(session_user,case when n.nspowner='pg_database_owner'::regrole then d.datdba else n.nspowner end,'MEMBER')
        and has_schema_privilege(session_user,n.oid,'CREATE') and has_schema_privilege(session_user,n.oid,'USAGE') as schema_owner
    from public.valo_runtime_identity cross join pg_database d cross join pg_namespace n
    where singleton and d.datname=current_database() and n.nspname='public'`);
  check(
    rows.length === 1 &&
      rows[0].environment === "production-rehearsal" &&
      rows[0].instance_id === instance &&
      rows[0].storage_fingerprint === storage &&
      rows[0].primary &&
      rows[0].schema_owner,
    "IMPORT_OWNER_TARGET_OR_TLS_MISMATCH",
  );
  const lock = await owner.query(
    "select pg_try_advisory_lock(hashtextextended('valo-catalogue-temporary-role-window',0)) as held",
  );
  check(lock.rows[0].held, "IMPORT_OPERATOR_ALREADY_RUNNING");
  if (payload) {
    const match = await owner.query(
      `select count(*)::integer as count from valo_catalogue_promotion.authorizations
      where package_sha256=$1 and inventory_sha256=$2 and evidence_sha256=$3 and instance_id=$4::uuid and storage_sha256=$5
      and assets_verified_at<=clock_timestamp() and expires_at>clock_timestamp()`,
      [payload.packageSha256, payload.inventorySha256, payload.sourceEvidenceSha256, instance, storage],
    );
    check(match.rows[0].count === 1, "SOURCE_ASSETS_AND_BATCH_AUTHORIZATION_REQUIRED");
  }
}

function privateJournal(file, instance, storage) {
  return {
    save: (role) =>
      writeFile(file, JSON.stringify({ instance, storage, ...role }), { mode: 0o600, flag: "wx" }),
    clear: () => unlink(file),
    async pending() {
      try {
        const record = JSON.parse(await readFile(file, "utf8"));
        check(
          record.instance === instance &&
            record.storage === storage &&
            roles.includes(record.name) &&
            Number.isFinite(Date.parse(record.until)),
          "IMPORT_JOURNAL_TARGET_MISMATCH",
        );
        return record;
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },
  };
}

async function main() {
  const [action, instance, storage] = process.argv.slice(2);
  check(
    ["import-window", "cleanup-window"].includes(action) && uuid.test(instance) && hex64.test(storage),
    "INVALID_WINDOW_ACTION_OR_TARGET",
  );
  const configuredUrl = process.env.VALO_CATALOGUE_OPERATOR_DATABASE_URL;
  check(configuredUrl, "DEDICATED_OPERATOR_URL_REQUIRED");
  const connectionString = verifiedDatabaseUrl(configuredUrl);
  const neonPassword = requiresNeonPassword(
    connectionString,
    process.env.VALO_CATALOGUE_NEON_NATIVE_PASSWORD,
  );
  const { Client } = createRequire(new URL("../../lib/db/package.json", import.meta.url))("pg");
  const { scramVerifier } = await import("../../lib/db/scripts/workspace-login.mjs");
  const dir = join(homedir(), ".local", "state", "valo-catalogue-import");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const journal = privateJournal(join(dir, instance + "-active-window.json"), instance, storage);
  let stop = false;
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => {
      stop = true;
    });
  let payload;
  if (action === "import-window") {
    const chunks = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      length += chunk.length;
      check(length <= 64 * 1024 * 1024, "IMPORT_PAYLOAD_SIZE");
      chunks.push(chunk);
    }
    payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  const owner = await connectWindowClient(Client, connectionString, "valo_catalogue_operator_window");
  try {
    assertVerifiedTransport(owner);
    await owner.query("set statement_timeout='30s'");
    await pinOwner(owner, instance, storage, payload);
    const active = await journal.pending();
    if (action === "cleanup-window") {
      if (active) {
        await closeWindow(owner, active.name, active.until);
        await journal.clear();
      }
      console.log(
        JSON.stringify({ action, status: active ? "temporary_role_closed" : "no_recorded_window" }),
      );
      return;
    }
    check(!active, "RECOVER_PREVIOUS_ROLE_WINDOW_FIRST");
    for (const name of roles) {
      const r = await roleState(owner, name);
      check(!r.enabled && r.sessions === 0, "IMPORT_ROLE_ALREADY_IN_USE");
    }
    if (neonPassword) await prepareNeonPassword(owner);
    let receipt;
    for (const name of roles) {
      check(!stop, "IMPORT_INTERRUPTED");
      await inWindow(
        owner,
        name,
        journal,
        scramVerifier,
        async (password) => {
          const target = new URL(connectionString);
          target.username = name;
          target.password = password;
          const db = await connectWindowClient(Client, target.toString(), "valo_catalogue_bounded_role");
          try {
            const work =
              name === "valo_drafter_login"
                ? ["rehearse-reviewed", "stage-reviewed"]
                : ["target-preflight", "dry-run", "import", "import"];
            for (const step of work) {
              check(!stop, "IMPORT_INTERRUPTED");
              const verified = await execute(db, step, instance, storage, payload);
              if (step === "import") {
                if (receipt) check(verified.status === "already_imported", "IMPORT_RETRY_DID_NOT_VERIFY");
                else receipt = verified;
              }
            }
          } finally {
            await db.end();
          }
        },
        neonPassword,
      );
    }
    for (const name of roles)
      check(!(await roleState(owner, name)).enabled, "IMPORT_ROLE_CLEANUP_INCOMPLETE");
    console.log(JSON.stringify({ ...receipt, temporaryRolesClosed: true, idempotentReadback: true }));
  } finally {
    await owner.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const message =
      typeof error.message === "string" && /^[A-Z_]{3,70}$/.test(error.message)
        ? error.message
        : "CATALOGUE_WINDOW_ERROR";
    console.error(
      JSON.stringify({
        error: message,
        sqlState: /^[A-Z0-9]{5}$/.test(error.code ?? "") ? error.code : undefined,
      }),
    );
    process.exitCode = 1;
  });
}
