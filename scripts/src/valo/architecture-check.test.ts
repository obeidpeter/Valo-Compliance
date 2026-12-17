import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import {
  FINITE_WORK_BINDING_ENTRIES,
  HISTORY_RESEED,
  DEPLOYMENT_MARKER_ENTRIES,
  apiImageEntries,
  deploymentMarkerReport,
  deploymentMarkerViolations,
  imageOperatorScripts,
  PROFILE_CHECK_ENTRIES,
  profileCheckReport,
  LAUNCH_APPROVAL_PARAMETERS,
  LIVE_PAYMENTS_APPROVAL_PARAMETERS,
  OWNER_APPROVALS,
  launchApprovalDeclarations,
  launchApprovalReport,
  launchApprovalViolations,
  profileCheckViolations,
  profileReads,
  repositoryRoot,
  apiImportGraph,
  historyReseedReport,
  historyReseedViolations,
  cycleViolations,
  importCycles,
  inferenceBindingReport,
  inferenceBindingViolations,
  PUBLISHER_CONNECTION_ENTRY,
  RAW_HTML_ENTRIES,
  RAW_SQL_ENTRIES,
  rawHtmlReport,
  rawHtmlViolations,
  rawSqlReport,
  rawSqlViolations,
  publisherConnectionReport,
  publisherConnectionViolations,
  DRAFTER_CONNECTION_ENTRIES,
  drafterConnectionReport,
  drafterConnectionViolations,
  DRAFTING_ALLOWANCE_ENTRIES,
  draftingAllowanceReport,
  draftingAllowanceViolations,
  REVIEWER_CONNECTION_ENTRIES,
  reviewerConnectionReport,
  reviewerConnectionViolations,
  moduleBoundaryViolations,
  noShellReport,
  noShellViolations,
  publicServerEntries,
  publicServerViolations,
  silentCatchReport,
  silentCatchViolations,
  WEB_FORMATTER,
  webFormattingReport,
  webFormattingViolations,
  WORKSPACE_SCOPE_ENTRIES,
  WORKSPACE_SCOPE_SERVICE_EXIT_ENTRY,
  workspaceActorReport,
  workspaceActorViolations,
} from "./architecture-check";

test("an empty catch needs a comment; a catch that handles the error does not", () => {
  const flagged = silentCatchViolations("a.ts", "try { work(); } catch {}\n");
  assert.equal(flagged.length, 1);
  assert.match(flagged[0]!, /^a\.ts:1 silent-catch /);
  assert.deepEqual(
    silentCatchViolations("b.ts", "try { work(); } catch {\n  // Expected: retried below.\n}\n"),
    [],
  );
  assert.deepEqual(silentCatchViolations("c.ts", "try { work(); } catch { failed++; }\n"), []);
  assert.deepEqual(silentCatchViolations("d.ts", "try { work(); } catch (error) { throw error; }\n"), []);
});

test("an empty promise rejection handler needs a comment on its statement", () => {
  assert.equal(silentCatchViolations("e.ts", "void job().catch(() => {});\n").length, 1);
  assert.equal(silentCatchViolations("f.ts", "const v = await res.json().catch(() => null);\n").length, 1);
  assert.deepEqual(
    silentCatchViolations("g.ts", "// Best-effort cleanup.\nawait unlink(path).catch(() => {});\n"),
    [],
  );
  assert.deepEqual(silentCatchViolations("h.ts", "void job().catch((error) => log(error));\n"), []);
});

test("an import cycle fails", () => {
  const graph = new Map([
    ["a.ts", new Set(["b.ts"])],
    ["b.ts", new Set(["a.ts"])],
    ["c.ts", new Set<string>()],
  ]);
  assert.deepEqual(importCycles(graph), [["a.ts", "b.ts"]]);
  assert.equal(cycleViolations(graph).length, 1);
});

test("HTTP code cannot create, cast or redirect a workspace actor", () => {
  const route = "artifacts/api-server/src/routes/example.ts";
  const flagged = (path: string, text: string) => workspaceActorViolations(path, text).length;
  assert.match(
    workspaceActorViolations(route, "await getDocument(workspaceActorFromRecord(record), id);").join("\n"),
    /may not create a workspace actor/,
  );
  assert.equal(flagged(route, "await getDocument(res.locals.valoActor as WorkspaceActor, id);"), 1);
  assert.equal(flagged(route, "const scope = { workspaceId: req.params.workspace };"), 1);
  assert.equal(flagged("artifacts/api-server/src/lib/valo-orders-http.ts", "run({ workspaceId });"), 1);
  assert.equal(flagged(route, "await getDocument(res.locals.valoActor, req.params.id);"), 0);
  assert.equal(flagged("artifacts/api-server/src/routes/example.test.ts", "run({ workspaceId });"), 0);
  // Background work may act for a stored requester; every use re-checks membership.
  assert.equal(
    flagged(
      "artifacts/api-server/src/modules/exports/valo-exports.ts",
      "workspaceActorFromRecord({ workspaceId, identityId })",
    ),
    0,
  );
  assert.equal(
    flagged(
      "artifacts/api-server/src/modules/exports/valo-exports.ts",
      "insert({ id, workspaceId, ...values })",
    ),
    0,
    "rows that spread other values are not actors",
  );
});

test("only resolveWorkspace issues actors from memberships, and no code redirects an actor", () => {
  const lib = "artifacts/api-server/src/modules/tasks/valo-tasks.ts";
  assert.equal(workspaceActorViolations(lib, "workspaceActorFromMembership(row);").length, 1);
  assert.equal(
    workspaceActorViolations(
      "artifacts/api-server/src/modules/workspaces/valo-workspaces.ts",
      "workspaceActorFromMembership(row);",
    ).length,
    0,
  );
  assert.equal(workspaceActorViolations(lib, "const other = { ...actor, workspaceId: target };").length, 1);
  assert.equal(
    workspaceActorViolations(lib, "const other = { ...ownerActor, identityId: target };").length,
    1,
  );
  assert.equal(workspaceActorViolations(lib, "const copy = { ...res.locals.valoActor };").length, 0);
});

test("only the reviewed entries may enter a workspace scope", () => {
  const scoped = "runInWorkspaceScope(job.workspaceId, () => read(job));";
  assert.equal(
    workspaceActorViolations("artifacts/api-server/src/modules/tasks/valo-tasks.ts", scoped).length,
    1,
  );
  assert.equal(workspaceActorViolations("artifacts/api-server/src/routes/valo.ts", scoped).length, 1);
  for (const entry of WORKSPACE_SCOPE_ENTRIES)
    assert.equal(workspaceActorViolations(entry, scoped).length, 0);
  const serviceExit = "exitWorkspaceScopeForServiceWork(() => executeExport(id, workspaceId, queueId));";
  assert.equal(
    workspaceActorViolations("artifacts/api-server/src/modules/tasks/valo-tasks.ts", serviceExit).length,
    1,
  );
  assert.equal(workspaceActorViolations("artifacts/api-server/src/routes/valo.ts", serviceExit).length, 1);
  assert.equal(workspaceActorViolations(WORKSPACE_SCOPE_SERVICE_EXIT_ENTRY, serviceExit).length, 0);
});

test("only the publisher names the publisher's database connection", () => {
  const use =
    "const { publisherDb } = await import('@workspace/db');\nawait publisherDb().transaction(run);\n";
  assert.deepEqual(publisherConnectionViolations(PUBLISHER_CONNECTION_ENTRY, use), []);
  const elsewhere = publisherConnectionViolations("artifacts/api-server/src/routes/valo.ts", use);
  assert.equal(elsewhere.length, 2, "the import and the call are each reported");
  assert.match(
    elsewhere[0]!,
    /^artifacts\/api-server\/src\/routes\/valo\.ts:1 publisher-connection only the publisher/,
  );
  // Renaming it on the way in does not hide it.
  assert.equal(
    publisherConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "import { publisherDb as other } from '@workspace/db';\n",
    ).length,
    1,
  );
  // A test may stand in for the connection, or check the boundary.
  assert.deepEqual(publisherConnectionViolations("artifacts/api-server/src/lib/example.test.ts", use), []);
  // The word in a comment or a string is not a use.
  assert.deepEqual(
    publisherConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "// publisherDb is for the publisher\nconst name = 'publisherDb';\n",
    ),
    [],
  );
  assert.deepEqual(publisherConnectionReport(), [], "the repository keeps the rule");
});

test("only the drafting paths name drafting's database connection", () => {
  const use = "const { drafterDb } = await import('@workspace/db');\nawait drafterDb().transaction(run);\n";
  for (const entry of DRAFTER_CONNECTION_ENTRIES)
    assert.deepEqual(drafterConnectionViolations(entry, use), []);
  const elsewhere = drafterConnectionViolations("artifacts/api-server/src/routes/valo.ts", use);
  assert.equal(elsewhere.length, 2, "the import and the call are each reported");
  assert.match(
    elsewhere[0]!,
    /^artifacts\/api-server\/src\/routes\/valo\.ts:1 drafter-connection only the drafting paths/,
  );
  // The publisher may not draft, nor may the module that requests a preparation.
  for (const path of [
    "artifacts/api-server/src/modules/publication/publication-publisher.ts",
    "artifacts/api-server/src/modules/editorial/review-preparation.ts",
  ])
    assert.equal(drafterConnectionViolations(path, use).length, 2, path);
  // The login's own pool is the same connection, and renaming either on the way in does not hide it.
  assert.equal(
    drafterConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "import { drafterLogin as login, drafterDb as other } from '@workspace/db';\nlogin.pool();\n",
    ).length,
    2,
  );
  // A test may stand in for the connection, or check the boundary.
  assert.deepEqual(drafterConnectionViolations("artifacts/api-server/src/lib/example.test.ts", use), []);
  // The word in a comment or a string is not a use.
  assert.deepEqual(
    drafterConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "// drafterDb is for drafting\nconst name = 'drafterLogin';\n",
    ),
    [],
  );
  assert.deepEqual(drafterConnectionReport(), [], "the repository keeps the rule");
});

test("only the drafting service asks the model under the standing daily allowance (decision 0021)", () => {
  const use =
    "import { standingDraftingCompletion } from '../ai';\nawait standingDraftingCompletion(ledger, 1, request, options);\n";
  for (const entry of DRAFTING_ALLOWANCE_ENTRIES)
    assert.deepEqual(draftingAllowanceViolations(entry, use), []);
  const elsewhere = draftingAllowanceViolations("artifacts/api-server/src/routes/valo-customer-ai.ts", use);
  assert.equal(elsewhere.length, 2, "the import and the call are each reported");
  assert.match(
    elsewhere[0]!,
    /^artifacts\/api-server\/src\/routes\/valo-customer-ai\.ts:1 drafting-allowance only the drafting service/,
  );
  // Not the drafting lane's other files, nor an operator command, nor the evaluation lane.
  for (const path of [
    "artifacts/api-server/src/modules/ai-lanes/valo-customer-ai-model.ts",
    "artifacts/api-server/src/scripts/finite-customer-evaluation.ts",
    "artifacts/api-server/src/modules/ai-lanes/inference-customer-runtime.ts",
    "artifacts/api-server/src/modules/ai/managed-inference.ts",
  ])
    assert.equal(draftingAllowanceViolations(path, use).length, 2, path);
  // Renaming it on the way in does not hide it.
  assert.equal(
    draftingAllowanceViolations(
      "artifacts/api-server/src/lib/example.ts",
      "import { standingDraftingCompletion as ask } from '../modules/ai';\nawait ask(ledger, 1, request, options);\n",
    ).length,
    1,
  );
  // A test may stand in for it, or check the boundary; the word in a comment or a string is not a use.
  assert.deepEqual(draftingAllowanceViolations("artifacts/api-server/src/lib/example.test.ts", use), []);
  assert.deepEqual(
    draftingAllowanceViolations(
      "artifacts/api-server/src/lib/example.ts",
      "// standingDraftingCompletion asks the model\nconst name = 'standingDraftingCompletion';\n",
    ),
    [],
  );
  assert.deepEqual(draftingAllowanceReport(), [], "the repository keeps the rule");
});

test("only the review's record names review's database connection", () => {
  const use = "const { reviewerDb } = await import('@workspace/db');\nawait reviewerDb().transaction(run);\n";
  for (const entry of REVIEWER_CONNECTION_ENTRIES)
    assert.deepEqual(reviewerConnectionViolations(entry, use), []);
  // Drafting may not record a review of what it drafted, nor may the publisher.
  for (const path of [
    "artifacts/api-server/src/modules/editorial/operational-preparation.ts",
    "artifacts/api-server/src/modules/editorial/operational-authoring.ts",
    "artifacts/api-server/src/modules/publication/publication-publisher.ts",
    "artifacts/api-server/src/routes/valo.ts",
  ]) {
    const found = reviewerConnectionViolations(path, use);
    assert.equal(found.length, 2, path);
    assert.match(found[0]!, /reviewer-connection only the review's record may use/);
  }
  // Neither connection's names reach the other's files.
  for (const entry of REVIEWER_CONNECTION_ENTRIES)
    assert.equal(
      drafterConnectionViolations(entry, "import { drafterDb } from '@workspace/db';\n").length,
      1,
      entry,
    );
  // The login's own pool is the same connection, and renaming either on the way in does not hide it.
  assert.equal(
    reviewerConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "import { reviewerLogin as login, reviewerDb as other } from '@workspace/db';\nlogin.pool();\n",
    ).length,
    2,
  );
  assert.deepEqual(reviewerConnectionViolations("artifacts/api-server/src/lib/example.test.ts", use), []);
  assert.deepEqual(
    reviewerConnectionViolations(
      "artifacts/api-server/src/lib/example.ts",
      "// reviewerDb is for review\nconst name = 'reviewerLogin';\n",
    ),
    [],
  );
  assert.deepEqual(reviewerConnectionReport(), [], "the repository keeps the rule");
});

test("only the reviewed operator commands provide the dispatcher's binding checks, and only the real ones", () => {
  const [entry] = FINITE_WORK_BINDING_ENTRIES;
  const flagged = (path: string, text: string) => inferenceBindingViolations(path, text);
  const real =
    "const { provideFiniteWorkBindings } = await import('../modules/ai');\nprovideFiniteWorkBindings(assertFiniteWorkBindings);\n";
  assert.deepEqual(flagged(entry!, real), []);
  assert.match(
    flagged("artifacts/api-server/src/lib/example.ts", real)[0]!,
    /inference-bindings only the reviewed entries/,
  );
  assert.match(
    flagged(entry!, "provideFiniteWorkBindings(async () => {});\n")[0]!,
    /provide the real assertFiniteWorkBindings/,
  );
  assert.match(
    flagged(entry!, "provideFiniteWorkBindings(assertFiniteWorkBindings, extra);\n")[0]!,
    /provide the real assertFiniteWorkBindings/,
  );
  assert.match(
    flagged(entry!, "const provide = provideFiniteWorkBindings;\n")[0]!,
    /do not pass it on or rename it/,
  );
  assert.match(
    flagged(entry!, "const { provideFiniteWorkBindings: provide } = managed;\n")[0]!,
    /do not pass it on or rename it/,
  );
  // Tests may compose the dispatcher with stand-ins, and the module defines the function.
  assert.deepEqual(
    flagged("artifacts/api-server/src/lib/example.test.ts", "provideFiniteWorkBindings(async () => {});\n"),
    [],
  );
  assert.deepEqual(
    flagged(
      "artifacts/api-server/src/modules/ai/managed-inference.ts",
      "export function provideFiniteWorkBindings() {}\n",
    ),
    [],
  );
});

test("code outside a module reaches it only through its index", () => {
  const m = "artifacts/api-server/src/modules/";
  const graph = new Map([
    ["artifacts/api-server/src/routes/a.ts", new Set([`${m}ai/index.ts`])],
    ["artifacts/api-server/src/lib/b.ts", new Set([`${m}ai/managed-inference.ts`])],
    [`${m}ai/index.ts`, new Set([`${m}ai/managed-inference.ts`])],
    [`${m}ai/managed-inference.ts`, new Set(["artifacts/api-server/src/lib/c.ts"])],
    [`${m}docs/index.ts`, new Set([`${m}ai/inference-budget.ts`])],
  ]);
  const flagged = moduleBoundaryViolations(graph);
  assert.equal(flagged.length, 2, flagged.join("\n"));
  assert.match(flagged[0]!, /lib\/b\.ts:1 module-boundary imports ai\/managed-inference\.ts/);
  assert.match(flagged[1]!, /modules\/docs\/index\.ts:1 module-boundary imports ai\/inference-budget\.ts/);
});

test("public pages' server code never holds the visitor's identity, and their islands load the identity SDK only after the page is interactive", () => {
  const root = mkdtempSync(join(tmpdir(), "public-server-rule-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const web = "artifacts/valo/";
  try {
    write(`${web}src/server/public-api.ts`, 'import { z } from "@workspace/api-zod";\nexport const x = z;\n');
    write(
      `${web}src/server/identity.ts`,
      'import { auth } from "@clerk/nextjs/server";\nexport const y = auth;\n',
    );
    write(
      `${web}app/(public)/terms/page.tsx`,
      'import type { User } from "@clerk/react";\nimport { Shell } from "@/components/shell";\nimport { Account } from "@/islands/account";\nimport { Menu } from "@/islands/menu";\nexport default function P() { return null; }\n',
    );
    // Server code imported by a route is server code too.
    write(
      `${web}src/components/shell.tsx`,
      '\nimport { getBaseUrl } from "@workspace/api-client-react";\nexport const Shell = getBaseUrl;\n',
    );
    // An island may use the browser's API client, but loads the identity SDK only with import().
    write(
      `${web}src/islands/account.tsx`,
      '"use client";\nimport { useQuery } from "@workspace/api-client-react";\nimport { Show } from "@clerk/react";\nexport const Account = [useQuery, Show];\n',
    );
    write(
      `${web}src/islands/menu.tsx`,
      '"use client";\nimport { helper } from "./helper";\nexport const Menu = () => [helper, import("@clerk/react"), import("./bridge")];\n',
    );
    write(
      `${web}src/islands/helper.ts`,
      'import { SignIn } from "@clerk/react";\nexport const helper = SignIn;\n',
    );
    // Loaded with import() after the page is interactive, so not part of its first render.
    write(
      `${web}src/islands/bridge.tsx`,
      '"use client";\nimport { ClerkProvider } from "@clerk/react";\nexport const b = ClerkProvider;\n',
    );
    // Not reached from a public page: the private app may use the identity SDK as it does today.
    write(
      `${web}src/screens/workspace.tsx`,
      'import { useAuth } from "@clerk/react";\nexport const w = useAuth;\n',
    );

    assert.deepEqual(publicServerEntries(root).sort(), [
      `${web}app/(public)/terms/page.tsx`,
      `${web}src/server/identity.ts`,
      `${web}src/server/public-api.ts`,
    ]);
    const flagged = publicServerViolations(root);
    assert.equal(flagged.length, 4, flagged.join("\n"));
    assert.match(
      flagged[0]!,
      /src\/components\/shell\.tsx:2 public-server server code .* imports @workspace\/api-client-react/,
    );
    assert.match(
      flagged[1]!,
      /src\/islands\/account\.tsx:3 public-server an island .* imports @clerk\/react as it loads/,
    );
    assert.match(
      flagged[2]!,
      /src\/islands\/helper\.ts:1 public-server an island .* imports @clerk\/react as it loads/,
    );
    assert.match(
      flagged[3]!,
      /src\/server\/identity\.ts:1 public-server server code .* imports @clerk\/nextjs\/server/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the web app writes dates, times, amounts and counts only through its formatter (NFR-008)", () => {
  const screen = "artifacts/valo/src/screens/example.tsx";
  for (const [code, what] of [
    ["const shown = new Date(row.createdAt).toLocaleString();", "toLocaleString()"],
    ['const shown = new Date(row.reviewBy).toLocaleDateString("en-GB");', "toLocaleDateString()"],
    ["const shown = new Date(row.at).toLocaleTimeString();", "toLocaleTimeString()"],
    ['const shown = size.toLocaleString("en-NG");', "toLocaleString()"],
    [
      'const shown = new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(1);',
      "Intl.NumberFormat",
    ],
    ['const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos" });', "Intl.DateTimeFormat"],
    ['const ago = new Intl.RelativeTimeFormat("en");', "Intl.RelativeTimeFormat"],
  ] as const) {
    const flagged = webFormattingViolations(screen, code + "\n");
    assert.equal(flagged.length, 1, code);
    assert.ok(flagged[0]!.startsWith(`${screen}:1 web-formatting ${what} `), flagged[0]);
  }
  // The formatter's own calls, and a screen that writes through it, are what the rule asks for.
  assert.deepEqual(webFormattingViolations(WEB_FORMATTER, 'new Intl.DateTimeFormat("en-GB");\n'), []);
  assert.deepEqual(
    webFormattingViolations(
      screen,
      'import { formatDay, formatNaira } from "@/lib/format";\nconst shown = formatDay(row.dueDate) + formatNaira(row.amountKobo);\n',
    ),
    [],
  );
  // Other locale-aware calls write no date, amount or count.
  assert.deepEqual(
    webFormattingViolations(screen, "const first = a.localeCompare(b); const up = a.toLocaleUpperCase();\n"),
    [],
  );
});

test("only a migration names the function that reseeds a history's digest", () => {
  const call = `await db.execute(sql\`select ${HISTORY_RESEED}('valo_events')\`);\n`;
  const found = historyReseedViolations("artifacts/api-server/src/modules/operations/example.ts", call);
  assert.deepEqual(found, [
    "artifacts/api-server/src/modules/operations/example.ts:1 history-reseed only a migration reseeds a history's digest",
  ]);
  assert.deepEqual(
    historyReseedViolations("artifacts/valo/src/components/example.tsx", "const a = 1;\n"),
    [],
  );
  // The migrations are SQL, outside the product source the rule reads; the repository keeps the rule.
  assert.deepEqual(historyReseedReport(), []);
});

test("the API reads a deployment through the helper that reads every marker, never one marker by its name", () => {
  const file = "artifacts/api-server/src/modules/commerce/example.ts";
  for (const code of [
    'if (setting("REPLIT_DEPLOYMENT")) throw Error("no");',
    'if (process.env.REPLIT_DEPLOYMENT) throw Error("no");',
    "const id = env.REPLIT_DEPLOYMENT_ID;",
    'const type = env["REPLIT_DEPLOYMENT_TYPE"];',
  ])
    assert.equal(deploymentMarkerViolations(file, `${code}\n`).length, 1, code);
  assert.match(
    deploymentMarkerViolations(file, 'if (setting("REPLIT_DEPLOYMENT")) throw Error("no");\n')[0]!,
    /^artifacts\/api-server\/src\/modules\/commerce\/example\.ts:1 deployment-marker /,
  );
  // The helper, and words that only mention a marker, pass.
  assert.deepEqual(deploymentMarkerViolations(file, 'if (!isDevelopmentRuntime()) throw Error("no");\n'), []);
  assert.deepEqual(
    deploymentMarkerViolations(file, 'const note = "NODE_ENV=development and no REPLIT_DEPLOYMENT";\n'),
    [],
  );
  for (const entry of DEPLOYMENT_MARKER_ENTRIES)
    assert.deepEqual(deploymentMarkerViolations(entry, "const a = env.REPLIT_DEPLOYMENT;\n"), [], entry);
  assert.deepEqual(deploymentMarkerReport(), []);
});

test("the API's guards ask for a capability of the profile, never for the profile itself", () => {
  const file = "artifacts/api-server/src/modules/commerce/example.ts";
  for (const code of [
    "assertDevelopmentRuntime();",
    "if (!isDevelopmentRuntime()) return [];",
    "if (!runtime.isDevelopmentRuntime(env)) return [];",
    'if (runtimeProfile() === "development") run();',
    'if (setting("NODE_ENV") !== "production") run();',
    'if (process.env.NODE_ENV === "development") run();',
    'const staging = env.VALO_ENVIRONMENT === "staging";',
    'const profile = env["VALO_ENVIRONMENT"];',
  ])
    assert.equal(profileCheckViolations(file, `${code}\n`).length, 1, code);
  assert.match(
    profileCheckViolations(file, "assertDevelopmentRuntime();\n")[0]!,
    /^artifacts\/api-server\/src\/modules\/commerce\/example\.ts:1 profile-capability /,
  );
  // A capability, and words that only mention a setting, pass.
  for (const code of [
    'assertCapability("privacy");',
    'if (!allows("content-tools", env)) throw Error("no");',
    'const note = "NODE_ENV=development and no REPLIT_DEPLOYMENT";',
  ])
    assert.deepEqual(profileCheckViolations(file, `${code}\n`), [], code);
  // Each listed file may read the profile, and still does: one that no longer does comes off the list.
  for (const [entry, reason] of Object.entries(PROFILE_CHECK_ENTRIES)) {
    assert.ok(reason.length > 0, entry);
    assert.deepEqual(profileCheckViolations(entry, 'if (setting("NODE_ENV")) run();\n'), [], entry);
    assert.ok(profileReads(entry, readFileSync(join(repositoryRoot, entry), "utf8")).length > 0, entry);
  }
  assert.deepEqual(profileCheckReport(), []);
});

test("the deployment and profile reports read the operator commands the API image holds, and no other script", () => {
  // The repository's own image holds each command its build names, and no development script.
  const image = imageOperatorScripts();
  const commands = apiImageEntries().filter((entry) => entry.includes("/src/scripts/"));
  for (const command of [
    "artifacts/api-server/src/scripts/production-bootstrap.ts",
    "artifacts/api-server/src/scripts/export-retention-inventory.ts",
    "artifacts/api-server/src/scripts/synthetic-checks.ts",
  ])
    assert.ok(commands.includes(command), command);
  for (const command of commands) assert.ok(image.has(command), command);
  assert.ok(!image.has("artifacts/api-server/src/scripts/staging-rehearsal-drill.ts"));

  const root = mkdtempSync(join(tmpdir(), "image-scripts-rule-"));
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const api = "artifacts/api-server/";
  const build = (entries: string) =>
    write(`${api}build.mjs`, `await esbuild({\n  entryPoints: {\n${entries}\n  },\n});\n`);
  try {
    build(
      '    index: path.resolve(artifactDir, "src/index.ts"),\n    bundled: path.resolve(artifactDir, "src/scripts/bundled.ts"),',
    );
    write(`${api}src/index.ts`, "export const ready = true;\n");
    // A command the build names, and a script it imports, are read; a script outside the image is not.
    write(
      `${api}src/scripts/bundled.ts`,
      'import { helper } from "./helper";\nif (setting("NODE_ENV") === "development") helper();\n',
    );
    write(`${api}src/scripts/helper.ts`, "export const helper = () => env.REPLIT_DEPLOYMENT_ID;\n");
    write(
      `${api}src/scripts/development.ts`,
      'if (setting("NODE_ENV") === "development") run();\nconst id = env.REPLIT_DEPLOYMENT_ID;\n',
    );
    assert.deepEqual([...imageOperatorScripts(root)].sort(), [
      `${api}src/scripts/bundled.ts`,
      `${api}src/scripts/helper.ts`,
    ]);
    assert.deepEqual(
      profileCheckReport(root).map((line) => line.split(" ")[0]),
      [`${api}src/scripts/bundled.ts:2`],
    );
    assert.deepEqual(
      deploymentMarkerReport(root).map((line) => line.split(" ")[0]),
      [`${api}src/scripts/helper.ts:1`],
    );
    // A build the check cannot read, one that names a file the API does not hold, or one with no entry
    // fails it, so no command goes unread.
    build("    bundled: path.resolve(artifactDir, `src/scripts/${name}.ts`),");
    assert.throws(() => imageOperatorScripts(root), /an entry point the check cannot read/);
    build('    bundled: path.resolve(artifactDir, "src/scripts/missing.ts"),');
    assert.throws(() => imageOperatorScripts(root), /names artifacts\/api-server\/src\/scripts\/missing\.ts/);
    build("");
    assert.throws(() => imageOperatorScripts(root), /no entry points/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("product code makes no approval of the launch and passes none, so production opens only on the one in the code", () => {
  const file = "artifacts/api-server/src/modules/example/example.ts";
  for (const [code, what] of [
    ['const approval = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };', "writes an approval"],
    ['const approval = { ["checklistSha256"]: hash };', "writes an approval"],
    ["const approval = JSON.parse(text) as LaunchApproval;", "makes no value"],
    ["const approval = JSON.parse(text) as LaunchApproval | null;", "makes no value"],
    ["const approval = <LaunchApproval>value;", "makes no value"],
    ["const approval = value satisfies LaunchApproval;", "makes no value"],
    ['if (allows("privacy", env, approval)) erase();', "allows() reads the approval in the code"],
    ['assertCapability("customer-features", environment(), opened);', "assertCapability() reads"],
    ["app.use(productionGate(null));", "productionGate() reads"],
    ["app.use(productionGate(JSON.parse(text)));", "productionGate() reads"],
    ["const open = launchedProduction(env, { ...LAUNCH_APPROVAL });", "launchedProduction() reads"],
    ['await checkDomain(env, "production", fetch, approval);', "checkDomain() reads"],
    [
      "function open(approval: LaunchApproval | null) { return launchedProduction(env, approval); }",
      "listed",
    ],
    ["export function productionGate(approval: LaunchApproval | null = null) { return gate; }", "listed"],
    [
      "export function allows(capability: Capability, approval: LaunchApproval | null = LAUNCH_APPROVAL) {}",
      "listed",
    ],
  ] as const) {
    const found = launchApprovalViolations(file, `${code}\n`);
    assert.equal(found.length, 1, code);
    assert.match(
      found[0]!,
      new RegExp(`^${file}:1 launch-approval .*${what.replace(/[()]/g, "\\$&")}`),
      code,
    );
  }
  // A .tsx file reads an assertion as markup, so only a .ts file has the older form.
  assert.deepEqual(
    launchApprovalViolations("artifacts/valo/src/example.tsx", "const x = <LaunchApproval>{};\n"),
    [],
  );
  for (const code of [
    'if (allows("privacy", env)) erase();',
    'assertCapability("content-tools");',
    "app.use(productionGate());",
    "const open = launchedProduction(env, LAUNCH_APPROVAL);",
    'await checkDomain(env, "production", fetch);',
    "export function productionGate(approval: LaunchApproval | null = LAUNCH_APPROVAL) {\n  return () => launchedProduction(environment(), approval);\n}",
    "export function assertCapability(c: Capability, env = environment(), approval: LaunchApproval | null = LAUNCH_APPROVAL) {\n  if (allows(c, env, approval)) return;\n}",
    'const note = "the approval is checked against the checklist";',
  ])
    assert.deepEqual(launchApprovalViolations(file, `${code}\n`), [], code);
  // The approval's own file writes it, and the rule names what it looks for.
  assert.deepEqual(
    launchApprovalViolations(
      "lib/valo-core/src/launch-approval.ts",
      'export const LAUNCH_APPROVAL: LaunchApproval | null = { approvedOn: "2026-11-29", checklistSha256: "0" };\n',
    ),
    [],
  );
  // Every listed function takes the approval at that place, no other function takes one, and the repository
  // makes and passes none.
  assert.deepEqual(launchApprovalDeclarations(), LAUNCH_APPROVAL_PARAMETERS);
  assert.deepEqual(launchApprovalReport(), []);
});

// docs/architecture/live-payments.md: the owner's approval of live payments is kept as the launch's is.
test("product code makes no approval of live payments and passes none, so a real payment is taken only on the one in the code", () => {
  assert.deepEqual(
    OWNER_APPROVALS.map((approval) => [approval.constant, approval.file]),
    [
      ["LAUNCH_APPROVAL", "lib/valo-core/src/launch-approval.ts"],
      ["LIVE_PAYMENTS_APPROVAL", "lib/valo-core/src/live-payments-approval.ts"],
      ["LIVE_EMAIL_APPROVAL", "lib/valo-core/src/live-email-approval.ts"],
    ],
  );
  const file = "artifacts/api-server/src/modules/example/example.ts";
  const live = "reads the approval of live payments in the code";
  for (const [code, what] of [
    [
      'const approval = { approves: "live-payments", approvedOn: "2026-11-29", checklistSha256: "1".repeat(64) };',
      "writes an approval",
    ],
    [
      "const approval = JSON.parse(text) as LivePaymentsApproval;",
      "makes no value an approval of live payments",
    ],
    ["const approval = <LivePaymentsApproval | null>value;", "makes no value an approval of live payments"],
    ['if (allows("payments", env, LAUNCH_APPROVAL, approval)) charge();', `allows() ${live}`],
    ['assertCapability("payments", env, LAUNCH_APPROVAL, opened);', `assertCapability() ${live}`],
    [
      "const on = livePayments(env, LAUNCH_APPROVAL, { ...LIVE_PAYMENTS_APPROVAL });",
      `livePayments() ${live}`,
    ],
    // One approval never stands for the other.
    ["const on = livePayments(env, LAUNCH_APPROVAL, LAUNCH_APPROVAL);", `livePayments() ${live}`],
    [
      "const on = livePayments(env, LIVE_PAYMENTS_APPROVAL, LIVE_PAYMENTS_APPROVAL);",
      "livePayments() reads the approval in the code",
    ],
    ["const mode = paymentsMode(env, LAUNCH_APPROVAL, JSON.parse(text));", `paymentsMode() ${live}`],
    [
      "const config = rehearsalConfiguration(env, LAUNCH_APPROVAL, approved);",
      `rehearsalConfiguration() ${live}`,
    ],
    [
      "await scheduleLivePayments(query, env, install, LAUNCH_APPROVAL, approved);",
      `scheduleLivePayments() ${live}`,
    ],
    [
      "function open(approval: LivePaymentsApproval | null) { return livePayments(env, LAUNCH_APPROVAL, approval); }",
      "listed in LIVE_PAYMENTS_APPROVAL_PARAMETERS",
    ],
    [
      "export function paymentsMode(env = environment(), approval = LAUNCH_APPROVAL, payments: LivePaymentsApproval | null = null) {}",
      "defaults to LIVE_PAYMENTS_APPROVAL",
    ],
  ] as const) {
    const found = launchApprovalViolations(file, `${code}\n`);
    assert.equal(found.length, 1, code);
    assert.match(
      found[0]!,
      new RegExp(`^${file}:1 launch-approval .*${what.replace(/[()|]/g, "\\$&")}`),
      code,
    );
  }
  for (const code of [
    'if (allows("payments", env)) charge();',
    "const mode = paymentsMode();",
    "const on = livePayments(env, LAUNCH_APPROVAL, LIVE_PAYMENTS_APPROVAL);",
    "export function livePayments(env = environment(), approval: LaunchApproval | null = LAUNCH_APPROVAL, payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL) {\n  return payments !== null && launchedProduction(env, approval);\n}",
    "export function scheduleLivePayments(query: Query, env: Settings, install: Install, approval: LaunchApproval | null = LAUNCH_APPROVAL, payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL) {\n  return rehearsalConfiguration(env, approval, payments);\n}",
  ])
    assert.deepEqual(launchApprovalViolations(file, `${code}\n`), [], code);
  // The approval's own file writes it.
  assert.deepEqual(
    launchApprovalViolations(
      "lib/valo-core/src/live-payments-approval.ts",
      'export const LIVE_PAYMENTS_APPROVAL: LivePaymentsApproval | null = { approves: "live-payments", approvedOn: "2026-11-29", checklistSha256: "1" };\n',
    ),
    [],
  );
  // Every listed function takes the approval of live payments at that place, and no other function takes one.
  assert.deepEqual(
    launchApprovalDeclarations(repositoryRoot, OWNER_APPROVALS[1]),
    LIVE_PAYMENTS_APPROVAL_PARAMETERS,
  );
});

test("product code puts no text into a page as HTML, and hands a browser HTML only where it is reviewed (SEC-003)", () => {
  const screen = "artifacts/valo/src/screens/example.tsx";
  for (const [code, what] of [
    ["element.innerHTML = note;", "innerHTML"],
    ["element.outerHTML += note;", "outerHTML"],
    ['element.insertAdjacentHTML("beforeend", note);', "insertAdjacentHTML()"],
    ["const part = range.createContextualFragment(note);", "createContextualFragment()"],
    ["document.write(note);", "document.write()"],
    ["document.writeln(note);", "document.writeln()"],
    ["await page.setContent(note);", "setContent()"],
    ['const frame = <iframe title="x" sandbox="" srcDoc={note} />;', "srcDoc"],
  ] as const) {
    const flagged = rawHtmlViolations(screen, code + "\n");
    assert.equal(flagged.length, 1, code);
    assert.ok(flagged[0]!.startsWith(`${screen}:1 raw-html ${what} `), flagged[0]);
  }
  // Text drawn as text, a state setter that happens to share a name, and reading HTML are not sinks.
  assert.deepEqual(
    rawHtmlViolations(
      screen,
      "const a = <p>{note}</p>; setContent(next); const b = element.innerHTML; element.textContent = note;\n",
    ),
    [],
  );
  // No product file hands a browser raw HTML now (PDFs compile directly from the AST), and a
  // reviewed entry still passes when explicitly granted.
  assert.deepEqual(RAW_HTML_ENTRIES, {});
  assert.deepEqual(
    rawHtmlViolations(screen, "await page.setContent(html);\n", { [screen]: "synthetic review" }),
    [],
  );
  assert.deepEqual(rawHtmlReport(), []);
});

test("product code builds no SQL from text but where it is reviewed, and each review counts its texts (SEC-003)", () => {
  const route = "artifacts/api-server/src/modules/documents/example.ts";
  for (const [code, what] of [
    ["await db.execute(sql.raw(`DELETE FROM ${table}`));", "sql.raw()"],
    ["await db.execute(sql.raw(text));", "sql.raw()"],
    ["await pool.query(`SELECT * FROM valo_tasks WHERE title = '${title}'`);", "a query built from text"],
    ['await client.query("SELECT * FROM " + table, []);', "a query built from text"],
  ] as const) {
    const flagged = rawSqlViolations(route, code + "\n");
    assert.equal(flagged.length, 1, code);
    assert.ok(flagged[0]!.startsWith(`${route}:1 raw-sql ${what} `), flagged[0]);
  }
  // Values passed as parameters, through Drizzle's sql template or a fixed text, build no SQL.
  assert.deepEqual(
    rawSqlViolations(
      route,
      'await db.execute(sql`SELECT * FROM valo_tasks WHERE title = ${title}`);\nawait pool.query("SELECT 1 WHERE $1", [x]);\nawait db.execute(sql.raw("SET LOCAL statement_timeout = 1000"));\n',
    ),
    [],
  );
  // A reviewed file passes with as many texts as its review gives, and fails with another number.
  const [reviewed, entry] = Object.entries(RAW_SQL_ENTRIES).find(([, e]) => e.texts === 1)!;
  const one = "await pool.query(`SELECT count(*) FROM ${table}`);\n";
  assert.deepEqual(rawSqlViolations(reviewed, one), []);
  assert.equal(entry.texts, 1);
  assert.deepEqual(rawSqlViolations(reviewed, one + one), [
    `${reviewed} raw-sql builds 2 SQL text(s) while it runs; its review lists 1, so review the change`,
  ]);
  assert.deepEqual(rawSqlReport(), []);
});

test("product code starts no shell: no exec or execSync from child_process, and no shell option (small hardening, part 4)", () => {
  const command = "artifacts/api-server/src/scripts/example.ts";
  for (const [code, what] of [
    ['import { exec } from "node:child_process";', "exec() from child_process"],
    ['import { execSync as run } from "child_process";', "execSync() from child_process"],
    ['import * as processes from "node:child_process";\nprocesses.exec(line);', "exec() from child_process"],
    [
      'import processes from "node:child_process";\nprocesses.execSync(line);',
      "execSync() from child_process",
    ],
    ['const { exec } = await import("node:child_process");', "exec() from child_process"],
    ['const processes = require("child_process");\nprocesses.exec(line);', "exec() from child_process"],
    ['require("node:child_process").execSync(line);', "execSync() from child_process"],
    [
      'import { spawn } from "node:child_process";\nspawn("ls", [folder], { shell: true });',
      "a shell option",
    ],
    [
      'import { execFile } from "node:child_process";\nexecFile("ls", [], { "shell": "/bin/sh" });',
      "a shell option",
    ],
    [
      'import { execFile } from "node:child_process";\nconst options = { shell };\nawait promisify(execFile)("ls", [], options);',
      "a shell option",
    ],
  ] as const) {
    const flagged = noShellViolations(command, code + "\n");
    assert.equal(flagged.length, 1, code);
    assert.match(
      flagged[0]!,
      new RegExp(`^${command}:\\d+ no-shell ${what.replace(/[()]/g, "\\$&")} `),
      flagged[0],
    );
  }
  // A program started with its arguments as a list, a local wrapper named exec, and a `shell` key in a
  // file that starts no process are not shells.
  assert.deepEqual(
    noShellViolations(
      command,
      'import { execFile, spawn, spawnSync, fork } from "node:child_process";\nconst exec = promisify(execFile);\nawait exec("git", ["status"]);\nspawn(process.execPath, [script], { stdio: "inherit" });\n',
    ),
    [],
  );
  assert.deepEqual(
    noShellViolations("artifacts/valo/src/components/example.tsx", 'const a = { shell: "site" };\n'),
    [],
  );
  // Plain JavaScript modules are read too.
  assert.equal(
    noShellViolations("lib/db/scripts/example.mjs", 'import { exec } from "node:child_process";\n').length,
    1,
  );
  assert.deepEqual(noShellReport(), []);
});

test("the repository has no silent catches, no import cycles and no unreviewed binding checks", () => {
  assert.deepEqual(silentCatchReport(), []);
  assert.deepEqual(workspaceActorReport(), []);
  assert.deepEqual(inferenceBindingReport(), []);
  const graph = apiImportGraph();
  assert.ok(graph.size > 100, "the API import graph was actually read");
  assert.deepEqual(importCycles(graph), []);
  assert.deepEqual(cycleViolations(graph), []);
  assert.deepEqual(moduleBoundaryViolations(graph), []);
  assert.deepEqual(publicServerViolations(), []);
  assert.deepEqual(webFormattingReport(), []);
  assert.ok(
    publicServerEntries().includes("artifacts/valo/src/server/public-api.ts"),
    "the public pages' server code was read",
  );
  assert.ok(
    [...graph.keys()].some((file) => file.includes("/modules/ai/")),
    "the ai module was read",
  );
  assert.ok(
    graph.has("artifacts/api-server/src/test-support/valo-test-fixtures.ts"),
    "the synthetic fixture that came from lib is still read like the code",
  );
  assert.ok(
    graph.has("artifacts/api-server/src/test-support/runtime-processes.ts"),
    "the rehearsal drills' process helpers that came from src/scripts are still read like the code",
  );
});
