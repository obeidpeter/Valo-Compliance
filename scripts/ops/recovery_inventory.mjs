// What a recovery bundle records of its database, and what a restored database is compared with
// (recovery_rebuild.mjs): the schema, grants, row-level security and roles, and each table's row count
// and digest. Read-only queries only.
export const ident = (x) => '"' + x.replaceAll('"', '""') + '"';
// The catalog queries the capture records and the rebuild compares, so both run the same text: the
// tables a capture counts and digests, the roles, and which role is granted to which.
export const TABLES =
  "SELECT n.nspname AS schema,c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN('public','valo_jobs','drizzle') AND c.relkind IN('r','p') ORDER BY n.nspname,c.relname";
export const ROLES =
  "SELECT rolname,rolinherit,rolsuper,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls FROM pg_roles WHERE rolname NOT LIKE 'pg_%' ORDER BY rolname";
export const MEMBERSHIPS =
  "SELECT r.rolname AS role,m.rolname AS member,a.admin_option FROM pg_auth_members a JOIN pg_roles r ON r.oid=a.roleid JOIN pg_roles m ON m.oid=a.member WHERE r.rolname NOT LIKE 'pg_%' AND m.rolname NOT LIKE 'pg_%' ORDER BY r.rolname,m.rolname";
export async function snapshot(c, ownerNames) {
  const sql = {
    columns: `SELECT table_name,column_name,ordinal_position,data_type,udt_name,is_nullable,column_default,is_identity,is_generated FROM information_schema.columns WHERE table_schema='public' ORDER BY table_name,ordinal_position`,
    constraints: `SELECT c.relname,k.conname,k.contype,pg_get_constraintdef(k.oid,true) AS definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname,k.conname`,
    indexes: `SELECT tablename,indexname,indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY tablename,indexname`,
    triggers: `SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true) AS definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal ORDER BY c.relname,t.tgname`,
    functions: `SELECT p.proname,pg_get_function_identity_arguments(p.oid) AS arguments,pg_get_functiondef(p.oid) AS definition FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prokind='f' ORDER BY p.proname,arguments`,
    grants: `SELECT grantee,table_name,privilege_type,is_grantable FROM information_schema.role_table_grants WHERE table_schema='public' ORDER BY grantee,table_name,privilege_type`,
    columnGrants: `SELECT grantee,table_name,column_name,privilege_type FROM information_schema.role_column_grants WHERE table_schema='public' ORDER BY grantee,table_name,column_name,privilege_type`,
    roles: `SELECT rolname,rolsuper,rolinherit,rolcreaterole,rolcreatedb,rolcanlogin,rolbypassrls FROM pg_roles WHERE rolname LIKE 'valo_content_%' ORDER BY rolname`,
    relations: `SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' ORDER BY c.relname`,
    // The row-level security that keeps each workspace to its own rows.
    policies: `SELECT tablename,policyname,permissive,roles::text[] AS roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' ORDER BY tablename,policyname`,
  };
  const result = {};
  for (const [key, q] of Object.entries(sql)) result[key] = (await c.query(q)).rows;
  for (const key of ["grants", "columnGrants"])
    result[key] = result[key]
      .map((r) => ({ ...r, grantee: ownerNames.includes(r.grantee) ? "$OWNER" : r.grantee }))
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return result;
}
export async function rows(c, tables) {
  const result = {};
  for (const { schema, name } of tables) {
    result[schema + "." + name] = (
      await c.query(
        `SELECT count(*)::text AS count,md5(COALESCE(string_agg(md5(to_jsonb(t)::text),'' ORDER BY md5(to_jsonb(t)::text)),'')) AS digest FROM ${ident(schema)}.${ident(name)} t`,
      )
    ).rows[0];
  }
  return result;
}
