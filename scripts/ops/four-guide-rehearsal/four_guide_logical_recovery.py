"""Private, verified logical recovery for the four-guide update. Source operations are read-only."""
from datetime import datetime, timedelta, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import stat
import subprocess
import tempfile

ARCHIVE = "production-before-141.dump"
ROLES = "restore-roles.json"
RECEIPT = "recovery.json"
FORMAT = "valo-verified-private-logical-recovery-v1"
SCHEMAS = "('public','drizzle','valo_jobs','valo_catalogue_promotion')"
GUIDES = ["GUD-01","GUD-03","GUD-05","GUD-08"]


class RecoveryError(Exception):
    pass


def need(value, reason):
    if not value:
        raise RecoveryError(reason)


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",",":"), ensure_ascii=True)+"\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_hash(path):
    sha = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024*1024), b""):
            sha.update(chunk)
    return sha.hexdigest()


def ident(value):
    need(isinstance(value,str) and value and "\x00" not in value, "INVALID_SQL_IDENTIFIER")
    return '"' + value.replace('"','""') + '"'


def literal(value):
    return "'" + value.replace("'","''") + "'"


def utc_now():
    return datetime.now(timezone.utc)


def private(path, directory=False):
    st=path.lstat()
    need(path.resolve()==path.absolute() and (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode)),
         "PRIVATE_RECOVERY_PATH_REQUIRED")
    if os.name=="posix":
        need(st.st_uid==os.getuid() and (st.st_mode & 0o077)==0, "PRIVATE_RECOVERY_OWNER_OR_MODE")


def write_private(path,data):
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())


def tools_for(base,root,env,server_version):
    server_major=server_version//10000
    server_minor=server_version%10000
    names=("psql","pg_dump","pg_restore","pg_ctl","initdb")
    search=env.get("PATH",env.get("Path",os.defpath))
    primary=shutil.which("pg_dump",path=search)
    dirs=[Path(primary).parent] if primary else []
    if os.name=="posix" and Path("/nix/store").is_dir():
        dirs.extend(path for path in sorted(Path("/nix/store").glob("*-postgresql-*/bin")) if path not in dirs)
    choices=[]
    for directory in dirs:
        binaries={name:shutil.which(name,path=str(directory)) for name in names}
        if not all(binaries.values()):
            continue
        version=base.invoke("RECOVERY_TOOLS_VERSION",[binaries["pg_dump"],"--version"],env,root)
        major=re.search(rb"PostgreSQL\) (\d+)\.(\d+)",version)
        if major and int(major[1])>=server_major:
            choices.append(((int(major[1]),abs(int(major[2])-server_minor),-int(major[2])),binaries))
            if int(major[1])==server_major and int(major[2])==server_minor:
                break
    need(choices,"COMPATIBLE_LOCAL_POSTGRES_TOOLCHAIN_REQUIRED")
    return min(choices,key=lambda entry:entry[0])[1]


# PostgreSQL permits provider reloptions on attributes. Retain the original option map and raw archive.
# Stock PostgreSQL cannot recognise Neon pg_attver. Compare all portable attributes on both clusters.
OPTIONS = "provider-column-options.json"
OPTION_QUERY = """select coalesce(jsonb_agg(jsonb_build_array(n.nspname,c.relname,a.attname,o)
 order by n.nspname collate "C",c.relname collate "C",a.attname collate "C",o collate "C"),'[]')
 from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
 cross join lateral unnest(a.attoptions) o where a.attnum>0 and not a.attisdropped
 and split_part(o,'=',1)='pg_attver' and n.nspname in """+SCHEMAS
IDENTIFIER=r'(?:[A-Za-z_][A-Za-z0-9_$]*|"(?:[^"]|"")+")'
ATTR_SET=re.compile(r'^(ALTER\s+TABLE\s+(?:ONLY\s+)?('+IDENTIFIER+r')\.('+IDENTIFIER+
     r')\s+ALTER\s+COLUMN\s+('+IDENTIFIER+r')\s+SET\s*\()(.+)(\)\s*;)$',re.IGNORECASE|re.DOTALL)
DOLLAR=re.compile(r'\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$')


def identifier(token):
    return token[1:-1].replace('""','"') if token.startswith('"') else token.lower()


def quoted_end(text,i,char,escape=False):
    j=i+1
    while j<len(text):
        if escape and text[j]=="\\":
            j+=2
            continue
        if text[j]==char:
            if j+1<len(text) and text[j+1]==char:
                j+=2
                continue
            return j+1
        j+=1
    raise RecoveryError("INVALID_SCHEMA_QUOTING")


def sql_statements(text):
    """Yield only real statement spans. Comments, COPY-free pre-data and quoted bodies retain original bytes."""
    pos=0
    start=None
    while pos<len(text):
        ch=text[pos]
        if ch.isspace():
            pos+=1
            continue
        if text.startswith("--",pos) or (ch=="\\" and start is None):
            j=text.find("\n",pos)
            pos=len(text) if j<0 else j+1
            continue
        if text.startswith("/*",pos):
            depth=1
            pos+=2
            while depth:
                opening=text.find("/*",pos)
                closing=text.find("*/",pos)
                need(closing>=0,"INVALID_SCHEMA_BLOCK_COMMENT")
                if 0<=opening<closing:
                    depth+=1;pos=opening+2
                else:
                    depth-=1;pos=closing+2
            continue
        if start is None:
            start=pos
        if ch in ("'",'"'):
            escape=ch=="'" and pos and text[pos-1] in "Ee" and (pos==1 or not (text[pos-2].isalnum() or text[pos-2]=="_"))
            pos=quoted_end(text,pos,ch,escape)
            continue
        if ch=="$":
            tag=DOLLAR.match(text,pos)
            if tag:
                j=text.find(tag[0],tag.end())
                need(j>=0,"UNTERMINATED_SCHEMA_FUNCTION")
                pos=j+len(tag[0])
                continue
        if ch==";":
            yield start,pos+1
            start=None
        pos+=1


def split_options(value):
    """Split comma-delimited stored options without breaking a quoted option value."""
    start=pos=0
    parts=[]
    while pos<len(value):
        ch=value[pos]
        if ch in ("'",'"'):
            pos=quoted_end(value,pos,ch)
        elif ch==",":
            parts.append(value[start:pos]);pos+=1;start=pos
        else:
            pos+=1
    parts.append(value[start:])
    return parts


def adapt_schema(text,options):
    expected={}
    for row in options:
        need(len(row)==4 and isinstance(row[3],str) and row[3].startswith("pg_attver="),"INVALID_PROVIDER_OPTION_MAP")
        key=tuple(row[:3])
        val=row[3].split("=",1)[1]
        need(key not in expected and re.fullmatch(r'[0-9]{1,64}',val),"AMBIGUOUS_PROVIDER_OPTION_MAP")
        expected[key]=val
    seen=set()
    changes=[]
    for start,end in sql_statements(text):
        statement=text[start:end]
        match=ATTR_SET.fullmatch(statement)
        if not match:
            continue
        key=tuple(identifier(v) for v in match.group(2,3,4))
        parts=split_options(match[5])
        retained=[]
        for part in parts:
            opt=re.fullmatch(r'\s*('+IDENTIFIER+r')\s*=\s*(.+?)\s*',part,re.DOTALL)
            if opt is None or identifier(opt[1])!="pg_attver":
                retained.append(part)
                continue
            value=opt[2]
            if len(value)>=2 and value[0]==value[-1]=="'":
                value=value[1:-1].replace("''","'")
            need(key in expected and key not in seen and value==expected[key],"PROVIDER_COLUMN_OPTION_BINDING_MISMATCH")
            seen.add(key)
        if len(retained)!=len(parts):
            changes.append((start,end,match[1]+",".join(retained)+match[6] if retained else ""))
    need(seen==expected.keys(),"PROVIDER_COLUMN_OPTION_COVERAGE_MISMATCH")
    chunks=[]
    tail=0
    for a,b,replacement in changes:
        chunks.extend((text[tail:a],replacement));tail=b
    chunks.append(text[tail:])
    return "".join(chunks),len(seen)


def restore_provider_predata(base,root,temp,tools,archive,pg,options):
    # Export schema alone. No COPY records, files or purchase data pass through the SQL transformer.
    original=temp/"pre-data.original.sql"
    effective=temp/"pre-data.stock.sql"
    write_private(original,b"")
    base.invoke("RECOVERY_PRE_DATA_ARCHIVE",[tools["pg_restore"],"--section=pre-data","--file="+str(original),
                str(archive)],pg,root,timeout=180)
    schema=original.read_bytes().decode("utf-8")
    approved,count=adapt_schema(schema,options)
    need(count==len(options),"PRE_DATA_OPTION_COUNT")
    write_private(effective,approved.encode("utf-8"))
    base.invoke("RECOVERY_PRE_DATA_RESTORE",[tools["psql"],"-Xwq","--single-transaction","-v","ON_ERROR_STOP=1",
                "-f",str(effective)],pg,root,timeout=300)


ROLE_QUERY = """select jsonb_build_object(
 'owner',(select pg_get_userbyid(datdba) from pg_database where datname=current_database()),
 'roles',(select coalesce(jsonb_agg(jsonb_build_array(rolname,rolinherit) order by rolname collate "C"),'[]')
            from pg_roles where left(rolname,3)<>'pg_'),
 'membership',(select coalesce(jsonb_agg(jsonb_build_array(grp.rolname,member.rolname,m.admin_option,
     coalesce((to_jsonb(m)->>'inherit_option')::boolean,member.rolinherit),
     coalesce((to_jsonb(m)->>'set_option')::boolean,true))
     order by grp.rolname collate "C",member.rolname collate "C"),'[]')
     from pg_auth_members m join pg_roles grp on grp.oid=m.roleid join pg_roles member on member.oid=m.member
     where left(grp.rolname,5)='valo_' and left(member.rolname,5)='valo_'))"""

SHAPE = """select jsonb_build_object(
 'environment',i.environment,'instance',i.instance_id,'storage',i.storage_fingerprint,
 'migrations',(select count(*) from drizzle.__drizzle_migrations),
 'manual',(select count(*) from public.valo_manual_library),
 'publishedManual',(select count(*) from public.valo_manual_library where state='published'),
 'freeTemplates',(select count(*) from public.valo_manual_library where state='published' and kind='template'),
 'premiumTemplates',(select count(*) from public.valo_manual_library where state='published' and kind='premium_template'),
 'reviewed',(select count(*) from public.valo_content_versions where status='published'),
 'heldIds',(select jsonb_agg(source_signed_check->>'candidate_id' order by source_signed_check->>'candidate_id')
            from valo_catalogue_promotion.editions where destination_state='draft'),
 'originals',(select count(*) from valo_catalogue_promotion.editions e join public.valo_manual_library m on m.id=e.id
     where e.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(m)-'file_bytes')::text)
       and (e.file_sha256 is null or e.file_sha256=encode(sha256(m.file_bytes),'hex'))),
 'prices',(select count(*) from public.valo_prices),
 'orders',(select count(*) from public.valo_orders),'entitlements',(select count(*) from public.valo_entitlements),
 'workspaces',(select count(*) from public.valo_workspaces),'jobs',(select count(*) from valo_jobs.job),
 'schedules',(select count(*) from valo_jobs.schedule)) from public.valo_runtime_identity i where singleton"""

# Definitions and explicit privileges are authoritative. Use names instead of cluster-specific OIDs.
DEFINITIONS = {
 "relations":"""select n.nspname,c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,
       pg_get_userbyid(c.relowner),array(select a::text from unnest(coalesce(c.relacl,
       acldefault(case when c.relkind='S' then 's'::"char" else 'r'::"char" end,c.relowner))) a
       order by a::text collate "C")
       from pg_class c join pg_namespace n on n.oid=c.relnamespace
       where c.relkind in ('r','p','S','v','m','f')""",
 "schemas":"""select n.nspname,pg_get_userbyid(n.nspowner),
       array(select a::text from unnest(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
       order by a::text collate "C") from pg_namespace n where true""",
 "columns":"""select n.nspname,c.relname,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
       a.attidentity,a.attgenerated,pg_get_expr(d.adbin,d.adrelid),
       array(select o from unnest(a.attoptions) o where split_part(o,'=',1)<>'pg_attver' order by o collate "C"),
       array(select acl::text from unnest(a.attacl) acl order by acl::text collate "C")
       from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace
       left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
       where a.attnum>0 and not a.attisdropped and c.relkind in ('r','p','v','m','f')""",
 "policies":"""select n.nspname,c.relname,p.polname,p.polcmd,p.polpermissive,
       array(select case when r=0 then 'public' else pg_get_userbyid(r)::text end from unnest(p.polroles) r order by 1),
       pg_get_expr(p.polqual,c.oid),pg_get_expr(p.polwithcheck,c.oid)
       from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace where true""",
 "functions":"""select n.nspname,p.proname,pg_get_userbyid(p.proowner),pg_get_functiondef(p.oid),
       array(select a::text from unnest(coalesce(p.proacl,acldefault('f',p.proowner))) a order by a::text collate "C")
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.prokind in ('f','p','w')""",
 "triggers":"""select n.nspname,c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)
       from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace
       where not t.tgisinternal""",
 "constraints":"""select n.nspname,c.relname,k.conname,k.contype,pg_get_constraintdef(k.oid,true)
       from pg_constraint k join pg_namespace n on n.oid=k.connamespace left join pg_class c on c.oid=k.conrelid
       where true""",
 "indexes":"""select n.nspname,c.relname,pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c
       on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where true""",
}


def state(query, expected_instance, storage):
    shape=query(SHAPE)
    need(shape=={"environment":"production-rehearsal","instance":expected_instance,"storage":storage,
                 "migrations":140,"manual":120,"publishedManual":116,"reviewed":2,"heldIds":GUIDES,"originals":120,
                 "freeTemplates":12,"premiumTemplates":28,"prices":28,"orders":0,"entitlements":0,"workspaces":0,
                 "jobs":0,"schedules":0},
         "RECOVERY_PREMIGRATION_CONTENT_MISMATCH")
    tables=query(f"""select jsonb_agg(jsonb_build_array(n.nspname,c.relname)
        order by n.nspname collate "C",c.relname collate "C") from pg_class c join pg_namespace n
        on n.oid=c.relnamespace where c.relkind in ('r','p') and n.nspname in {SCHEMAS}""")
    rows=[]
    # Send one digest per table. File contents and private catalogue records stay in PostgreSQL.
    for start in range(0,len(tables),16):
        queries=[]
        for schema,name in tables[start:start+16]:
            table=ident(schema)+"."+ident(name)
            queries.append("select "+literal(schema+"."+name)+" as name,count(*) as count,"
               "encode(sha256(convert_to(coalesce(string_agg(pin,'' order by pin collate \"C\"),''),'UTF8')),'hex') as sha "
               "from (select encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') as pin from only "+table+" r) t")
        rows+=query("select jsonb_agg(to_jsonb(x) order by name collate \"C\") from ("+" union all ".join(queries)+") x")
    definitions={}
    for key,sql in DEFINITIONS.items():
        # row_to_json preserves duplicate unnamed column labels and column order in the composite.
        digest_sql="""select json_build_array(count(*),encode(sha256(convert_to(coalesce(string_agg(
          value,'' order by value collate "C"),''),'UTF8')),'hex')) from (select
          encode(sha256(convert_to(row_to_json(x)::text,'UTF8')),'hex') as value from ("""
        definitions[key]=query(digest_sql+sql+" and n.nspname in "+SCHEMAS+") x) z")
    seqs=query(f"""select coalesce(jsonb_agg(jsonb_build_array(schemaname,sequencename,last_value)
        order by schemaname collate "C",sequencename collate "C"),'[]') from pg_sequences where schemaname in {SCHEMAS}""")
    return {"shape":shape,"tableCount":len(rows),"tableDataSha256":digest(canonical(rows)),
            "sequenceStateSha256":digest(canonical(seqs)),"schema":definitions,"schemaSha256":digest(canonical(definitions))}


def same_state(a,b,label):
    keys=sorted(key for key in a.keys()|b.keys() if a.get(key)!=b.get(key))
    if "schema" in keys:
        keys.extend(sorted(key for key in a["schema"].keys()|b["schema"].keys()
                           if a["schema"].get(key)!=b["schema"].get(key)))
    need(not keys,label+"_"+("_".join(keys)).upper())


def role_commands(roles, user, version):
    owner=roles["owner"]
    known={name for name,_ in roles["roles"]}
    need(owner in known and user not in known,"DISPOSABLE_ROLE_COLLISION")
    cmds=[]
    for name,inherit in roles["roles"]:
        cmds.append("CREATE ROLE "+ident(name)+" NOLOGIN "+("INHERIT" if inherit else "NOINHERIT"))
    pairs=set()
    for group,member,admin,inherit,can_set in roles["membership"]:
        need(group in known and member in known and (group,member) not in pairs,"AMBIGUOUS_ROLE_MEMBERSHIP")
        pairs.add((group,member))
        prefix="GRANT "+ident(group)+" TO "+ident(member)
        cmds.append(prefix+(" WITH ADMIN OPTION" if admin else ""))
        if version>=160000:
            cmds.append(prefix+" WITH INHERIT "+("TRUE" if inherit else "FALSE"))
            cmds.append(prefix+" WITH SET "+("TRUE" if can_set else "FALSE"))
    cmds.append('CREATE DATABASE valo_recovered OWNER '+ident(owner)+' TEMPLATE template0')
    return (";\n".join(cmds)+";\n").encode()


# Only fixed diagnostic labels and predefined managed/Valo identifiers may leave this process.
SAFE_OBJECTS=frozenset(("neon","neon_superuser","neondb_owner","neon_read_only","replit","replit_database_owner",
    "pg_database_owner","pg_stat_statements","pg_stat_statements_info","pgcrypto","uuid-ossp","vector","postgis",
    "btree_gin","btree_gist","pg_trgm","pg_buffercache","pg_prewarm","pg_partman","pg_cron","pgaudit",
    "pgsodium","plpgsql","timescaledb","hypopg","pglogical","wal2json","neon_utils","neon_auth","neon_identity",
    "pg_catalog","public","drizzle","valo_catalogue_promotion","valo_jobs","valo_service","valo_publisher",
    "valo_drafter","valo_drafter_login","valo_publisher_login","valo_workspace_login","valo_workspace","valo_prices",
    "valo_orders","valo_manual_library","valo_runtime_identity","transaction_timeout","idle_session_timeout",
    "statement_timeout","transaction_timeout","restrict_nonsystem_relation_kind","transaction_deferrable",
    "lz4","pglz","zstd","heap","icu","libc","builtin","fillfactor","autovacuum_enabled","toast_tuple_target",
    "log_autovacuum_min_duration","autovacuum_vacuum_insert_scale_factor","autovacuum_vacuum_insert_threshold",
    "autovacuum_vacuum_cost_limit","autovacuum_vacuum_scale_factor","autovacuum_analyze_scale_factor",
    "deduplicate_items","user_catalog_table","vacuum_index_cleanup","vacuum_truncate",
    "toast.autovacuum_enabled","toast.autovacuum_vacuum_scale_factor"))
RESTORE_ERRORS=(
    ("MISSING_EXTENSION",r'extension "([^"]+)" is not available'),
    ("LIBRARY_MISSING",r'could not access file "(?:\$libdir/)?([^"]+)"'),
    ("EXTENSION_PRELOAD",r'(?:library|extension) "([^"]+)" must be loaded'),
    ("UNSUPPORTED_SETTING",r'unrecognized configuration parameter "([^"]+)"'),
    ("MISSING_ROLE",r'role "([^"]+)" does not exist'),
    ("MISSING_SCHEMA",r'schema "([^"]+)" does not exist'),
    ("MISSING_RELATION",r'relation "([^"]+)" does not exist'),
    ("MISSING_EXTENSION_DEPENDENCY",r'(?:required extension|extension) "([^"]+)" (?:is not installed|does not exist)'),
    ("MISSING_TYPE",r'type "([^"]+)" does not exist'),
    ("MISSING_COLLATION",r'collation "([^"]+)"'),
    ("ROLE_MEMBERSHIP",r'must be (?:a member of|able to SET ROLE) "?([a-z_][a-z_0-9-]*)"?'),
    ("ROLE_ADMIN",r'(?:must have admin option|permission denied to grant role|permission denied to revoke role) "?([a-z_][a-z_0-9-]*)"?'),
    ("OWNERSHIP",r'must be owner of'),
    ("GRANT_OPTION",r'(?:grant options? (?:cannot|must|for)|grant option for privilege|dependent privileges exist)'),
    ("GRANT_PRIVILEGES",r'(?:no privileges (?:were|could be) (?:granted|revoked)|cannot set (?:granted by|grantor))'),
    ("PERMISSION_DENIED",r'permission denied'),
    ("DUPLICATE_OBJECT",r'already exists'),
    ("FUNCTION_REFERENCE",r'function .+ does not exist'),
    ("DEPENDENCY",r'cannot drop .+ because other objects depend on it'),
    ("CONSTRAINT_VIOLATION",r'(?:violates .+ constraint|constraint .+ is violated|duplicate key value)'),
    ("BAD_COPY",r'(?:invalid input syntax|invalid byte sequence|extra data after last expected column)'),
    ("UNSUPPORTED_ARCHIVE",r'unsupported version .* in file header'),
    ("ARCHIVE_READ",r'could not (?:read|open) input file|unexpected end of file'),
    ("RESTORE_CONNECTION",r'connection to server .* failed|server closed the connection unexpectedly'),
    ("COMPRESSION_METHOD",r'compression method ["\x27]?([a-z0-9_]+)'),
    ("LZ4_SUPPORT",r'\blz4\b'),
    ("ICU_SUPPORT",r'\bICU\b'),
    ("ENCODING_SUPPORT",r'(?:encoding|Unicode|UTF-?8)'),
    ("TABLE_ACCESS_METHOD",r'access method "?([a-z_][a-z0-9_]*)"?'),
    ("RELATION_PARAMETER",r'unrecognized parameter "([^"]+)"'),
    ("TABLESPACE",r'tablespace "([^"]+)"'),
    ("SUBQUERY_CHECK",r'(?:subquery|subselect)'),
    ("SET_RETURNING",r'set-returning'),
    ("GENERATED_COLUMN",r'generated column'),
    ("REGULAR_EXPRESSION",r'regular expression'),
    ("EXPRESSION_NODE",r'unrecognized node type'),
    ("CLUSTER_COMPATIBILITY",r'not supported|unrecognized node type|unrecognized parameter'),
)


TOC_TYPES=("DEFAULT ACL","FK CONSTRAINT","TABLE ATTACH","INDEX ATTACH","TABLE DATA","SEQUENCE SET","SEQUENCE OWNED BY",
           "CONSTRAINT","FUNCTION","TABLE","TRIGGER","POLICY","ROW SECURITY","SCHEMA","EXTENSION","TYPE","ACL",
           "VIEW","INDEX","COMMENT","COLLATION","RULE","EVENT TRIGGER","SEQUENCE")
ERROR_KEYWORDS=frozenset(("xml","xpath","xmltable","unicode","escape","sequence","surrogate","normalization",
    "json","jsonb","jsonpath","subscript","array","regular","expression","regex","flag","pattern","locale",
    "collation","collations","nondeterministic","deterministic","icu","libc","encoding","conversion","utf8",
    "compression","lz4","pglz","compiled","build","postgresql","server","version","storage","parameter","access",
    "method","table","temporary","tablespace","relation","constraint","check","function","operator","type",
    "cast","boolean","bit","index","option","options","generated","identity","column","domain","heap","partition",
    "nested","invalid","node","syntax","feature","not","supported","unrecognized","cannot","enable","disabled",
    "incremental","binary","condition","with","without","compiled","literal","byte","not-null","unsupported",
    "lookahead","lookbehind","quantifier","unbounded","sql","xmlversion","document","content","constant"))


def restore_failure(stderr,safe_names=SAFE_OBJECTS):
    # Read only the first database/tool error line; skip all SQL, COPY, context, DETAIL and HINT lines.
    lines=stderr.decode("utf-8","replace").splitlines()
    line=next((x[:2048] for x in lines if x.startswith("pg_restore: error:") or x.startswith("ERROR:")),"")
    context=next((x[:512] for x in reversed(lines) if x.startswith("pg_restore: from TOC entry ")),"")
    toc=re.search(r'from TOC entry (\d{1,8}); \d{1,12} \d{1,12} (.+)',context)
    location=""
    if toc:
        entry=toc.group(2)
        category=next((k for k in TOC_TYPES if entry.startswith(k+" ")),"OTHER")
        tokens=re.findall(r'[A-Za-z_][a-zA-Z_0-9-]*',entry[len(category):])
        objects=[re.sub("[^A-Z0-9_]","_",t.upper()) for t in tokens if t.lower() in safe_names][:3]
        location="_TOC_"+toc.group(1)+"_"+category.replace(" ","_")
        if objects:
            location+="_"+"_".join(objects)
    for label,pattern in RESTORE_ERRORS:
        match=re.search(pattern,line,re.IGNORECASE)
        if match:
            obj=match.group(1).lower() if match.lastindex else ""
            suffix="_"+re.sub("[^A-Z0-9_]","_",obj.upper()) if obj in safe_names else ""
            if label=="CLUSTER_COMPATIBILITY":
                tokens=set(re.findall(r'[a-zA-Z][a-zA-Z0-9_-]*',line.lower().split("error:")[-1]))
                suffix+="_WORDS_"+"_".join(sorted(tokens & ERROR_KEYWORDS)).upper()
            return "RECOVERY_PG_RESTORE_"+label+suffix+location
    tokens=set(re.findall(r'[a-zA-Z][a-zA-Z0-9_-]*',line.lower().split("error:")[-1]))
    return "RECOVERY_PG_RESTORE_UNCLASSIFIED"+location+"_WORDS_"+"_".join(sorted(tokens & ERROR_KEYWORDS)).upper()


BACKEND_MODULES=frozenset(("tablecmds","indexcmds","typecmds","trigger","aclchk","acl","reloptions","heap",
    "pg_constraint","pg_type","pg_collation","nodeFuncs","ruleutils","parse_expr","parse_utilcmd","parse_clause",
    "parse_coerce","parse_func","parse_collate","parse_oper","parse_relation","gram","scan","varlena","regproc",
    "regc_locale","regcomp","jsonpath","jsonfuncs","jsonpath_exec","toast_compression","toast_internals",
    "genfile","mbutils","wchar","pg_locale","guc","guc_funcs","namespace","catalog","utility","postgres",
    "functioncmds","dependency","reindex","tableam","pl_exec","clause","lsyscache","lsn","arrayfuncs",
    "execExpr","like_match","regexp","scanner","pg_aggregate","pg_proc","relation","pg_depend","geqo_eval",
    "numeric","format_type","formatting","backend_progress","readfuncs","outfuncs","dbcommands","initdb"))


def backend_code(log):
    # Source-file LOCATIONS are emitted by this disposable PostgreSQL server with log_error_verbosity=verbose.
    # Never return its SQL, detail, hint, object, data, or raw log text.
    if not log.is_file():
        return ""
    with log.open("rb") as source:
        source.seek(max(0,log.stat().st_size-256*1024))
        tail=source.read().decode("utf-8","replace").replace("\r\n","\n")
    start=list(re.finditer(r'(?m)^\d{4}-\d\d-\d\d [^\n]*?\[(\d+)\]\s+ERROR:\s+([0-9A-Z]{5}):',tail))
    if not start:
        return ""
    last=start[-1]
    code="_SQLSTATE_"+last.group(2)
    loc=re.search(r'(?m)^\d{4}-\d\d-\d\d [^\n]*?\['+last.group(1)+r'\]\s+LOCATION:\s+[a-zA-Z0-9_]+, ([a-zA-Z0-9_]+)\.c:(\d{1,6})$',tail[last.end():])
    if loc and loc.group(1) in BACKEND_MODULES:
        code+="_"+loc.group(1).upper()+"_"+loc.group(2)
    return code


def restore_archive(tool,archive,pg,root,log,remaining=False):
    try:
        sections=["--section=data","--section=post-data"] if remaining else []
        res=subprocess.run([tool,*sections,"--verbose","--no-password","--exit-on-error","--single-transaction",
             "--dbname=valo_recovered",str(archive)],cwd=root,env=pg,stdin=subprocess.DEVNULL,
             stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,timeout=420,check=False)
    except (OSError,subprocess.TimeoutExpired):
        raise RecoveryError("RECOVERY_PG_RESTORE_EXECUTION_FAILED") from None
    if res.returncode:
        safe_names=set(SAFE_OBJECTS)
        for migration in (root/"lib/db/drizzle").glob("*.sql"):
            # Only identifiers from the pinned release's public schema definitions are eligible for logging.
            safe_names.update(re.findall(r'\bvalo_[a-z0-9_]{1,60}\b', migration.read_text(encoding="utf-8")))
        raise RecoveryError(restore_failure(res.stderr,safe_names)+backend_code(log))


def local_restore(base,root,env,tools,archive,roles,expected_instance,storage,options=None):
    # This process environment never receives the production PGHOST, PGPASSWORD, URI, or Replit tokens.
    allow=("PATH","Path","HOME","LANG","LC_ALL","TZ","TMPDIR","TMP","TEMP","SystemRoot","SYSTEMROOT",
           "WINDIR","COMSPEC","PATHEXT","USERPROFILE","LD_LIBRARY_PATH","LOCALE_ARCHIVE")
    host={k:v for k,v in env.items() if k in allow}
    host.update({"LC_ALL":"C","LANG":"C","PGCLIENTENCODING":"UTF8","PGTZ":"UTC"})
    with tempfile.TemporaryDirectory(prefix="valo-r-") as folder:
        tmp=Path(folder).resolve()
        data=tmp/"data"
        log=tmp/"postgres.log"
        user="restore_operator_"+secrets.token_hex(8)
        init=["--no-sync","--locale=C","--encoding=UTF8","-D",str(data),"-U",user]
        with socket.socket() as probe:
            probe.bind(("127.0.0.1",0))
            port=probe.getsockname()[1]
        db={"PGPORT":str(port),"PGUSER":user,"PGDATABASE":"postgres","PGSSLMODE":"disable","PGCONNECT_TIMEOUT":"8"}
        if os.name=="nt":
            passwd=secrets.token_urlsafe(48)
            write_private(tmp/"pw",passwd.encode()+b"\n")
            init+=["--auth=scram-sha-256","--pwfile="+str(tmp/"pw")]
            db.update({"PGHOST":"127.0.0.1","PGPASSWORD":passwd})
            listener="-h 127.0.0.1"
        else:
            need(os.getuid()!=0,"DISPOSABLE_POSTGRES_REQUIRES_UNPRIVILEGED_USER")
            init+=["--auth-local=trust","--auth-host=reject"]
            db["PGHOST"]=str(tmp)
            need(len(str(tmp).encode())<88 and "'" not in str(tmp),"PRIVATE_LOCAL_SOCKET_PATH_REQUIRED")
            listener="-c listen_addresses='' -k '"+str(tmp)+"'"
        pg={**host,**db}
        def psql(sql,connection,tag):
            return base.invoke(tag,[tools["psql"],"-XwqAt","-v","ON_ERROR_STOP=1","-f","-"],
                               connection,root,sql,timeout=120)
        def control(args,tag):
            # Daemons may retain inherited anonymous pipes after pg_ctl exits on Windows.
            # The server writes only to its private log file. No target credentials enter this environment.
            try:
                rc=subprocess.run([tools["pg_ctl"],"-D",str(data),*args],cwd=root,env=host,
                    stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                    timeout=95,check=False).returncode
            except (OSError,subprocess.TimeoutExpired):
                raise RecoveryError(tag+"_EXECUTION_FAILED") from None
            need(rc==0,tag+"_FAILED")
        base.invoke("RECOVERY_INITDB",[tools["initdb"],*init],host,root)
        started=False
        try:
            # Logging to the private file prevents inherited pipes from holding pg_ctl open.
            control(["-l",str(log),"-o",listener+" -p "+str(port)+" -c log_error_verbosity=verbose","-w","start"],
                    "RECOVERY_START")
            started=True
            version=int(psql(b"show server_version_num;\n",pg,"RESTORE_VERSION").strip())
            psql(role_commands(roles,user,version),pg,"RESTORE_ROLE_RECIPE")
            pg["PGDATABASE"]="valo_recovered"
            if options:
                restore_provider_predata(base,root,tmp,tools,archive,pg,options)
            restore_archive(tools["pg_restore"],archive,pg,root,log,remaining=bool(options))
            def restored_query(sql):
                return json.loads(psql(("BEGIN READ ONLY;\nSET LOCAL search_path=public;\n"+sql+";\nROLLBACK;\n").encode(),
                                     pg,"DISPOSABLE_DATABASE_READBACK"))
            result=state(restored_query,expected_instance,storage)
            need(restored_query(OPTION_QUERY)==[],"STOCK_RESTORE_HAS_PROVIDER_ONLY_OPTIONS")
            local_roles=restored_query(ROLE_QUERY)
            # Restored provider and application roles cannot authenticate on the disposable instance.
            need(local_roles["owner"]==roles["owner"] and local_roles["membership"]==roles["membership"]
                 and [r for r in local_roles["roles"] if r[0]!=user]==roles["roles"],"RECREATED_ROLE_RECIPE_MISMATCH")
            return result
        finally:
            if started or (data/"postmaster.pid").exists():
                control(["-m","fast","-w","stop"],"RECOVERY_STOP")


def snapshot_and_verify(base,root,env,db,out,release_sha,expected_instance,storage,primary_hash):
    """Create an immutable private directory only after comparison against a separate restored cluster."""
    need(out.absolute()==out.resolve() and not out.exists() and out.parent.is_dir(),"FRESH_PRIVATE_DESTINATION_REQUIRED")
    need(db.get("PGSSLMODE")=="verify-full" and digest(db["PGHOST"].encode())==primary_hash,"PINNED_BACKUP_PRIMARY_REQUIRED")
    owner_db={**db,"PGTZ":"UTC","PGCLIENTENCODING":"UTF8"}
    query=lambda sql:base.pg_json("set local search_path=public;\n"+sql,env,owner_db,root)
    major=int(query("select to_json(current_setting('server_version_num')::integer)"))
    tools=tools_for(base,root,env,major)
    point=utc_now().isoformat()
    source_state=state(query,expected_instance,storage)
    roles=query(ROLE_QUERY)
    options=query(OPTION_QUERY)
    with tempfile.TemporaryDirectory(dir=out.parent,prefix=".preparing-") as intermediate:
        staging=Path(intermediate)/"recovery"
        staging.mkdir(mode=0o700)
        archive=staging/ARCHIVE
        write_private(archive,b"")
        write_private(staging/ROLES,canonical(roles))
        write_private(staging/OPTIONS,canonical(options))
        base.invoke("PRODUCTION_READ_ONLY_DUMP",[tools["pg_dump"],"--no-password","--format=custom",
            "--file="+str(archive),"--lock-wait-timeout=10s"],{**env,**owner_db,
            "PGGSSENCMODE":"disable","PGSSLMINPROTOCOLVERSION":"TLSv1.2",
            "PGOPTIONS":"-c default_transaction_read_only=on -c timezone=UTC"},root,timeout=420)
        need(archive.stat().st_size>5,"EMPTY_PRODUCTION_ARCHIVE")
        with archive.open("rb") as handle:
            need(handle.read(5)==b"PGDMP","INVALID_CUSTOM_ARCHIVE")
        restored=local_restore(base,root,env,tools,archive,roles,expected_instance,storage,options)
        same_state(source_state,restored,"RESTORED_STATE_DIFFERS")
        same_state(source_state,state(query,expected_instance,storage),"PRIMARY_CHANGED_DURING_BACKUP")
        need(roles==query(ROLE_QUERY),"PRIMARY_ROLE_RECIPE_CHANGED_DURING_BACKUP")
        need(options==query(OPTION_QUERY),"PRIMARY_PROVIDER_COLUMN_OPTIONS_CHANGED")
        rec={"format":FORMAT,"restoreExecuted":True,"productionInstance":expected_instance,"storage":storage,
             "primaryHostSha256":primary_hash,"releaseSha":release_sha,"restorePointUtc":point,"verifiedAtUtc":utc_now().isoformat(),
             "archiveSha256":file_hash(archive),"archiveBytes":archive.stat().st_size,"rolesSha256":file_hash(staging/ROLES),
             "state":source_state,"providerOptionCount":len(options),"providerOptionsSha256":file_hash(staging/OPTIONS)}
        write_private(staging/RECEIPT,canonical(rec))
        for file in (archive,staging/ROLES,staging/OPTIONS,staging/RECEIPT):
            private(file)
        staging.rename(out)
    return {"receiptSha256":file_hash(out/RECEIPT),"archiveSha256":rec["archiveSha256"],"archiveBytes":rec["archiveBytes"],
            "restorePointUtc":point,"verifiedAtUtc":rec["verifiedAtUtc"],"tableCount":source_state["tableCount"],
            "tableDataSha256":source_state["tableDataSha256"],"schemaSha256":source_state["schemaSha256"],
            "state":source_state["shape"],"receiptPath":str(out/RECEIPT),
            "providerOptionCount":len(options),"providerOptionsSha256":rec["providerOptionsSha256"]}


def receipt_files(path,pin,release_sha,instance,storage,primary_hash):
    need(path.name==RECEIPT and path.absolute()==path.resolve(),"EXACT_RECOVERY_RECEIPT_PATH_REQUIRED")
    private(path.parent,True)
    for file in (path,path.parent/ARCHIVE,path.parent/ROLES,path.parent/OPTIONS):
        private(file)
    need(path.stat().st_size<=16384 and file_hash(path)==pin,"RECOVERY_RECEIPT_PIN")
    rec=json.loads(path.read_bytes())
    need(rec["format"]==FORMAT and rec["restoreExecuted"] is True and rec["productionInstance"]==instance
         and rec["storage"]==storage and rec["primaryHostSha256"]==primary_hash and rec["releaseSha"]==release_sha,
         "LOGICAL_RECOVERY_BINDING")
    start=datetime.fromisoformat(rec["restorePointUtc"])
    verified=datetime.fromisoformat(rec["verifiedAtUtc"])
    now=utc_now()
    need(start.tzinfo and verified.tzinfo and now-timedelta(days=1)<start<=verified<=now,"FRESH_LOGICAL_RECOVERY_REQUIRED")
    archive=path.parent/ARCHIVE
    roles_path=path.parent/ROLES
    need(rec["archiveBytes"]==archive.stat().st_size and file_hash(archive)==rec["archiveSha256"]
         and roles_path.stat().st_size<1024*1024 and file_hash(roles_path)==rec["rolesSha256"],"RECOVERY_ARCHIVE_OR_ROLES_CHANGED")
    option_path=path.parent/OPTIONS
    need(option_path.stat().st_size<1024*1024 and file_hash(option_path)==rec["providerOptionsSha256"]
         and len(json.loads(option_path.read_bytes()))==rec["providerOptionCount"],"RECOVERY_PROVIDER_OPTIONS_CHANGED")
    return rec,json.loads(roles_path.read_bytes()),archive


def verify_for_migration(base,root,env,db,receipt_path,receipt_pin,release_sha,instance,storage,primary_hash):
    rec,roles,archive=receipt_files(receipt_path,receipt_pin,release_sha,instance,storage,primary_hash)
    need(db.get("PGSSLMODE")=="verify-full" and digest(db["PGHOST"].encode())==primary_hash,"PINNED_BACKUP_PRIMARY_REQUIRED")
    query=lambda sql:base.pg_json("set local search_path=public;\n"+sql,env,{**db,"PGTZ":"UTC","PGCLIENTENCODING":"UTF8"},root)
    major=int(query("select to_json(current_setting('server_version_num')::integer)"))
    options=json.loads((receipt_path.parent/OPTIONS).read_bytes())
    need(options==query(OPTION_QUERY),"PRIMARY_PROVIDER_COLUMN_OPTIONS_CHANGED")
    restored=local_restore(base,root,env,tools_for(base,root,env,major),archive,roles,instance,storage,options)
    same_state(rec["state"],restored,"ARCHIVE_CHANGED_SINCE_BACKUP")
    same_state(restored,state(query,instance,storage),"PRIMARY_CHANGED_SINCE_BACKUP")
    need(roles==query(ROLE_QUERY),"PRIMARY_ROLE_RECIPE_CHANGED_SINCE_BACKUP")
    need(options==query(OPTION_QUERY),"PRIMARY_PROVIDER_COLUMN_OPTIONS_CHANGED")
    # Again enforce freshness and archive pin after replay, independently from the earlier backup receipt.
    receipt_files(receipt_path,receipt_pin,release_sha,instance,storage,primary_hash)
    return rec["restorePointUtc"]
