"""Private, manual production catalogue operator. Run only in the existing unpublished release project."""
import argparse
from datetime import datetime, timezone
import getpass
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import sys
from urllib.parse import parse_qsl, quote, unquote, urlsplit, urlunsplit
import warnings
from zipfile import ZipFile

REPL = "50c613c0-2b2a-43ce-94b4-cca33fabd5c0"
INSTANCE = "20d0a67e-52a6-4fc3-9ed4-51bfa4de12f2"
PROVIDER_PRIMARY_HOST_SHA256 = "5508e29f15aaa7d243cb81defc49552d5d2440d88d36d564ad3679a5163cf827"
PACKAGE = "fd612c8f809156be2b0981c370cc400df2097efa0468b27cf8951694a7fbd789"
INVENTORY = "51415dafbce2e7117b32c8a1589ae61332c9d31d3140e1e77329b5919f07cbe5"
EVIDENCE = "388fe25a052aa9111e8db8b9dd43155ed247cddc46a0a7d573127c7fa000fd99"
STORAGE = "1221eef06fa53042ae043e60ad7f087f66df31d7dc2acbfa6561f29839f26191"
PROD_FILES = "replit-objstore-e27eb761-9c1d-4eba-a73a-f18754bd3822/.private"
DEV_FILES = "replit-objstore-3e7a30f1-f765-4f51-a652-2a197a21e2a9/.private"
LAST_TAG = "20261202204000_catalogue_promotion"
HELD = {"GUD-01","GUD-03","GUD-05","GUD-08"}
HEX = re.compile(r"[a-f0-9]{64}")
HOST_KEYS = ("PATH","HOME","LANG","LC_ALL","TZ","TMPDIR","SSL_CERT_FILE","NIX_SSL_CERT_FILE",
             "NODE_EXTRA_CA_CERTS","COREPACK_HOME","PNPM_HOME","XDG_CONFIG_HOME","XDG_DATA_HOME")


class Refused(Exception):
    pass


def need(ok, code):
    if not ok:
        raise Refused(code)


def sha(data):
    return hashlib.sha256(data).hexdigest()


def announce(step, **evidence):
    print(json.dumps({"step":step, **evidence}), flush=True)


def invoke(label, command, env, cwd, data=None, allowed=(0,), timeout=180):
    try:
        result = subprocess.run(command, cwd=cwd, env=env, input=data or b"", capture_output=True,
                                timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        raise Refused(label + "_EXECUTION_FAILED") from None
    if result.returncode not in allowed:
        # Never print arbitrary child output; it may contain a database hostname, parameter or private text.
        lines = result.stderr.decode("utf-8","replace").strip().splitlines()
        hint = lines[-1] if lines else ""
        if hint.startswith("{"):
            try:
                hint = json.loads(hint).get("error","")
            except (TypeError, ValueError, AttributeError):
                hint = ""
        safe_hint = isinstance(hint,str) and re.fullmatch(r"[A-Z][A-Z_0-9]{3,75}(?:: [A-Z_0-9]{3,75}| [A-Z0-9]{5})?",hint)
        raise Refused(label + "_FAILED" + ("_" + hint.replace(": ","_").replace(" ","_") if safe_hint else ""))
    return result.stdout


def obj(label, command, env, cwd, **kw):
    output = invoke(label, command, env, cwd, **kw)
    try:
        result = json.loads(output)
    except (UnicodeError, ValueError):
        raise Refused(label+"_JSON_REQUIRED") from None
    need(isinstance(result,dict),label+"_JSON_REQUIRED")
    return result


def validate_release(args):
    root = args.root.resolve(strict=True)
    need(re.fullmatch(r"[a-f0-9]{40}",args.release_sha) and HEX.fullmatch(args.source_sha256)
         and HEX.fullmatch(args.manifest_sha256),"RELEASE_DIGEST_REQUIRED")
    receipt = root/".valo-release-source.json"
    manifest = root/"artifacts/api-server/dist/release.json"
    need(not receipt.is_symlink() and sha(receipt.read_bytes())==args.source_sha256 and
         not manifest.is_symlink() and sha(manifest.read_bytes())==args.manifest_sha256,"RELEASE_DIGEST_MISMATCH")
    source = json.loads(receipt.read_bytes())
    need(source.get("releaseSha")==args.release_sha and source.get("profile")=="autoscale","RELEASE_PROFILE_OR_SHA")
    # Verify the local Python verifiers themselves before importing any project code.
    for path in (root/"scripts/ops").glob("*.py"):
        rel = path.relative_to(root).as_posix()
        # release-manifest's own build documents its Python sources.
        need(not path.is_symlink() and sha(path.read_bytes())==source["files"].get(rel),"UNVERIFIED_RELEASE_TOOL")
    sys.path.insert(0,str(root/"scripts/ops"))
    from replit_source import verify_source
    from release_manifest import verify
    count = verify_source(root,args.release_sha,args.source_sha256)
    verify(root,args.release_sha)
    for compiled in ("database-migrate.mjs","production-bootstrap.mjs"):
        rel="artifacts/api-server/dist/"+compiled
        need(sha((root/rel).read_bytes())==json.loads(manifest.read_bytes())["files"].get(rel),"COMPILED_OPERATOR_NOT_BOUND")
    return root,count


def workers():
    running = []
    for proc in Path("/proc").iterdir():
        if not proc.name.isdigit():
            continue
        try:
            argv = (proc/"cmdline").read_bytes().split(b"\0")
        except (FileNotFoundError, PermissionError, ProcessLookupError):
            continue
        if any(v.split(b"/")[-1] in {b"export-worker.mjs", b"export-supervisor.mjs", b"export-worker.ts", b"export-supervisor.ts"} for v in argv):
            running.append(proc.name)
    need(not running,"RELEASE_WORKER_RUNNING")
    return 0


def owner_connection(host_sha):
    need(host_sha==PROVIDER_PRIMARY_HOST_SHA256 and sys.stdin.isatty(),"DIRECT_ENDPOINT_PIN_AND_HIDDEN_TERMINAL_REQUIRED")
    with warnings.catch_warnings():
        warnings.simplefilter("error",getpass.GetPassWarning)
        try:
            raw = getpass.getpass("Production primary owner URL (hidden): ")
        except (EOFError,getpass.GetPassWarning):
            raise Refused("ECHO_DISABLED_TERMINAL_REQUIRED") from None
    try:
        u=urlsplit(raw)
        host=u.hostname or ""
        name=unquote(u.path.lstrip("/"))
        user=unquote(u.username or "")
        password=unquote(u.password or "")
        port=u.port or 5432
        pairs=parse_qsl(u.query,strict_parsing=True)
    except ValueError:
        raise Refused("DIRECT_PRIMARY_URL_INVALID") from None
    need(u.scheme in ("postgres","postgresql") and re.fullmatch(r"[a-z0-9.-]+",host) and
         sha(host.encode())==host_sha and "-pooler" not in host and not u.fragment and
         re.fullmatch(r"[A-Za-z0-9_.-]+",name) and user and password and all(ord(c)>=32 for c in user+password),
         "DIRECT_PRIMARY_URL_INVALID")
    opts=dict(pairs)
    need(len(opts)==len(pairs) and set(opts)<= {"sslmode","channel_binding"} and
         opts.get("sslmode","verify-full") in {"require","verify-full","verify-ca"} and
         opts.get("channel_binding","prefer") in {"require","prefer"},"UNEXPECTED_DATABASE_URL_OPTIONS")
    # Force CA and hostname validation for every consuming runtime, including the temporary logins.
    query="sslmode=verify-full"+("&channel_binding=require" if opts.get("channel_binding")=="require" else "")
    dsn=urlunsplit(("postgresql",quote(user,safe="")+":"+quote(password,safe="")+"@"+host+":"+str(port),
                    "/"+quote(name,safe=""),query,""))
    pg={"PGHOST":host,"PGPORT":str(port),"PGDATABASE":name,"PGUSER":user,"PGPASSWORD":password,
        "PGSSLMODE":"verify-full","PGCONNECT_TIMEOUT":"10","PGAPPNAME":"valo_catalogue_readback"}
    if opts.get("channel_binding")=="require":
        pg["PGCHANNELBINDING"]="require"
    trust=os.environ.get("PGSSLROOTCERT") or os.environ.get("SSL_CERT_FILE") or os.environ.get("NIX_SSL_CERT_FILE")
    if trust and Path(trust).is_file():
        pg["PGSSLROOTCERT"]=trust
    elif Path("/etc/ssl/certs/ca-certificates.crt").is_file():
        pg["PGSSLROOTCERT"]="/etc/ssl/certs/ca-certificates.crt"
    return dsn,pg


TARGET_SQL = """select json_build_object('instance',t.instance_id,'environment',t.environment,'storage',t.storage_fingerprint,
 'signin',t.signin_instance,'payment',t.payment_mode,'primary',not pg_is_in_recovery(),
 'owner',current_user=session_user and r.oid=d.datdba,
 'schemaOwner',n.nspowner=r.oid or (pg_get_userbyid(n.nspowner)='pg_database_owner' and d.datdba=r.oid),
 'canCreate',has_database_privilege(r.oid,d.oid,'CREATE') and has_schema_privilege(r.oid,n.oid,'CREATE')
    and has_schema_privilege(r.oid,n.oid,'USAGE'),
 'tableOwner',(select count(*)=6 from pg_class c where c.relnamespace=n.oid and c.relowner=r.oid
    and c.relkind in ('r','p') and c.relname in ('valo_runtime_identity','valo_manual_library','valo_content_versions',
                                                  'valo_prices','valo_orders','valo_entitlements')),
 'functionOwner',(select count(*)=2 from pg_proc p where p.proowner=r.oid and p.oid in
    (to_regprocedure('public.valo_guard_manual_revision()'),to_regprocedure('public.valo_manual_review_due(uuid)'))),
 'canAdministerImportRoles',r.rolsuper or (r.rolcreaterole and (select count(distinct m.roleid)=2
    from pg_auth_members m join pg_roles managed on managed.oid=m.roleid where m.member=r.oid and m.admin_option
    and managed.rolname in ('valo_drafter_login','valo_publisher_login'))),
 'workspaces',(select count(*) from public.valo_workspaces),'orders',(select count(*) from public.valo_orders),
 'entitlements',(select count(*) from public.valo_entitlements),'privacyCases',(select count(*) from public.valo_privacy_cases),
 'staff',(select count(*) from public.valo_staff_assignments),'manual',(select count(*) from public.valo_manual_library),
 'reviewed',(select count(*) from public.valo_content_versions),'promotion',to_regnamespace('valo_catalogue_promotion') is not null,
 'loggedInEditorial',(select count(*) from pg_roles where rolname in ('valo_drafter_login','valo_publisher_login') and rolcanlogin))
 from public.valo_runtime_identity t cross join pg_roles r cross join pg_database d cross join pg_namespace n
 where t.singleton and r.rolname=session_user and d.datname=current_database() and n.nspname='public'"""


def pg_json(sql, base, db, root, write=False, lock_read=False):
    # Managed PostgreSQL may terminate the client's TLS at its provider ingress. libpq verifies the
    # exact pinned host, server certificate chain and minimum TLS version before accepting any SQL.
    # Its own report below is from the actual connection used for this operation.
    need(db.get("PGSSLMODE")=="verify-full" and sha(db.get("PGHOST","").encode())==PROVIDER_PRIMARY_HOST_SHA256,
         "VERIFIED_DIRECT_TLS_TARGET_REQUIRED")
    statement = "begin isolation level repeatable read "+("read write" if write or lock_read else "read only")+";\n"
    statement += "set local lock_timeout='5s'; set local statement_timeout='35s';\n"+sql+";\n"+("commit;" if write else "rollback;")
    statement = "\\conninfo\n\\echo VALO_QUERY_RESULT\n"+statement
    out=invoke("PRODUCTION_SQL",["psql","-X","-w","-qAt","-v","ON_ERROR_STOP=1","-f","-"],
               {**base, **db,"LC_ALL":"C","LANG":"C","PGGSSENCMODE":"disable","PGSSLMINPROTOCOLVERSION":"TLSv1.2"},
               root,statement.encode())
    transport,marker,payload=out.replace(b"\r\n",b"\n").partition(b"VALO_QUERY_RESULT\n")
    need(marker and re.search(rb"SSL connection \(protocol: TLSv1\.[23],",transport),
         "LIBPQ_DID_NOT_REPORT_VERIFIED_TLS")
    return json.loads(payload)


def target(base,db,root,cleanup=False):
    state=pg_json(TARGET_SQL,base,db,root)
    need(state.get("instance")==INSTANCE and all(state.get(k) is True for k in
         ("primary","owner","schemaOwner","canCreate","tableOwner","functionOwner","canAdministerImportRoles")),
         "PRIMARY_TLS_TARGET_OWNER_MISMATCH")
    need(all(state.get(k)==0 for k in ("workspaces","orders","entitlements","privacyCases","staff")) and
         (state.get("loggedInEditorial")==0 or (cleanup and state.get("loggedInEditorial")==1)),
         "UNEXPECTED_CUSTOMER_STAFF_OR_WINDOW_STATE")
    need((state["environment"]=="development" and state["storage"] is None) or
         (state["environment"]=="production-rehearsal" and state["storage"]==STORAGE),"DATABASE_MARKER_MISMATCH")
    need(state["payment"] is None,"UNEXPECTED_PAYMENT_CONFIGURATION")
    need(state["signin"] is None or state["signin"]=="clerk.valo-compliance-release.replit.app","UNEXPECTED_SIGNIN_CONFIGURATION")
    return state


def check_migrations(root, env):
    check=obj("MIGRATIONS_CHECK",["node","artifacts/api-server/dist/database-migrate.mjs","--check"],env,root,allowed=(0,3))
    need(check.get("ok") and check["shipped"]==140 and
         ((check["applied"]==139 and check["pending"]==[LAST_TAG]) or (check["applied"]==140 and check["pending"]==[])),
         "UNEXPECTED_MIGRATION_PLAN")
    return check["applied"]


def storage_assets(mode,root,evidence,base,sha_git):
    # Object-storage tooling receives the Replit SDK's host identity only. The owner URL is never supplied.
    env={**base,"NODE_ENV":"production","VALO_ENVIRONMENT":"production",
         "PRIVATE_OBJECT_DIR":DEV_FILES,"VALO_PRODUCTION_PRIVATE_OBJECT_DIR":PROD_FILES,"VALO_RELEASE_SHA":sha_git}
    result=obj("ASSETS_"+mode.upper(),["node","--import","tsx","src/scripts/promote-catalogue-artifacts.ts",
               "--"+mode,str(evidence),EVIDENCE,STORAGE],env,root/"artifacts/api-server",timeout=180)
    need(result["evidenceSha256"]==EVIDENCE and result["storageFingerprint"]==STORAGE and result["mode"]=="--"+mode
         and result["verified"]==16 and result["bytes"]>0,"REVIEWED_ASSET_READBACK_MISMATCH")
    return result["bytes"]


def authorization(base,db,root):
    # A committed receipt still references its authorization. Refresh only the same independently verified
    # tuple, never a different package, target or evidence. The admission is scoped to this run and 15 minutes.
    sql=f"""insert into valo_catalogue_promotion.authorizations as existing
      (package_sha256,inventory_sha256,evidence_sha256,instance_id,storage_sha256,assets_verified_at,expires_at)
      values ('{PACKAGE}','{INVENTORY}','{EVIDENCE}','{INSTANCE}','{STORAGE}',clock_timestamp(),clock_timestamp()+interval '15 minutes')
      on conflict (package_sha256,evidence_sha256,instance_id) do update set assets_verified_at=excluded.assets_verified_at,
      expires_at=excluded.expires_at where existing.inventory_sha256=excluded.inventory_sha256 and existing.storage_sha256=excluded.storage_sha256
      returning json_build_object('samePackage',package_sha256='{PACKAGE}','sameEvidence',evidence_sha256='{EVIDENCE}',
        'sameTarget',instance_id='{INSTANCE}'::uuid,'current',expires_at>clock_timestamp())"""
    result=pg_json(sql,base,db,root,write=True)
    need(len(result)==4 and all(result.values()),"AUTHORIZATION_BINDING_MISMATCH")


def cleanup_window(root,base,dsn,db):
    # The native journal records the original role and deadline, and refuses touching any other login.
    # It acquires the operator's DB advisory lock before acting or reporting that nothing was recorded.
    result=obj("RECOVER_CATALOGUE_WINDOW",["node","scripts/ops/catalogue_carry_window.mjs",
               "cleanup-window",INSTANCE,STORAGE],{**base,"VALO_CATALOGUE_OPERATOR_DATABASE_URL":dsn},root)
    need(result.get("status") in {"no_recorded_window","temporary_role_closed"},"CLEANUP_RECEIPT")
    target(base,db,root)
    return result["status"]


def verify_catalogue(root,base,db,inventory,evidence):
    rows=pg_json("""select json_agg(json_build_object('id',m.id,'slug',m.slug,'version',m.version,'title',m.title,'kind',m.kind,
      'state',m.state,'body',encode(sha256(convert_to(m.body,'UTF8')),'hex'),'file',encode(sha256(m.file_bytes),'hex'),
      'bytes',octet_length(m.file_bytes),'price',p.id,'amount',p.amount_kobo,'currency',p.currency,'licence',p.licence_version,
      'licenceHash',encode(sha256(convert_to(p.licence_text,'UTF8')),'hex'),'tax',p.tax_treatment,'approval',p.approval_reference,
      'priceTitle',p.title,'carries',p.carries_to_later_editions,'vat',p.vat_basis_points,'fromPrice',p.carried_from,
      'starts',p.effective_from,'ends',p.effective_to,
      'fileFormat',m.file_format) order by m.slug)
      from public.valo_manual_library m left join public.valo_prices p on p.content_version_id=m.id and p.effective_from<=now()
        and (p.effective_to is null or p.effective_to>now())""",base,db,root)
    indexed={r["slug"]:r for r in rows}
    need(len(indexed)==len(rows)==120,"MANUAL_RECORD_COUNT")
    offers={r["edition"]:r for r in evidence["offers"]}
    source_manual={r["id"]:r for r in evidence["manual"]}
    def instant(value):
        return None if value is None else datetime.fromisoformat(value.replace("Z","+00:00"))
    for item in inventory["templates"]:
        row=indexed[item["slug"]]
        offer=offers[item["sourceEditionId"]]
        need((row["id"],row["version"],row["title"],row["file"],row["bytes"],row["state"],row["fileFormat"])==
             (item["sourceEditionId"],item["version"],item["title"],item["sha256"],item["bytes"],"published","docx"),"TEMPLATE_FILE_READBACK")
        need((row["price"],row["amount"],row["currency"],row["licence"],row["licenceHash"],row["tax"],row["approval"],row["vat"],
              row["carries"],row["fromPrice"],row["priceTitle"])==
             tuple(offer[k] for k in ("price","amount","currency","licence","licencehash","tax","approval","vat_basis_points",
                                       "carries_to_later_editions","carried_from","price_title")),"TEMPLATE_PRICE_LICENCE_READBACK")
        need(row["kind"]==("template" if item["access"]=="free" else "premium_template"),"TEMPLATE_ACCESS_TIER")
        need(row["body"]==source_manual[row["id"]]["body_sha256"] and
             (instant(row["starts"]),instant(row["ends"]))==(instant(offer["effective_from"]),instant(offer["effective_to"])),
             "TEMPLATE_SUMMARY_OR_PRICE_DATES")
    for item in inventory["articles"]:
        if item["publicationMethod"]=="reviewed":
            continue
        row=indexed[item["slug"]]
        need((row["body"],row["title"],row["state"])==(item["bodySha256"],item["title"],
             "draft" if item["sourceId"] in HELD else "published"),"ARTICLE_RELEASE_READBACK")
    reviewed=pg_json("""select json_agg(json_build_object('id',id,'slug',slug,'status',status,'bundleHash',
       encode(sha256(convert_to(bundle::text,'UTF8')),'hex'),'attestationsHash',encode(sha256(convert_to(attestations::text,'UTF8')),'hex')))
       from public.valo_content_versions""",base,db,root)
    need(len(reviewed)==2 and all(any(row["id"]==s["id"] and row["slug"]==s["slug"] and row["status"]=="published"
        and row["bundleHash"]==s["source_bundle_db_sha256"] and row["attestationsHash"]==s["source_attestations_db_sha256"]
        for s in evidence["reviewed"]) for row in reviewed),"REVIEWED_ARTICLE_READBACK")
    facts=pg_json("""select json_build_object('queues',(select count(*) from valo_jobs.job),'schedules',(select count(*) from valo_jobs.schedule),
       'purchaseCarries',coalesce(public.valo_commercial_setting('purchase_carries_to_later_editions'),'true'::jsonb))""",
       base,db,root)
    need(facts=={"queues":0,"schedules":0,
                 "purchaseCarries":evidence["commercialSettings"]["purchase_carries_to_later_editions"]},"QUEUE_OR_ACCESS_READBACK")
    # The protected file reader uses SELECT FOR SHARE to serialize a genuine download against revocation.
    # PostgreSQL requires a lock-capable transaction even for this negative SELECT. Always roll it back.
    denied=pg_json("""select count(*) from public.valo_manual_library m cross join lateral public.valo_manual_purchased_file(m.id) f
        where m.kind='premium_template'""",base,db,root,lock_read=True)
    need(denied==0,"PREMIUM_UNENTITLED_READBACK")
    state=target(base,db,root)
    need(state["environment"]=="production-rehearsal" and state["manual"]==120 and state["reviewed"]==2,"FINAL_RUNTIME_STATE")
    return {"articlesImported":82,"articlesReleased":78,"regulatoryPrivate":sorted(HELD),"templates":40,"free":12,"premium":28,
            "exactTemplateFileHashesVerified":40,"premiumOffersLicencesVerified":28,"noWorkspacePremiumFilesReturned":0,
            "productionOrders":0,"productionEntitlements":0,"workerProcesses":workers(),"scheduledJobs":0,"temporaryEditorialLogins":0}


def cli(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=("verify-inputs","inspect","stage-assets","apply","verify","recover-window"))
    parser.add_argument("--root",required=True,type=Path)
    parser.add_argument("--package",type=Path,required=True)
    parser.add_argument("--evidence",type=Path,required=True)
    parser.add_argument("--release-sha",required=True)
    parser.add_argument("--source-sha256",required=True)
    parser.add_argument("--manifest-sha256",required=True)
    parser.add_argument("--provider-host-sha256")
    parser.add_argument("--recovery-point-utc")
    args=parser.parse_args(argv)
    need(os.environ.get("REPL_ID")==REPL and not any(k.startswith("REPLIT_DEPLOYMENT") and v for k,v in os.environ.items()),
         "PRIVATE_RELEASE_PROJECT_REQUIRED")
    root,count=validate_release(args)
    workers()
    package,evidence=args.package.resolve(strict=True),args.evidence.resolve(strict=True)
    need(not args.package.is_symlink() and not args.evidence.is_symlink() and not package.is_relative_to(root)
         and not evidence.is_relative_to(root) and sha(package.read_bytes())==PACKAGE and sha(evidence.read_bytes())==EVIDENCE,
         "PRIVATE_PACKAGE_EVIDENCE_BINDING")
    with ZipFile(package) as archive:
        raw=archive.read("inventory.json")
    need(sha(raw)==INVENTORY,"INVENTORY_BINDING")
    inventory,proof=json.loads(raw),json.loads(evidence.read_bytes())
    base={k:os.environ[k] for k in HOST_KEYS if k in os.environ}
    carry=[sys.executable,"-B",str(root/"scripts/ops/catalogue_carry.py")]
    inputs=["--package",str(package),"--evidence",str(evidence),"--evidence-sha256",EVIDENCE]
    approved=obj("EXACT_SOURCE_CHECK",[*carry,"verify-source",*inputs],base,root)
    held={r["sourceId"] for r in approved["heldRegulatory"]}
    need(approved["eligibleArticles"]==78 and approved["eligibleTemplates"]==40 and held==HELD and len(proof["artifacts"])==16,
         "SOURCE_ELIGIBILITY_CHANGED")
    announce("verified-inputs",sourceFiles=count,eligibleArticles=78,privateRegulatory=sorted(held),templates=40)
    if args.action=="verify-inputs":
        return
    if args.action=="stage-assets":
        size=storage_assets("write",root,evidence,base,args.release_sha)
        need(storage_assets("verify",root,evidence,base,args.release_sha)==size,"ASSET_ROUNDTRIP")
        announce("private-assets-verified",assets=16,bytes=size,storageFingerprint=STORAGE)
        return
    dsn,db=owner_connection(args.provider_host_sha256 or "")
    migration_env={**base,"VALO_MIGRATION_DATABASE_URL":dsn}
    state=target(base,db,root,cleanup=args.action=="recover-window")
    if args.action=="recover-window":
        need(state["environment"]=="production-rehearsal" and state["promotion"],"IMPORT_WINDOW_NOT_PRESENT")
        announce("recovered-window",status=cleanup_window(root,base,dsn,db))
        return
    applied=check_migrations(root,migration_env)
    if applied==139:
        need(not state["promotion"] and state["manual"]==state["reviewed"]==0,"NONEMPTY_PREMIGRATION_TARGET")
    else:
        need(state["promotion"] and state["manual"] in (0,120) and state["reviewed"] in (0,2),"UNEXPECTED_PRIOR_IMPORT_STATE")
    announce("primary-preflight",databaseInstance=INSTANCE,marker=state["environment"],appliedMigrations=applied,
             workerProcesses=0,productionOrders=0)
    if args.action=="inspect":
        return
    if args.action=="apply":
        need(args.recovery_point_utc,"CONFIRMED_PREIMPORT_RECOVERY_POINT_REQUIRED")
        point=datetime.fromisoformat(args.recovery_point_utc.replace("Z","+00:00"))
        need(point.tzinfo is not None and 0<=(datetime.now(timezone.utc)-point).total_seconds() < 7*86400,
             "RECOVERY_POINT_OUTSIDE_PROVIDER_WINDOW")
        if state["environment"]=="development":
            # This key is only for validating the isolated bootstrap command's configuration; it is never stored,
            # used to issue a session, or made available to a serving customer process.
            env={**migration_env,"DATABASE_URL":"postgresql://disabled@127.0.0.1:1/unused","NODE_ENV":"production","VALO_ENVIRONMENT":"production","VALO_RUNTIME_ACTIVATION":"private-rehearsal-v1",
                "VALO_EMPTY_DATABASE_BOOTSTRAP":"approved-empty-rehearsal","PORT":"8080","VALO_TRUSTED_PROXY_CIDRS":"127.0.0.1/32",
                "VALO_RELEASE_SHA":args.release_sha,"VALO_PRODUCTION_DATABASE_ID":INSTANCE,"VALO_WORKER_TOPOLOGY":"replit-autoscale-web",
                "VALO_WORKER_REPLICAS":"0","PRIVATE_OBJECT_DIR":DEV_FILES,"VALO_PRODUCTION_PRIVATE_OBJECT_DIR":PROD_FILES,
                "SESSION_SECRET":secrets.token_hex(32),"VALO_CUSTOMER_AI_ENABLED":"false","VALO_SANDBOX_CHECKOUT_ENABLED":"false",
                "VALO_SANDBOX_REFUNDS_ENABLED":"false","VALO_SANDBOX_DISPUTES_ENABLED":"false","VALO_EMAIL_MODE":"disabled"}
            # Sign-in and payment connections are independent of catalogue promotion. The empty database
            # records no provider key; a later launch can explicitly bind its own verified identity.
            result=obj("BIND_EMPTY_REHEARSAL",["node","artifacts/api-server/dist/production-bootstrap.mjs","--assign-empty-rehearsal"],env,root)
            need(result.get("assigned") and result.get("environment")=="production-rehearsal" and result.get("customerTrafficEnabled") is False,
                 "REHEARSAL_BIND_RECEIPT")
            state=target(base,db,root)
            announce("private-rehearsal-bound",databaseInstance=INSTANCE,customerTrafficEnabled=False,storageFingerprint=state["storage"])
        if applied==139:
            result=obj("MIGRATION_140",["node","artifacts/api-server/dist/database-migrate.mjs"],migration_env,root)
            need(result.get("ok") and result.get("migrated")==[LAST_TAG] and check_migrations(root,migration_env)==140,
                 "MIGRATION_140_RECEIPT")
            announce("migration-verified",applied=140,pending=0,tag=LAST_TAG)
        size=storage_assets("write",root,evidence,base,args.release_sha)
        need(storage_assets("verify",root,evidence,base,args.release_sha)==size,"ASSET_ROUNDTRIP")
        authorization(base,db,root)
        announce("private-asset-authorization",assets=16,bytes=size)
        try:
            receipt=obj("CATALOGUE_WINDOW",[*carry,"import-window",*inputs,"--expected-instance-id",INSTANCE,
                     "--expected-storage-sha256",STORAGE],{**base,"VALO_CATALOGUE_OPERATOR_DATABASE_URL":dsn,"VALO_CATALOGUE_NEON_NATIVE_PASSWORD":"1"},root,timeout=600)
        except Refused:
            cleanup_window(root,base,dsn,db)
            raise
        need(receipt.get("status") in {"imported","already_imported"} and receipt.get("temporaryRolesClosed") is True and
             receipt.get("idempotentReadback") is True and receipt.get("eligibleArticles")==78 and receipt.get("privateRegulatoryDrafts")==4,
             "IMPORT_RECEIPT")
        announce("catalogue-commit",status=receipt["status"],temporaryRolesClosed=True,idempotentReadback=True)
    need(check_migrations(root,migration_env)==140,"DESTINATION_MIGRATION_CHECK")
    size=storage_assets("verify",root,evidence,base,args.release_sha)
    final=verify_catalogue(root,base,db,inventory,proof)
    announce("independent-destination-readback",**final,reviewedPrivateAssets=16,reviewedPrivateAssetBytes=size,
             packageSha256=PACKAGE,evidenceSha256=EVIDENCE,releaseSha=args.release_sha,customerTrafficEnabled=False)


if __name__=="__main__":
    try:
        cli()
    except Refused as error:
        print(str(error),file=sys.stderr)
        sys.exit(1)
    except Exception:
        print("OPERATOR_EVIDENCE_OR_EXECUTION_INVALID",file=sys.stderr)
        sys.exit(1)
