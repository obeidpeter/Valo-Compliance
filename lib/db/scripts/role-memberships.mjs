/** Direct grants involving the runtime roles. On PostgreSQL 16 a non-superuser creator is granted
 * ADMIN without INHERIT or SET by the bootstrap superuser. Only accept that reverse membership
 * for the authenticated owner of this database, its public schema, migration ledger and tables. */
export async function runtimeRoleMemberships(client, grantedRoles, memberRoles = grantedRoles) {
  const result = await client.query(
    `SELECT r.rolname AS granted, s.rolname AS member, m.admin_option,
      coalesce((to_jsonb(m)->>'set_option')::boolean, true) AS may_set,
      coalesce((to_jsonb(m)->>'inherit_option')::boolean, s.rolinherit) AS inherits,
      (m.admin_option AND (to_jsonb(m)->>'inherit_option')::boolean IS FALSE
       AND (to_jsonb(m)->>'set_option')::boolean IS FALSE AND grantor.rolsuper
       AND s.rolname = session_user AND s.rolname = current_user AND s.rolcreaterole
       AND s.oid = (SELECT datdba FROM pg_database WHERE datname = current_database())
       AND EXISTS (SELECT 1 FROM pg_namespace n WHERE n.nspname = 'public'
         AND (n.nspowner = s.oid OR pg_get_userbyid(n.nspowner) = 'pg_database_owner'))
       AND EXISTS (SELECT 1 FROM pg_class c WHERE c.oid = to_regclass('drizzle.__drizzle_migrations')
         AND c.relowner = s.oid)
       AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace
         AND c.relkind IN ('r', 'p') AND c.relowner <> s.oid)) AS creator_admin_only
    FROM pg_auth_members m
    JOIN pg_roles r ON r.oid = m.roleid JOIN pg_roles s ON s.oid = m.member
    JOIN pg_roles grantor ON grantor.oid = m.grantor
    WHERE r.rolname = ANY($1) OR s.rolname = ANY($2)`,
    [grantedRoles, memberRoles],
  );
  return result.rows;
}
