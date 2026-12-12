import test from "node:test";
import assert from "node:assert/strict";
import { build, type Plugin, type BuildOptions } from "esbuild";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertDevelopmentRuntime,
  deployedEnvironmentMarkers,
  deploymentMarked,
  runtimeProfile,
} from "./valo-development-runtime";
const testedMarkers = [...deployedEnvironmentMarkers, "REPLIT_DEPLOYMENT_FUTURE_MARKER"];

test("explicit development only; empty markers are absent, every nonempty marker rejects", () => {
  assert.doesNotThrow(() => assertDevelopmentRuntime({ NODE_ENV: "development" }));
  assert.doesNotThrow(() => assertDevelopmentRuntime({ NODE_ENV: "development", REPLIT_DEPLOYMENT: "" }));
  assert.doesNotThrow(() =>
    assertDevelopmentRuntime({ NODE_ENV: "development", REPLIT_DEV_DOMAIN: "synthetic.replit.dev" }),
  );
  for (const NODE_ENV of [undefined, "", "production", "test", "staging", "Development", "preview"])
    assert.throws(() => assertDevelopmentRuntime({ NODE_ENV }), { code: "DEVELOPMENT_RUNTIME_REQUIRED" });
  for (const key of testedMarkers)
    for (const value of ["1", "true", "arbitrary-deployment", "0", "false", " "])
      assert.throws(() => assertDevelopmentRuntime({ NODE_ENV: "development", [key]: value }), {
        code: "DEVELOPMENT_RUNTIME_REQUIRED",
      });
  // The one check of a deployment every other check goes through reads each marker, in any profile.
  assert.equal(deploymentMarked({ NODE_ENV: "development" }), false);
  assert.equal(deploymentMarked({ NODE_ENV: "production", REPLIT_DEPLOYMENT: "" }), false);
  for (const key of testedMarkers)
    for (const NODE_ENV of ["development", "production"])
      assert.equal(deploymentMarked({ NODE_ENV, [key]: "0" }), true, `${key} ${NODE_ENV}`);
});

test("one setting names the profile, and NODE_ENV and the deployment markers must agree with it", () => {
  assert.equal(runtimeProfile({ NODE_ENV: "development" }), "development");
  assert.equal(runtimeProfile({ NODE_ENV: "development", VALO_ENVIRONMENT: "development" }), "development");
  assert.equal(runtimeProfile({ NODE_ENV: "production", VALO_ENVIRONMENT: "staging" }), "staging");
  assert.equal(
    runtimeProfile({ NODE_ENV: "production", VALO_ENVIRONMENT: "staging", REPLIT_DEPLOYMENT: "1" }),
    "staging",
  );
  // An unnamed production build is production, the profile that opens least.
  assert.equal(runtimeProfile({ NODE_ENV: "production" }), "production");
  assert.equal(runtimeProfile({ NODE_ENV: "production", VALO_ENVIRONMENT: "production" }), "production");
  // An empty value, as a copied example file leaves it, is no name.
  assert.equal(runtimeProfile({ NODE_ENV: "production", VALO_ENVIRONMENT: "" }), "production");
  assert.equal(runtimeProfile({ NODE_ENV: "development", VALO_ENVIRONMENT: "" }), "development");
  for (const env of [
    { NODE_ENV: "development", VALO_ENVIRONMENT: "staging" },
    { NODE_ENV: "development", VALO_ENVIRONMENT: "production" },
    { NODE_ENV: "development", REPLIT_DEPLOYMENT_ID: "1" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "development" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "Staging" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: " staging" },
    { NODE_ENV: "staging" },
    { NODE_ENV: "test" },
    {},
  ])
    assert.throws(() => runtimeProfile(env), { code: "RUNTIME_PROFILE_INVALID" }, JSON.stringify(env));
  // Development is development only when the profile says so too.
  assert.throws(() => assertDevelopmentRuntime({ NODE_ENV: "development", VALO_ENVIRONMENT: "staging" }), {
    code: "DEVELOPMENT_RUNTIME_REQUIRED",
  });
});

test("actual export entries and worker startup reject before database, queue or storage effects", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "valo-export-guard-"));
  const zero = { database: 0, authorization: 0, queue: 0, storage: 0, render: 0, services: 0 };
  const files = new Map<string, string>([
    [
      "@workspace/db",
      `const hit=()=>{globalThis.guardEffects.database++;throw Error("DATABASE_EFFECT")};
      export const db=new Proxy({},{get:()=>hit});export const pool={end:hit};export const runInWorkspaceScope=hit,exitWorkspaceScopeForServiceWork=hit;
      export const valoMemberships={},valoContentVersions={},valoDocuments={},valoDocumentRevisions={},valoExportJobs={},
      valoExportRequests={},valoFileAssets={},valoExportObjects={},valoEvents={},valoPrivacyTombstones={},
      valoWorkspaceExports={},valoWorkspaceExportAttempts={},valoWorkspaces={},valoPrivacyCases={},valoPrivacyEvents={},valoProfileVersions={},
      valoPrivacyHolds={},valoStaffAccessAudit={},valoMessages={},valoOrders={},valoRefundRequests={},valoNoticeDigests={},
      valoSafetySwitches={};
      // Listening for a pooled connection's failure opens no connection, so it is not an effect.
      export const onConnectionFailure=()=>()=>{};`,
    ],
    [
      "drizzle-orm",
      "export const and=()=>{},or=()=>{},eq=()=>{},ne=()=>{},desc=()=>{},inArray=()=>{},lte=()=>{},lt=()=>{},gt=()=>{},isNull=()=>{},asc=()=>{},sql=()=>{};",
    ],
    [
      "pg-boss",
      `export class PgBoss{constructor(){globalThis.guardEffects.queue++;}
      on(){} async start(){globalThis.guardEffects.queue++;}async work(){globalThis.guardEffects.queue++;}}`,
    ],
    [
      "@workspace/api-zod",
      "export const CreateDocumentExportBody={strict(){return this},parse(x){return x}},CreateDocumentExportResponse={parse:x=>x},RequestWorkspaceDataExportBody=CreateDocumentExportBody,CancelWorkspaceDataExportBody=CreateDocumentExportBody,ActOnStaffPrivacyCaseBody=CreateDocumentExportBody,PlacePrivacyHoldBody=CreateDocumentExportBody,ReleasePrivacyHoldBody=CreateDocumentExportBody;",
    ],
    ["@workspace/valo-core", "export const sha256=x=>x;"],
    // The export and privacy code reach the workspace access checks through the workspaces module's index.
    [
      "workspaces",
      `export const authorizeWorkspaceWrite=()=>{globalThis.guardEffects.authorization++;throw Error("AUTHORIZATION_EFFECT")};export const authorizeWorkspaceRead=authorizeWorkspaceWrite;`,
    ],
    [
      "valo-private-storage",
      `const hit=()=>{globalThis.guardEffects.storage++;throw Error("STORAGE_EFFECT")};
      export const readPrivateFile=hit,writePrivateFile=hit,deletePrivateFile=hit,privateWorkspaceObject=hit;`,
    ],
    [
      "valo-operations",
      "export const recordWorkerHeartbeat=async()=>{globalThis.guardEffects.services++},collectOperationalSample=recordWorkerHeartbeat,recordOperationalAlerts=recordWorkerHeartbeat,copyAlertChanges=recordWorkerHeartbeat,pagingAlerts=recordWorkerHeartbeat,readActiveAlertCodes=recordWorkerHeartbeat;",
    ],
    [
      "valo-customer-access",
      "export const workspaceDataExport=async()=>{globalThis.guardEffects.services++;throw Error('COLLECTION_EFFECT')};",
    ],
    // The export code reaches privacy through the privacy module's index, which loads every file it
    // re-exports, so this stub and the erasure stub below give those files the names they import.
    [
      "valo-privacy",
      "export const readPrivacyCase=async()=>{globalThis.guardEffects.services++;throw Error('PRIVACY_EFFECT')},readVerifiedPrivacyCase=readPrivacyCase,privacyChange=readPrivacyCase,privacyDetail=readPrivacyCase,requirePrivacyStaff=readPrivacyCase,checkPrivacyAudit=readPrivacyCase,privacyCaseRecord=readPrivacyCase,respondPrivacyCase=readPrivacyCase,simpleStaffPrivacyAction=readPrivacyCase;",
    ],
    [
      "valo-render",
      "export const RENDER_VERSION='controlled';export const exportMime=()=>'';export const renderDocument=()=>{globalThis.guardEffects.render++};export const closeRenderer=async()=>{};",
    ],
    ["valo-validation", "export const documentInput={parse:x=>x};"],
    // The export code reaches the revision codec, the check that a form document's content is what
    // its answers make, and the check that a version is complete enough for a finished file, through
    // the documents module's index. Both checks read the database, so reaching either counts as an
    // effect and stops the work.
    [
      "documents",
      "export const serializeRevision=x=>x;export const checkFormContent=async()=>{globalThis.guardEffects.services++;throw Error('FORM_CHECK_EFFECT')};export const savedVersionGaps=async()=>{globalThis.guardEffects.services++;throw Error('COMPLETENESS_CHECK_EFFECT')};",
    ],
    ["logger", "export const logger={info(){},warn(){},error(){}};"],
    // The worker reaches the reminder worker through the tasks module's index.
    ["tasks", "export const reconcileDueReminders=async()=>{globalThis.guardEffects.services++};"],
    // The worker reaches every payment, refund and dispute service through the commerce module's index.
    [
      "commerce",
      `const hit=async()=>{globalThis.guardEffects.services++;};
      export const processPaymentEvents=hit,reconcilePayments=hit,runPaymentReconciliationJob=hit,
      processRefundQueue=hit,reconcileKnownDisputes=hit,reconcileDisputeActions=hit;`,
    ],
    // The worker reaches the messages job through the messages module's index. The job itself is a
    // service effect here; the choice of its sender, which the worker makes as it starts, is the real one.
    // The index also loads the workspace's log and the check of the messages' pause, which the worker never
    // calls itself: their tables are names only in the database's stand-in above, and reading through them
    // would count as a database effect.
    [
      "valo-message-dispatcher",
      "export const dispatchDueMessages=async()=>{globalThis.guardEffects.services++},dispatchMessage=dispatchDueMessages;",
    ],
    // The job's other part records the email provider's delivery reports, and the log and the reminders
    // read them: each is a service effect here too.
    [
      "valo-email-events",
      "export const recordDeliveryReports=async()=>{globalThis.guardEffects.services++},deliveriesOf=recordDeliveryReports,emailEventsReady=recordDeliveryReports,recordEmailEvent=recordDeliveryReports;",
    ],
    // The job's first part records the days whose notices owe a workspace a message, and the dispatcher
    // reads a day as it composes: each is a service effect here too.
    [
      "valo-notice-digests",
      "export const oweNoticeDigests=async()=>{globalThis.guardEffects.services++},noticeDigestsReady=oweNoticeDigests,dayNotices=oweNoticeDigests;",
    ],
    // The job's support part owes support staff their daily message and offers the emails support sends
    // that belong to no workspace, a case's reply queues its email, and the staff case reads how each
    // stands: each is a service effect here too.
    [
      "valo-support-emails",
      "export const dispatchDueSupportEmails=async()=>{globalThis.guardEffects.services++},dispatchSupportEmail=dispatchDueSupportEmails,oweSupportDigests=dispatchDueSupportEmails,queueAccessReply=dispatchDueSupportEmails,supportEmailsOf=dispatchDueSupportEmails,supportEmailsReady=dispatchDueSupportEmails;",
    ],
    // Whether an address is suppressed is a question put to the database, which a reminder's sender asks.
    [
      "valo-email-suppression",
      "export const addressSuppressed=async()=>{globalThis.guardEffects.services++},SUPPRESSION_LASTS_MS=0;",
    ],
    // The worker reaches the daily source check through the sources module's index.
    ["sources", "export const reconcileSourceMonitoring=async()=>{globalThis.guardEffects.services++};"],
    // It reaches a published guide's daily source check through the manual guidance module's index.
    ["manual-guidance", "export const checkDueGuidance=async()=>{globalThis.guardEffects.services++};"],
    // It prepares the candidates staff ask for from review work through the editorial module's index.
    ["editorial", "export const prepareRequestedCandidates=async()=>{globalThis.guardEffects.services++};"],
    [
      "valo-operations",
      `const hit=async()=>{globalThis.guardEffects.services++;};
      export const recordWorkerHeartbeat=hit,collectOperationalSample=hit,recordOperationalAlerts=hit,copyAlertChanges=hit,pagingAlerts=hit,readActiveAlertCodes=hit;`,
    ],
    // The worker copies the alerts into the database's journal through the operations module's index.
    [
      "alert-journal",
      `const hit=async()=>{globalThis.guardEffects.services++;};
      export const publishAlertChanges=hit,operationalAlerts=hit,ALERT_CHANGES_SHOWN=50;`,
    ],
    [
      "valo-privacy-erasure",
      `const hit=async()=>{globalThis.guardEffects.services++;throw Error("PRIVACY_SERVICE_EFFECT")};
      export const reconcileErasedObjects=hit,closePrivacyErasureLocks=hit,processPrivacyErasure=hit;`,
    ],
  ]);
  const plugin: Plugin = {
    name: "count-effects-only-in-isolated-proof",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (args) => {
        const name = files.has(args.path)
          ? args.path
          : args.path
              .replaceAll("\\", "/")
              .split("/")
              .at(-1)!
              .replace(/\.[mc]?[jt]sx?$/, "");
        return files.has(name) ? { path: name, namespace: "controlled-effects" } : undefined;
      });
      b.onLoad({ filter: /.*/, namespace: "controlled-effects" }, (args) => ({
        contents: files.get(args.path)!,
        loader: "js",
      }));
    },
  };
  const entry = resolve("src/workers/export-worker.ts");
  const source = `import{requestExport,getExport,listExports,retryExport,downloadExport,executeExport}from${JSON.stringify(resolve("src/modules/exports/valo-exports.ts"))};
    import{recoverAbandonedExports,reconcileExportOrphans}from${JSON.stringify(resolve("src/modules/exports/valo-export-recovery.ts"))};
    import{createWorkspaceExport,listWorkspaceExports,getWorkspaceExport,cancelWorkspaceExport,retryWorkspaceExport,executeWorkspaceExport,recoverWorkspaceExports,cleanupWorkspaceExports,pendingWorkspaceExports,withPreparedWorkspaceExport}from${JSON.stringify(resolve("src/modules/privacy/valo-workspace-export-jobs.ts"))};
    import{exportQueue}from${JSON.stringify(resolve("src/modules/exports/valo-export-queue.ts"))};
    const actor={workspaceId:"not-accessed",identityId:"not-accessed"};
    const ops=[()=>requestExport(actor,"id","key",{}),()=>getExport(actor,"id"),()=>listExports(actor,"id"),
      ()=>retryExport(actor,"id"),()=>downloadExport(actor,"id"),()=>executeExport("id","ws","queue"),
      ()=>recoverAbandonedExports(),()=>reconcileExportOrphans(),()=>exportQueue(),
      ()=>createWorkspaceExport(actor,"key"),()=>listWorkspaceExports(actor),()=>getWorkspaceExport(actor,"id"),
      ()=>cancelWorkspaceExport(actor,"id",1),()=>retryWorkspaceExport(actor,"id",1),()=>executeWorkspaceExport("id","ws","queue"),
      ()=>recoverWorkspaceExports(),()=>cleanupWorkspaceExports(),()=>pendingWorkspaceExports(),
      ()=>withPreparedWorkspaceExport(actor,"id",new AbortController().signal,async()=>{},async()=>{})];
    let rejected=0;for(const op of ops){try{await op()}catch(e){if(e.status!==503&&e.code!=="DEVELOPMENT_RUNTIME_REQUIRED"&&e.code!=="PRODUCTION_REHEARSAL_CONFIGURATION_REQUIRED"&&e.code!=="PRODUCTION_RUNTIME_NOT_VERIFIED")throw e;rejected++;}}
    if(rejected!==ops.length)throw Error("UNGUARDED_EXPORT_ENTRY");`;
  try {
    const authorizationCanary = `import{authorizeWorkspaceWrite}from${JSON.stringify(resolve("src/modules/workspaces"))};
      try{await authorizeWorkspaceWrite({},{});throw Error("HARNESS_CAPABILITY_NOT_REACHED")}
      catch(e){if(e.message!=="AUTHORIZATION_EFFECT")throw e;}`;
    const entries: [string, BuildOptions][] = [
      ["api", { stdin: { contents: source, resolveDir: process.cwd(), loader: "ts" } }],
      [
        "authorization-canary",
        { stdin: { contents: authorizationCanary, resolveDir: process.cwd(), loader: "ts" } },
      ],
      ["worker", { entryPoints: [entry] }],
    ];
    for (const [name, options] of entries) {
      const result = await build({
        ...options,
        bundle: true,
        write: false,
        platform: "node",
        format: "esm",
        plugins: [plugin],
        banner: {
          js: `globalThis.guardEffects=${JSON.stringify(zero)};process.on("exit",()=>console.log("GUARD_EFFECTS:"+JSON.stringify(globalThis.guardEffects)));`,
        },
      });
      await writeFile(join(dir, `${name}.mjs`), result.outputFiles![0]!.contents);
    }
    await t.test(
      "controlled workspace-write authorization capability is executable, not a missing-export compile refusal",
      () => {
        const child = spawnSync(process.execPath, [join(dir, "authorization-canary.mjs")], {
          env: { NODE_ENV: "development" },
          encoding: "utf8",
          timeout: 10000,
        });
        assert.equal(child.error, undefined);
        assert.equal(child.status, 0, child.stderr);
        const record = child.stdout.match(/GUARD_EFFECTS:(\{[^\n]+\})/);
        assert.ok(record);
        assert.deepEqual(JSON.parse(record[1]!), { ...zero, authorization: 1 });
      },
    );
    const modes: Record<string, string>[] = [
      {},
      ...["", "production", "test", "staging", "preview"].map((NODE_ENV) => ({ NODE_ENV })),
    ];
    for (const key of testedMarkers)
      for (const v of ["1", "true", "arbitrary-deployment", "0", "false", " "])
        modes.push({ NODE_ENV: "development", [key]: v });
    for (const env of modes)
      await t.test(JSON.stringify(env), () => {
        for (const kind of ["api", "worker"]) {
          const child = spawnSync(process.execPath, [join(dir, `${kind}.mjs`)], {
            env,
            encoding: "utf8",
            timeout: 10000,
          });
          assert.equal(child.error, undefined);
          assert.equal(child.status, kind === "api" ? 0 : 1, child.stderr.slice(0, 1000));
          const record = child.stdout.match(/GUARD_EFFECTS:(\{[^\n]+\})/);
          assert.ok(record, child.stderr);
          assert.deepEqual(JSON.parse(record[1]!), zero);
        }
      });
    // In development the worker would otherwise go on to its queue: a request limit outside its bounds
    // (docs/architecture/small-hardening.md, part 2) stops it first, with nothing touched.
    await t.test("a request limit outside its bounds stops the worker before any effect (SEC-005)", () => {
      const child = spawnSync(process.execPath, [join(dir, "worker.mjs")], {
        env: { NODE_ENV: "development", VALO_LIMIT_CUSTOMER_AI: "10001" },
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(child.error, undefined);
      assert.equal(child.status, 1, child.stderr.slice(0, 1000));
      assert.match(child.stderr, /RequestLimitSettingInvalid: VALO_LIMIT_CUSTOMER_AI/);
      const record = child.stdout.match(/GUARD_EFFECTS:(\{[^\n]+\})/);
      assert.ok(record, child.stderr);
      assert.deepEqual(JSON.parse(record[1]!), zero);
    });
    // The messages job's sender is chosen as the worker starts (docs/architecture/messages.md, part 2): a
    // sender there is not, or the stand-in in production, stops the worker with nothing touched.
    for (const [mode, sender, refusal] of [
      ["development", "resend", /MessageSenderSettingInvalid: VALO_MESSAGE_SENDER/],
      ["production", "stand-in", /MessageSenderStandInInProduction: VALO_MESSAGE_SENDER/],
    ] as const)
      await t.test(
        `a ${mode} worker told to send messages through "${sender}" stops before any effect (WRK-003)`,
        () => {
          const child = spawnSync(process.execPath, [join(dir, "worker.mjs")], {
            env: { NODE_ENV: mode, VALO_MESSAGE_SENDER: sender },
            encoding: "utf8",
            timeout: 10000,
          });
          assert.equal(child.error, undefined);
          assert.equal(child.status, 1, child.stderr.slice(0, 1000));
          assert.match(child.stderr, refusal);
          const record = child.stdout.match(/GUARD_EFFECTS:(\{[^\n]+\})/);
          assert.ok(record, child.stderr);
          assert.deepEqual(JSON.parse(record[1]!), zero);
        },
      );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
