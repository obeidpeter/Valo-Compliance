// Lets the API and the worker connect as valo_service_login outside development
// (docs/architecture/launch-profiles.md, slice 4). Run with the migration's own connection string as
// DATABASE_URL (the schema's owner) and the login's new password in VALO_SERVICE_LOGIN_PASSWORD (from the
// environment's secret store). It enables the login with that password, sent only as a SCRAM-SHA-256
// verifier so the password itself never reaches the server or its logs. With --print-url it prints the
// connection string to store as the API's and the worker's DATABASE_URL: the same database, as the login.
// With --check it changes nothing and prints every way the service login could own or change the schema,
// failing on any.
import { pathToFileURL } from "node:url";
import pg from "pg";
import { runtimeRoleMemberships } from "./role-memberships.mjs";
import { assertLoginPassword, scramVerifier } from "./workspace-login.mjs";

/** The role that holds what the API and the worker use, and owns nothing. */
export const SERVICE_ROLE = "valo_service";
/** The login they connect as: a member of the service role and of nothing else. */
export const SERVICE_LOGIN_ROLE = "valo_service_login";
/** Tables the service role may only read: the inference ledger, written only through its functions
 * (decision 0008), and the database's identity row, written only by the empty-database bootstrap. */
export const SERVICE_READ_ONLY_TABLES = [
  "valo_inference_budget_events",
  "valo_inference_budgets",
  "valo_runtime_identity",
];

// These four catalogue operations belong to the drafter or publisher. Match their exact
// signatures so any future overload gets checked independently.
const catalogueOperatorFunctions = new Set([
  "valo_catalogue_import_target()",
  "valo_stage_catalogue_candidates(jsonb)",
  "valo_import_catalogue_release(jsonb)",
  "valo_promote_regulatory_refresh(text)",
]);

/** The connection string with the login's name and password. */
export function serviceLoginUrl(databaseUrl, password) {
  const url = new URL(databaseUrl);
  url.username = SERVICE_LOGIN_ROLE;
  url.password = password;
  return url.toString();
}

/** Every way the service role or its login could administer the database, own or change the schema, or
 * miss what the API and the worker use; empty when there is none. */
export async function serviceLoginGaps(client) {
  const gaps = [];
  const roles = (
    await client.query(
      `SELECT rolname, rolcanlogin, rolinherit,
        rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication AS administers
      FROM pg_roles WHERE rolname = ANY($1)`,
      [[SERVICE_ROLE, SERVICE_LOGIN_ROLE]],
    )
  ).rows;
  const service = roles.find((r) => r.rolname === SERVICE_ROLE),
    login = roles.find((r) => r.rolname === SERVICE_LOGIN_ROLE);
  if (!service) return [`${SERVICE_ROLE} does not exist`];
  if (!login) return [`${SERVICE_LOGIN_ROLE} does not exist`];
  for (const role of [service, login])
    if (role.administers) gaps.push(`${role.rolname} can bypass row security or administer the database`);
  if (service.rolcanlogin) gaps.push(`${SERVICE_ROLE} can log in itself`);
  if (!login.rolinherit) gaps.push(`${SERVICE_LOGIN_ROLE} does not use ${SERVICE_ROLE}'s privileges`);
  const memberships = await runtimeRoleMemberships(client, [SERVICE_ROLE, SERVICE_LOGIN_ROLE]);
  if (!memberships.some((m) => m.granted === SERVICE_ROLE && m.member === SERVICE_LOGIN_ROLE))
    gaps.push(`${SERVICE_LOGIN_ROLE} is no member of ${SERVICE_ROLE}`);
  for (const m of memberships) {
    if (m.granted === SERVICE_ROLE && m.member === SERVICE_LOGIN_ROLE) {
      if (m.admin_option) gaps.push(`${SERVICE_LOGIN_ROLE} can grant ${SERVICE_ROLE}`);
    } else if (!m.creator_admin_only) gaps.push(`${m.member} is a member of ${m.granted}`);
  }
  // It owns nothing: no schema, table, sequence, view or function, anywhere.
  const owned = (
    await client.query(
      `SELECT nspname AS object FROM pg_namespace WHERE pg_get_userbyid(nspowner) = ANY($1)
      UNION ALL SELECT n.nspname || '.' || c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE pg_get_userbyid(c.relowner) = ANY($1)
      UNION ALL SELECT n.nspname || '.' || p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE pg_get_userbyid(p.proowner) = ANY($1)
      ORDER BY 1`,
      [[SERVICE_ROLE, SERVICE_LOGIN_ROLE]],
    )
  ).rows;
  for (const { object } of owned) gaps.push(`the service login owns ${object}`);
  const [can] = (
    await client.query(
      `SELECT has_schema_privilege($1, 'public', 'CREATE') AS objects,
        has_database_privilege($1, current_database(), 'CREATE') AS schemas`,
      [SERVICE_LOGIN_ROLE],
    )
  ).rows;
  if (can.objects) gaps.push(`${SERVICE_LOGIN_ROLE} can create objects in public`);
  if (can.schemas) gaps.push(`${SERVICE_LOGIN_ROLE} can create schemas`);
  // The rows of every table, which the read-only ones only give to read, and nothing that changes a table.
  const tables = (
    await client.query(
      `SELECT c.relname,
        ${["select", "insert", "update", "delete", "truncate", "references", "trigger"]
          .map((p) => `has_table_privilege($1, c.oid, '${p}') AS "${p}"`)
          .join(", ")}
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p') ORDER BY c.relname`,
      [SERVICE_LOGIN_ROLE],
    )
  ).rows;
  for (const t of tables) {
    const readOnly = SERVICE_READ_ONLY_TABLES.includes(t.relname);
    const held = ["select", "insert", "update", "delete", "truncate", "references", "trigger"].filter(
      (p) => t[p],
    );
    const expected = readOnly ? ["select"] : ["select", "insert", "update", "delete"];
    if (held.join(" ") !== expected.join(" "))
      gaps.push(
        `${t.relname}: ${SERVICE_LOGIN_ROLE} has ${held.join(" ") || "none"}, expected ${expected.join(" ")}`,
      );
  }
  for (const name of SERVICE_READ_ONLY_TABLES)
    if (!tables.some((t) => t.relname === name)) gaps.push(`${name}: no such table to keep read-only`);
  const functions = (
    await client.query(
      `SELECT p.proname, p.proname || '(' || oidvectortypes(p.proargtypes) || ')' AS signature,
        has_function_privilege($1, p.oid, 'EXECUTE') AS callable
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' ORDER BY 1`,
      [SERVICE_LOGIN_ROLE],
    )
  ).rows;
  for (const { proname, signature, callable } of functions) {
    if (catalogueOperatorFunctions.has(signature)) {
      if (callable) gaps.push(`${signature}: ${SERVICE_LOGIN_ROLE} can call an operator-only function`);
    } else if (!callable) gaps.push(`${proname}: ${SERVICE_LOGIN_ROLE} cannot call it`);
  }
  // PostgreSQL may test the conditions of a WHERE in any order, and has_sequence_privilege fails on any
  // relation that is not a sequence, so the CASE asks it only of sequences.
  const sequences = (
    await client.query(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE CASE WHEN n.nspname = 'public' AND c.relkind = 'S'
        THEN NOT has_sequence_privilege($1, c.oid, 'USAGE') ELSE false END ORDER BY 1`,
      [SERVICE_LOGIN_ROLE],
    )
  ).rows;
  for (const { relname } of sequences) gaps.push(`${relname}: ${SERVICE_LOGIN_ROLE} cannot use it`);
  return gaps.sort();
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw Error("DATABASE_URL must be the migration's own connection string");
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    if (process.argv.includes("--check")) {
      const gaps = await serviceLoginGaps(client);
      for (const gap of gaps) console.error(gap);
      console.log(gaps.length ? `${gaps.length} gap(s)` : "no gaps");
      process.exitCode = gaps.length ? 1 : 0;
      return;
    }
    const password = process.env.VALO_SERVICE_LOGIN_PASSWORD;
    assertLoginPassword("VALO_SERVICE_LOGIN_PASSWORD", password, databaseUrl);
    const { rows } = await client.query(
      "SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS sql",
      [SERVICE_LOGIN_ROLE, scramVerifier(password)],
    );
    await client.query(rows[0].sql);
    if (process.argv.includes("--print-url")) console.log(serviceLoginUrl(databaseUrl, password));
    else
      console.error(
        `${SERVICE_LOGIN_ROLE} can log in; store its connection string as the API's and the worker's DATABASE_URL.`,
      );
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
