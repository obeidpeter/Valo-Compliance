"""Refresh the four originally held guides in the private original Replit project.

All actions require the independently verified Autoscale source and compiled-manifest pins.
seal reads the signed development rows and writes a new private manifest and package files.
preflight inspects the production primary. backup makes a private custom-format dump and restores
it into a disposable local cluster. migrate requires either independently observed Replit PITR
evidence or a fresh private archive that passes a second restore. release compares every pinned package to its native development rows again, opens one
brief publisher window, commits atomically and reconnects for readback. cleanup recovers only
this operator's recorded publisher window.
"""
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import tempfile
from urllib.parse import parse_qsl, unquote, urlsplit

PROJECT = "dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e"
INSTANCE = "20d0a67e-52a6-4fc3-9ed4-51bfa4de12f2"
STORAGE = "1221eef06fa53042ae043e60ad7f087f66df31d7dc2acbfa6561f29839f26191"
PRIMARY = "5508e29f15aaa7d243cb81defc49552d5d2440d88d36d564ad3679a5163cf827"
BASE_SHA = "240dde1d88052638af7699aa66a3e850b67ec5d9fb426825f56eb061c68bbf3f"
RECOVERY_HELPER_SHA = "9d8458bb1ad64bec6eb1fa2c4d8a15cb30ed4b1cd6026a8f778aed34c915efac"
TAG = "20261202222000_regulatory_refresh"
ORIGINAL_TAG = "20261202204000_catalogue_promotion"
SOURCE_SQL = "scripts/ops/regulatory_refresh_source.sql"
GUIDES = {
    "GUD-01": ("84a491f9-3a63-4275-b0b1-be1aa62d994f","73fe0fe8068009658ddf57e7fd7e8d78fdf8dfac3795c64a5b3fb25af6095b4f"),
    "GUD-03": ("0d3002a7-83c1-4fa3-9e9b-320b14755228","bd885c172d55809a72a47732d7d5df604d4e3d5b1b41a3671acddc41ab8147d5"),
    "GUD-05": ("4e7acaa7-e068-4580-9b24-dff6f71c2067","b38f837202be8f13bb174f1cf4c379d7cca1c6f0ecd6ed138a4eb20bdbac7bcb"),
    "GUD-08": ("972cfd0a-3c41-43f8-be4c-9180254abc31","39efe90ca2cf89a11d726d0bfaa6605d54c44c3d1c04baa5a0615026da105415"),
}
HEX = re.compile(r"[0-9a-f]{64}")


class Stop(Exception):
    pass


def require(ok, why):
    if not ok:
        raise Stop(why)


def sha(value):
    return hashlib.sha256(value).hexdigest()


def encoded(value):
    return (json.dumps(value, ensure_ascii=True, sort_keys=True, separators=(",",":"))+"\n").encode()


def filebytes(path, limit, independent_pin=None):
    require(path.is_file() and not path.is_symlink() and path.stat().st_size <= limit, "UNSAFE_OR_MISSING_FILE")
    data = path.read_bytes()
    if independent_pin is not None:
        require(HEX.fullmatch(independent_pin) and sha(data) == independent_pin, "FILE_PIN_MISMATCH")
    return data


def utc(value):
    dt = datetime.fromisoformat(value.replace("Z","+00:00"))
    require(dt.tzinfo is not None, "STAMP_NEEDS_TIME_ZONE")
    return dt.astimezone(timezone.utc)


def trusted_base(path):
    filebytes(path, 65536, BASE_SHA)
    spec = importlib.util.spec_from_file_location("previous_catalogue_operator", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    require((module.INSTANCE,module.STORAGE,module.PROVIDER_PRIMARY_HOST_SHA256)==(INSTANCE,STORAGE,PRIMARY),
            "UNEXPECTED_PREVIOUS_OPERATOR")
    return module


def recovery_helper():
    path=Path(__file__).resolve().parent/"four_guide_logical_recovery.py"
    filebytes(path,65536,RECOVERY_HELPER_SHA)
    spec=importlib.util.spec_from_file_location("verified_private_recovery",path)
    module=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def private_recovery_dir(helper,path,create_parent=False):
    parent=Path.home()/".local/state/valo-regulatory-recovery"
    require(path and path.absolute()==path.resolve() and parent.absolute()==parent.resolve()
            and path.parent==parent and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}",path.name),
            "RECOVERY_MUST_STAY_IN_PRIVATE_HOST_DIRECTORY")
    if create_parent:
        parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    helper.private(parent,True)


def validate_package(key, raw, now, fresh=True):
    require(key in GUIDES and 0 < len(raw) <= 262144, "INVALID_PACKAGE_SIZE_OR_ID")
    p = json.loads(raw)
    original, body = GUIDES[key]
    require(p["format"]=="valo-regulatory-refresh-v1" and p["sourceProject"]==PROJECT
            and p["candidate"]==key and p["originalEdition"]==original, "SOURCE_ID_MISMATCH")
    r,c = p["revision"],p["signedCheck"]
    require(r["version"]==2 and r["state"]=="published" and r["kind"]=="regulatory_article"
            and r["closed_at"] is None and r["regulatory_check_id"]==c["id"] and c["candidate_id"]==key
            and c["title"]==r["title"] and c["holds"]==[] and c["sources"]
            and c["body_sha256"]==body and sha(r["body"].encode())==body
            and r["applies_to"].strip() and p["changeNote"].strip()
            and HEX.fullmatch(p["sourceOwnerSha256"]) and HEX.fullmatch(p["sourceEditorSha256"])
            and p["sourceOwnerSha256"]!=p["sourceEditorSha256"],"NATIVE_SIGNOFF_OR_BODY_MISMATCH")
    if fresh:
        first = now-timedelta(days=1)
        require(first<=utc(c["checked_at"])<=utc(r["published_at"])<=utc(p["observedAt"])<=now and
                all(first<=utc(s["retrievedAt"])<=utc(p["observedAt"]) and now<utc(s["validThrough"])
                    for s in c["sources"]), "SIGNED_SOURCE_EXPIRED")
    return p


def source(base, root, env, key):
    dsn = os.environ.get("DATABASE_URL","")
    url=urlsplit(dsn)
    hostname=url.hostname or ""
    options=parse_qsl(url.query,strict_parsing=True)
    require(url.scheme in ("postgres","postgresql") and hostname and sha(hostname.encode()) != PRIMARY
            and url.username and not url.fragment and re.fullmatch(r"[A-Za-z0-9_.-]+",unquote(url.path.lstrip("/")))
            and len(options)==len(dict(options)) and set(dict(options))<={"sslmode","channel_binding"},
            "SEPARATE_ORIGINAL_DEVELOPMENT_DATABASE_REQUIRED")
    db={"PGHOST":hostname,"PGPORT":str(url.port or 5432),"PGDATABASE":unquote(url.path.lstrip("/")),
        "PGUSER":unquote(url.username),"PGPASSWORD":unquote(url.password or "")}
    for option,setting in options:
        db[{"sslmode":"PGSSLMODE","channel_binding":"PGCHANNELBINDING"}[option]]=setting
    cmd=["psql","-XwqAt","-v","ON_ERROR_STOP=1","-v","candidate="+key,"-f",SOURCE_SQL]
    raw=base.invoke("SIGNED_DEVELOPMENT_SOURCE",cmd,{**env,**db,"REPL_ID":PROJECT,
                    "PGCONNECT_TIMEOUT":"12","PGOPTIONS":"-c default_transaction_read_only=on -c statement_timeout=25000"},root)
    if not raw.strip():
        return None
    require(raw.endswith(b"\n") and b"\n" not in raw[:-1] and b"\r" not in raw, "AMBIGUOUS_SOURCE_ROWS")
    return raw[:-1]


def safe_batch(path,root):
    require(path is not None and path.absolute()==path.resolve()
            and not path.resolve().is_relative_to(root), "PRIVATE_BATCH_OUTSIDE_RELEASE_REQUIRED")


def seal(base,root,env,args):
    dest=args.batch.resolve()
    require(not dest.exists(), "NEW_BATCH_DIRECTORY_REQUIRED")
    raws={}
    for key in args.guides:
        raw=source(base,root,env,key)
        if raw is not None:
            validate_package(key,raw,datetime.now(timezone.utc))
            raws[key]=raw
    require(raws, "NO_ELIGIBLE_SIGNED_SOURCE_ROWS")
    manifest={"format":"valo-four-guide-batch-v1","sourceProject":PROJECT,"instance":INSTANCE,
              "releaseSha":args.release_sha,"packages":{key:sha(raw) for key,raw in raws.items()}}
    raw_manifest=encoded(manifest)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp:
        folder=Path(tmp)/"signed"
        folder.mkdir(mode=0o700)
        for name,data in [(k+".json",v) for k,v in raws.items()]+[("manifest.json",raw_manifest)]:
            with os.fdopen(os.open(folder/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),"wb") as out:
                out.write(data)
                out.flush()
                os.fsync(out.fileno())
        folder.rename(dest)
    base.announce("native-signed-development-batch", batchSha256=sha(raw_manifest), signed=sorted(raws),
                  held=sorted(set(args.guides)-raws.keys()))


def load_batch(base,root,env,args,fresh):
    raw=filebytes(args.batch/"manifest.json",4096,args.batch_sha256)
    m=json.loads(raw)
    require(raw==encoded(m) and m["format"]=="valo-four-guide-batch-v1" and m["instance"]==INSTANCE
            and m["sourceProject"]==PROJECT and m["releaseSha"]==args.release_sha and
            0<len(m["packages"])<=4 and m["packages"].keys()<=GUIDES.keys(),"BATCH_MANIFEST_INVALID")
    texts={}
    for key,pin in m["packages"].items():
        data=filebytes(args.batch/(key+".json"),262144,pin)
        original=validate_package(key,data,datetime.now(timezone.utc),fresh)
        if fresh:
            latest=source(base,root,env,key)
            require(latest, "SIGNED_NATIVE_SOURCE_NO_LONGER_ELIGIBLE")
            current=validate_package(key,latest,datetime.now(timezone.utc))
            # Only the clock observation changes when psql exports those identical current source rows again.
            require({k:v for k,v in current.items() if k!="observedAt"} ==
                    {k:v for k,v in original.items() if k!="observedAt"}, "SIGNED_NATIVE_SOURCE_CHANGED")
        texts[key]=data.decode()
    return texts


def check_recovery(path,pin,now):
    receipt=json.loads(filebytes(path,8192,pin))
    require(receipt["format"]=="valo-replit-verified-pitr-v1" and receipt["projectId"]==PROJECT
            and receipt["productionInstance"]==INSTANCE and receipt["primaryHostSha256"]==PRIMARY
            and receipt["historicalViewOpened"] is True and receipt["priorAppliedMigrations"]==140
            and receipt["manualRows"]==120 and receipt["reviewedRows"]==2 and receipt["restoreExecuted"] is False,
            "INDEPENDENT_PREMIGRATION_HISTORY_REQUIRED")
    point,verified=utc(receipt["restorePointUtc"]),utc(receipt["verifiedAtUtc"])
    require(now-timedelta(days=1)<point<=verified<=now, "FRESH_RECOVERY_POINT_REQUIRED")
    return receipt["restorePointUtc"]


def migration_count(base,root,env):
    command=["node","artifacts/api-server/dist/database-migrate.mjs","--check"]
    r=base.obj("MIGRATION_PLAN",command,env,root,allowed=(0,3))
    require(r.get("ok") and r.get("shipped")==141 and (r.get("applied"),r.get("pending")) in
            [(140,[TAG]),(141,[])],"UNEXPECTED_MIGRATION_PLAN")
    return r["applied"]


def target_state(base,root,env,db,cleanup=False):
    s=base.target(env,db,root,cleanup=cleanup)
    require(s["environment"]=="production-rehearsal" and s["storage"]==STORAGE and s["promotion"]
            and s["reviewed"]==2 and 120<=s["manual"]<=124,"PRIOR_CATALOGUE_STATE")
    facts=base.pg_json("""select json_build_object(
      'jobs',(select count(*) from valo_jobs.job),'schedules',(select count(*) from valo_jobs.schedule),
      'prices',(select count(*) from public.valo_prices),'priceDigest',(select valo_catalogue_promotion.sha(
          (select jsonb_agg(to_jsonb(p) order by p.id) from public.valo_prices p)::text)),
      'originals',(select count(*) from valo_catalogue_promotion.editions e join public.valo_manual_library m
        on m.id=e.id where e.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(m)-'file_bytes')::text)
        and (e.file_sha256 is null or e.file_sha256=encode(sha256(m.file_bytes),'hex'))),
      'held',(select count(*) from valo_catalogue_promotion.editions where destination_state='draft'),
      'workerSessions',(select count(*) from pg_stat_activity where application_name like '%export_worker%'))""",
      env,db,root)
    require(facts["originals"]==120 and facts["held"]==4 and facts["prices"]==28
            and facts["jobs"]==facts["schedules"]==facts["workerSessions"]==0, "ORIGINALS_COMMERCE_OR_WORKER_CHANGED")
    return s["manual"],facts["priceDigest"]


def readback(base,root,env,db,texts):
    # Reopen the independently verified libpq connection. The currency predicate mirrors the catalogue's.
    rows=base.pg_json("""select coalesce(json_agg(json_build_object('key',c.candidate_id,'pin',r.package_sha256,
      'edition',m.id,'check',c.id,'version',m.version,'body',encode(sha256(convert_to(m.body,'UTF8')),'hex'),
      'original',r.original_edition,'state',m.state,'oldState',old.state,
      'exactRecord',r.canonical_row_sha256=valo_catalogue_promotion.sha((to_jsonb(m)-'file_bytes')::text),
      'exactCheck',to_jsonb(c)=to_jsonb(jsonb_populate_record(NULL::public.valo_manual_regulatory_checks,
                     r.package_text::jsonb->'signedCheck')),
      'sameItem',m.item_id=old.item_id and m.slug=old.slug,
      'note',n.note=r.package_text::jsonb->>'changeNote' and n.recorded_by=m.published_by
             and n.recorded_at=(r.package_text::jsonb->>'changeRecordedAt')::timestamptz,
      'visible',not public.valo_manual_edition_held(m.id) and coalesce((select
          (latest.evidence_sha256=c.evidence_sha256 or latest.words_sha256=c.words_sha256)
          and cardinality(latest.holds)=0 and latest.checked_at between clock_timestamp()-interval '30 days' and clock_timestamp()
          and not exists(select from jsonb_array_elements(latest.sources) s where
            coalesce((s->>'validThrough')::timestamptz,'-infinity'::timestamptz)<=clock_timestamp())
          from public.valo_manual_regulatory_checks latest where latest.candidate_id=c.candidate_id
          order by latest.checked_at desc, latest.id desc limit 1),false)
      ) order by c.candidate_id),'[]'::json) from valo_catalogue_promotion.regulatory_refresh_receipts r
      join public.valo_manual_library m on m.id=r.edition join public.valo_manual_library old on old.id=r.original_edition
      join public.valo_manual_regulatory_checks c on c.id=m.regulatory_check_id and c.id=r.check_id
      join public.valo_manual_changes n on n.edition=m.id""",env,db,root)
    found={row["key"]:row for row in rows}
    require(len(found)==len(rows) and found.keys()<=GUIDES.keys() and texts.keys()<=found.keys(),
            "DESTINATION_RECEIPTS_MISMATCH")
    for key,text in texts.items():
        r=found[key]
        p=json.loads(text)
        require(r["pin"]==sha(text.encode()) and r["edition"]==p["revision"]["id"] and r["check"]==p["signedCheck"]["id"]
                and r["version"]==2 and r["original"]==GUIDES[key][0] and r["body"]==GUIDES[key][1]
                and r["oldState"]=="draft" and r["state"]=="published" and
                all(r[k] is True for k in ("sameItem","exactRecord","exactCheck","note","visible")),"CATALOGUE_READBACK_FAILED")
    count,prices=target_state(base,root,env,db)
    require(count==120+len(rows),"CATALOGUE_ROWS_OR_RECEIPTS_DIFFER")
    base.workers()
    base.announce("independent-primary-readback",verified=sorted(texts), visibleVerifiedEditions=len(texts),
                  totalRefreshReceipts=len(rows),priceSha256=prices,workerProcesses=0,queues=0,orders=0,
                  entitlements=0,temporaryEditorialLogins=0)
    return prices
NODE_WINDOW = r"""
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { mkdir, chmod, readFile, writeFile, unlink, lstat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
const pin = s => createHash('sha256').update(s).digest('hex');
function assert(ok){ if(!ok) throw new Error('BOUNDED_REFRESH_WINDOW_FAILED'); }
async function run(){
  const root=process.cwd(), absolute=p=>pathToFileURL(resolve(root,p)).href;
  const {connectWindowClient,closeWindow,inWindow,prepareNeonPassword,useNeonPassword}=
    await import(absolute('scripts/ops/catalogue_carry_window.mjs'));
  const {verifiedDatabaseUrl}=await import(absolute('scripts/ops/catalogue_carry_target.mjs'));
  const {Client}=createRequire(absolute('lib/db/package.json'))('pg');
  const dsn=verifiedDatabaseUrl(process.env.VALO_CATALOGUE_OPERATOR_DATABASE_URL);
  const inst=process.env.VALO_REFRESH_INSTANCE,storage=process.env.VALO_REFRESH_STORAGE;
  assert(useNeonPassword(dsn,'1'));
  const login='valo_publisher_login',dir=join(homedir(),'.local','state','valo-regulatory-refresh');
  await mkdir(dir,{recursive:true,mode:0o700});
  const folder=await lstat(dir); assert(folder.isDirectory() && !folder.isSymbolicLink() && folder.uid===process.getuid());
  await chmod(dir,0o700);
  const file=join(dir,inst+'-publisher.json');
  const journal={
    async save(role){assert(role.name===login);await writeFile(file,JSON.stringify({inst,storage,...role}),{flag:'wx',mode:0o600});},
    clear:()=>unlink(file),
    async pending(){try{const st=await lstat(file);assert(st.isFile()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&st.size<1024);
      const r=JSON.parse(await readFile(file,'utf8'));assert(r.inst===inst&&r.storage===storage&&r.name===login&&Number.isFinite(Date.parse(r.until)));return r;
    }catch(e){if(e.code==='ENOENT')return null;throw e;}}
  };
  const owner=await connectWindowClient(Client,dsn,'valo_regulatory_refresh_operator');
  let interrupted=false; for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{interrupted=true;});
  try{
    const identity=(await owner.query("select environment,instance_id,storage_fingerprint,not pg_is_in_recovery() as primary from public.valo_runtime_identity where singleton")).rows;
    assert(identity.length===1 && identity[0].environment==='production-rehearsal' && identity[0].instance_id===inst && identity[0].storage_fingerprint===storage && identity[0].primary);
    assert((await owner.query("select pg_try_advisory_lock(hashtextextended('valo-catalogue-temporary-role-window',0)) as held")).rows[0].held);
    const pending=await journal.pending();
    if(process.env.VALO_REFRESH_ACTION==='cleanup'){
      if(pending){await closeWindow(owner,login,pending.until);await journal.clear();}
      console.log(JSON.stringify({clean:true}));return;
    }
    assert(!pending && process.env.VALO_REFRESH_ACTION==='release');
    const roles=(await owner.query("select rolname,rolcanlogin,(select count(*) from pg_stat_activity a where a.usename=r.rolname)::int as sessions from pg_roles r where rolname in ('valo_publisher_login','valo_drafter_login')")).rows;
    assert(roles.length===2&&roles.every(r=>!r.rolcanlogin&&!r.sessions));
    const chunks=[];let bytes=0;
    for await(const chunk of process.stdin){bytes+=chunk.length;assert(bytes<=1400000);chunks.push(chunk);}
    const records=Object.entries(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    assert(records.length>0&&records.length<=4);
    // Only the owner pins exact documents. The publisher receives no table permissions or owner credentials.
    await owner.query('begin');
    try{
      for(const [key,text] of records){
        const row=JSON.parse(text);
        assert(['GUD-01','GUD-03','GUD-05','GUD-08'].includes(key) && row.candidate===key);
        // An exact already-imported package needs no renewal. Never renew source evidence dates.
        await owner.query(`insert into valo_catalogue_promotion.regulatory_refresh_authorizations
          (package_sha256,original_edition,instance_id,storage_sha256,expires_at)
          select $1,$2::uuid,$3::uuid,$4,least(clock_timestamp()+interval '9 minutes',
             $5::timestamptz+interval '24 hours',$6::timestamptz)
          where not exists(select from valo_catalogue_promotion.regulatory_refresh_receipts where original_edition=$2::uuid)`,
          [pin(text),row.originalEdition,inst,storage,row.signedCheck.checked_at,
            row.signedCheck.sources.map(s=>s.validThrough).sort((a,b)=>Date.parse(a)-Date.parse(b))[0]]);
      }
      assert(!interrupted);await owner.query('commit');
    }catch(e){await owner.query('rollback');throw e;}
    await prepareNeonPassword(owner);
    const results=await inWindow(owner,login,journal,undefined,async password=>{
      const url=new URL(dsn);url.username=login;url.password=password;
      const pub=await connectWindowClient(Client,url.toString(),'valo_regulatory_refresh_publisher');
      try{
        await pub.query('begin');
        await pub.query("set local lock_timeout='5s'; set local statement_timeout='25s'");
        assert((await pub.query('select session_user=current_user and session_user=$1 as expected',[login])).rows[0].expected);
        const results={};
        for(const [key,text] of records){
          assert(!interrupted);
          const result=(await pub.query('select public.valo_promote_regulatory_refresh($1) as status',[text])).rows[0].status;
          assert(['already_promoted','promoted'].includes(result));results[key]=result;
        }
        assert(!interrupted);await pub.query('commit');return results;
      }catch(e){await pub.query('rollback');throw e;}finally{await pub.end();}
    },true);
    assert(!(await journal.pending()));console.log(JSON.stringify({clean:true,results}));
  }finally{await owner.end();}
}
run().catch(()=>{console.error('BOUNDED_REFRESH_WINDOW_ERROR');process.exitCode=1;});
"""


def window(base,root,env,dsn,mode,texts=None):
    r=base.obj("PUBLISHER_WINDOW",["node","--input-type=module","--eval",NODE_WINDOW],
               {**env,"VALO_CATALOGUE_OPERATOR_DATABASE_URL":dsn,"VALO_REFRESH_INSTANCE":INSTANCE,
                "VALO_REFRESH_STORAGE":STORAGE,"VALO_REFRESH_ACTION":mode},root,
               data=encoded(texts or {}),timeout=200)
    require(r.get("clean") is True and (mode=="cleanup" or r["results"].keys()==texts.keys()),"PUBLISHER_WINDOW_RECEIPT")
    return r


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action",choices=["seal","preflight","backup","migrate","release","readback","cleanup"])
    parser.add_argument("--root",type=Path,required=True)
    parser.add_argument("--base-operator",type=Path,required=True)
    parser.add_argument("--release-sha",required=True)
    parser.add_argument("--source-sha256",required=True)
    parser.add_argument("--manifest-sha256",required=True)
    parser.add_argument("--migration-sha256",required=True)
    parser.add_argument("--batch",type=Path)
    parser.add_argument("--guides",nargs="+",choices=GUIDES,help="Seal only these guides for a subsequent batch")
    parser.add_argument("--batch-sha256")
    parser.add_argument("--recovery-receipt",type=Path)
    parser.add_argument("--recovery-sha256")
    parser.add_argument("--backup-dir",type=Path,help="New directory below ~/.local/state/valo-regulatory-recovery")
    args=parser.parse_args()
    require(args.guides is None or (args.action=="seal" and len(set(args.guides))==len(args.guides)),
            "GUIDE_SELECTION_IS_ONLY_FOR_SEALING")
    require((args.action=="backup")==bool(args.backup_dir),"BACKUP_DIRECTORY_REQUIRED_ONLY_FOR_BACKUP")
    args.guides=args.guides or list(GUIDES)
    require(os.environ.get("REPL_ID")==PROJECT and not any(k.startswith("REPLIT_DEPLOYMENT") and v
            for k,v in os.environ.items()),"ORIGINAL_PRIVATE_WORKSPACE_REQUIRED")
    base=trusted_base(args.base_operator)
    helper=recovery_helper()
    try:
        root,files=base.validate_release(args)
        journal=json.loads(filebytes(root/"lib/db/drizzle/meta/_journal.json",1048576))["entries"]
        require(len(journal)==141 and [e["tag"] for e in journal[-2:]]==[ORIGINAL_TAG,TAG],"JOURNAL_HEAD")
        filebytes(root/"lib/db/drizzle"/(TAG+".sql"),262144,args.migration_sha256)
        base.workers()
        env={k:os.environ[k] for k in base.HOST_KEYS if k in os.environ}
        if args.action in ("seal","release","readback"):
            safe_batch(args.batch,root)
        if args.action=="seal":
            seal(base,root,env,args)
            return
        texts={}
        if args.action in ("release","readback"):
            require(args.batch_sha256 and HEX.fullmatch(args.batch_sha256),"INDEPENDENT_BATCH_PIN_REQUIRED")
            texts=load_batch(base,root,env,args,fresh=args.action=="release")
        logical_recovery=False
        if args.action=="migrate":
            require(args.recovery_receipt and args.recovery_sha256 and HEX.fullmatch(args.recovery_sha256),
                    "VERIFIED_REPLIT_RESTORE_POINT_REQUIRED")
            receipt=json.loads(filebytes(args.recovery_receipt,16384,args.recovery_sha256))
            logical_recovery=receipt.get("format")==helper.FORMAT
            if logical_recovery:
                private_recovery_dir(helper,args.recovery_receipt.parent)
                verified,_,_=helper.receipt_files(args.recovery_receipt,args.recovery_sha256,args.release_sha,
                                                 INSTANCE,STORAGE,PRIMARY)
                point=verified["restorePointUtc"]
            else:
                point=check_recovery(args.recovery_receipt,args.recovery_sha256,datetime.now(timezone.utc))
        dsn,db=base.owner_connection(PRIMARY)
        db["PGTZ"]="UTC"
        count,price_digest=target_state(base,root,env,db,cleanup=args.action=="cleanup")
        mig_env={**env,"VALO_MIGRATION_DATABASE_URL":dsn}
        applied=migration_count(base,root,mig_env)
        require(applied==141 or count==120,"UNEXPECTED_PREMIGRATION_CATALOGUE")
        if args.action=="backup":
            require(applied==140,"EXACT_PREMIGRATION_STATE_REQUIRED")
            private_recovery_dir(helper,args.backup_dir,create_parent=True)
            proof=helper.snapshot_and_verify(base,root,env,db,args.backup_dir,args.release_sha,INSTANCE,STORAGE,PRIMARY)
            require(target_state(base,root,env,db)==(count,price_digest),"BACKUP_POSTFLIGHT")
            base.workers()
            base.announce("fresh-private-backup-restored-and-compared",**proof)
            return
        if args.action=="preflight":
            base.announce("verified-original-production-primary",sourceFiles=files,releaseSha=args.release_sha,
                          applied=applied,pending=[TAG] if applied==140 else [],manualRows=count,reviewedRows=2,
                          workerProcesses=0,queues=0,prices=28,priceSha256=price_digest)
            return
        if args.action=="migrate":
            if applied==140:
                if logical_recovery:
                    point=helper.verify_for_migration(base,root,env,db,args.recovery_receipt,args.recovery_sha256,
                                                      args.release_sha,INSTANCE,STORAGE,PRIMARY)
                else:
                    point=check_recovery(args.recovery_receipt,args.recovery_sha256,datetime.now(timezone.utc))
                base.workers()
                r=base.obj("MIGRATION_141",["node","artifacts/api-server/dist/database-migrate.mjs"],mig_env,root)
                require(r.get("ok") and r.get("migrated")==[TAG],"MIGRATION_RECEIPT")
            require(migration_count(base,root,mig_env)==141 and target_state(base,root,env,db)==(count,price_digest),
                    "MIGRATION_INDEPENDENT_READBACK")
            base.announce("migration-readback",applied=141,tag=TAG,recoveryPointUtc=point,changed=applied==140)
            return
        require(applied==141,"REFRESH_MIGRATION_REQUIRED")
        if args.action=="cleanup":
            window(base,root,env,dsn,"cleanup")
            target_state(base,root,env,db)
            base.announce("cleanup-verified",temporaryEditorialLogins=0)
            return
        if args.action=="release":
            try:
                r=window(base,root,env,dsn,"release",texts)
            except Exception:
                # Never close an unrelated login. The private journal must match the DB deadline.
                window(base,root,env,dsn,"cleanup")
                target_state(base,root,env,db)
                raise
            base.announce("publisher-closed",statuses=r["results"])
        require(readback(base,root,env,db,texts)==price_digest,"PRICE_BOOK_CHANGED")
    except base.Refused as e:
        raise Stop(str(e)) from None
    except helper.RecoveryError as e:
        raise Stop(str(e)) from None


if __name__=="__main__":
    try:
        main()
    except Stop as e:
        sys.exit(str(e))
    except (Exception,KeyboardInterrupt):
        sys.exit("FOUR_GUIDE_REFRESH_OPERATOR_FAILED")
