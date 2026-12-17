import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { apiImportGraph, cycleViolations, moduleBoundaryViolations } from "./architecture/api-graph";
import {
  drafterConnectionReport,
  draftingAllowanceReport,
  inferenceBindingReport,
  publisherConnectionReport,
  reviewerConnectionReport,
  workspaceActorReport,
} from "./architecture/connections";
import { noShellReport, rawHtmlReport, rawSqlReport, silentCatchReport } from "./architecture/hostile-input";
import { deploymentMarkerReport, profileCheckReport } from "./architecture/profile";
import {
  SOURCE_ROOTS,
  isProductSource,
  libraryDirs,
  lineOf,
  parse,
  posixRelative,
  productSourceUnder,
  sourceFiles,
} from "./architecture/shared";
import { publicServerViolations, webFormattingReport } from "./architecture/web";
import { repositoryRoot } from "./repository";

/**
 * Repository rules that the formatter and compiler cannot express. Each rule
 * returns violations as "path:line rule message" strings so CI output is stable.
 * This file runs every rule and holds the two that exempt it by its own path,
 * history-reseed and launch-approval; the others live by family in ./architecture,
 * in the file named beside each rule.
 *
 * - silent-catch (architecture/hostile-input.ts): an empty catch block, or a
 *   `.catch()` handler that does nothing, must carry a comment explaining why the
 *   error is ignored. A catch that records, returns or rethrows a failure is
 *   handling it.
 * - import-cycle (architecture/api-graph.ts): no import cycles between API source
 *   files, counting type-only and lazy imports.
 * - workspace-actor (architecture/connections.ts): see workspaceActorViolations.
 * - inference-bindings (architecture/connections.ts): see inferenceBindingViolations.
 * - publisher-connection (architecture/connections.ts): see publisherConnectionViolations.
 * - drafter-connection (architecture/connections.ts): see drafterConnectionViolations.
 * - reviewer-connection (architecture/connections.ts): see reviewerConnectionViolations.
 * - drafting-allowance (architecture/connections.ts): see draftingAllowanceViolations.
 * - module-boundary (architecture/api-graph.ts): see moduleBoundaryViolations.
 * - public-server (architecture/web.ts): see publicServerViolations.
 * - web-formatting (architecture/web.ts): see webFormattingViolations.
 * - history-reseed (this file): see historyReseedViolations.
 * - deployment-marker (architecture/profile.ts): see deploymentMarkerViolations.
 * - profile-capability (architecture/profile.ts): see profileCheckViolations.
 * - launch-approval (this file): see launchApprovalViolations.
 * - raw-html (architecture/hostile-input.ts): see rawHtmlViolations.
 * - raw-sql (architecture/hostile-input.ts): see rawSqlViolations.
 * - no-shell (architecture/hostile-input.ts): see noShellViolations.
 */

export {
  apiImportGraph,
  cycleViolations,
  importCycles,
  moduleBoundaryViolations,
} from "./architecture/api-graph";
export {
  DRAFTER_CONNECTION_ENTRIES,
  DRAFTING_ALLOWANCE_ENTRIES,
  FINITE_WORK_BINDING_ENTRIES,
  PUBLISHER_CONNECTION_ENTRY,
  REVIEWER_CONNECTION_ENTRIES,
  WORKSPACE_SCOPE_ENTRIES,
  WORKSPACE_SCOPE_SERVICE_EXIT_ENTRY,
  drafterConnectionReport,
  drafterConnectionViolations,
  draftingAllowanceReport,
  draftingAllowanceViolations,
  inferenceBindingReport,
  inferenceBindingViolations,
  isHttpSource,
  publisherConnectionReport,
  publisherConnectionViolations,
  reviewerConnectionReport,
  reviewerConnectionViolations,
  workspaceActorReport,
  workspaceActorViolations,
} from "./architecture/connections";
export {
  RAW_HTML_ENTRIES,
  RAW_SQL_ENTRIES,
  noShellReport,
  noShellViolations,
  rawHtmlReport,
  rawHtmlViolations,
  rawSqlReport,
  rawSqlViolations,
  silentCatchReport,
  silentCatchViolations,
} from "./architecture/hostile-input";
export {
  DEPLOYMENT_MARKER_ENTRIES,
  PROFILE_CHECK_ENTRIES,
  apiImageEntries,
  deploymentMarkerReport,
  deploymentMarkerViolations,
  imageOperatorScripts,
  profileCheckReport,
  profileCheckViolations,
  profileReads,
} from "./architecture/profile";
export {
  WEB_FORMATTER,
  publicServerEntries,
  publicServerViolations,
  webFormattingReport,
  webFormattingViolations,
} from "./architecture/web";
export { repositoryRoot };

export const HISTORY_RESEED = "valo_history_digest_reseed";
const HISTORY_RESEED_RULE = "scripts/src/valo/architecture-check.ts";

/**
 * history-reseed (ADM-009, docs/architecture/audit-trail.md): only a migration that changes a
 * history's columns reseeds its digest, in that migration's transaction. Product code never names the
 * reseed function, so the application cannot rewrite a digest to hide a change to its history.
 */
export function historyReseedViolations(path: string, text: string): string[] {
  if (path === HISTORY_RESEED_RULE || !text.includes(HISTORY_RESEED)) return [];
  return text
    .split("\n")
    .flatMap((line, index) =>
      line.includes(HISTORY_RESEED)
        ? [`${path}:${index + 1} history-reseed only a migration reseeds a history's digest`]
        : [],
    );
}

export function historyReseedReport(root = repositoryRoot): string[] {
  return SOURCE_ROOTS.flatMap((dir) =>
    sourceFiles(join(root, dir), isProductSource).flatMap((file) =>
      historyReseedViolations(posixRelative(root, file), readFileSync(file, "utf8")),
    ),
  );
}

/** The functions that take the owner's approval of the launch, each with the place of that parameter. Product
 * code passes them no approval, so each reads LAUNCH_APPROVAL, and only a test passes another. */
export const LAUNCH_APPROVAL_PARAMETERS: Record<string, number> = {
  launchedProduction: 1,
  allows: 2,
  assertCapability: 2,
  productionGate: 0,
  checkDomain: 3,
  verifyRuntimeDatabase: 2,
  recordIdentityKeys: 3,
  launchProductionDatabase: 3,
  launchedSite: 1,
  livePayments: 1,
  rehearsalConfiguration: 1,
  scheduleLivePayments: 3,
  syncOperationalSchedules: 3,
  paymentsSwitchedOn: 1,
  paymentsMode: 1,
  liveEmail: 1,
  portableEmailProfile: 1,
  emailWebhooksAllowed: 1,
  portableResendConfig: 1,
};
/** The same for the owner's approval of live payments (docs/architecture/live-payments.md): each reads
 * LIVE_PAYMENTS_APPROVAL, and only a test passes another. */
export const LIVE_PAYMENTS_APPROVAL_PARAMETERS: Record<string, number> = {
  allows: 3,
  assertCapability: 3,
  livePayments: 2,
  rehearsalConfiguration: 2,
  scheduleLivePayments: 4,
  syncOperationalSchedules: 4,
  paymentsSwitchedOn: 2,
  paymentsMode: 2,
};
/** The same for the owner's approval of live production email: each reads LIVE_EMAIL_APPROVAL, and only a
 * test passes another. */
export const LIVE_EMAIL_APPROVAL_PARAMETERS: Record<string, number> = {
  liveEmail: 2,
  portableEmailProfile: 2,
  emailWebhooksAllowed: 2,
  portableResendConfig: 2,
};
/** An approval of the owner's that product code reads from lib/valo-core and never makes or passes on its own: its
 * type, the constant that holds it, its own file, the functions that take it and the words its violations use. */
export type OwnerApproval = {
  readonly type: string;
  readonly constant: string;
  readonly file: string;
  readonly parameters: Record<string, number>;
  readonly parametersName: string;
  readonly named: string;
  readonly reads: string;
};
export const OWNER_APPROVALS: readonly OwnerApproval[] = [
  {
    type: "LaunchApproval",
    constant: "LAUNCH_APPROVAL",
    file: "lib/valo-core/src/launch-approval.ts",
    parameters: LAUNCH_APPROVAL_PARAMETERS,
    parametersName: "LAUNCH_APPROVAL_PARAMETERS",
    named: "an approval of the launch",
    reads: "the approval in the code",
  },
  {
    type: "LivePaymentsApproval",
    constant: "LIVE_PAYMENTS_APPROVAL",
    file: "lib/valo-core/src/live-payments-approval.ts",
    parameters: LIVE_PAYMENTS_APPROVAL_PARAMETERS,
    parametersName: "LIVE_PAYMENTS_APPROVAL_PARAMETERS",
    named: "an approval of live payments",
    reads: "the approval of live payments in the code",
  },
  {
    type: "LiveEmailApproval",
    constant: "LIVE_EMAIL_APPROVAL",
    file: "lib/valo-core/src/live-email-approval.ts",
    parameters: LIVE_EMAIL_APPROVAL_PARAMETERS,
    parametersName: "LIVE_EMAIL_APPROVAL_PARAMETERS",
    named: "an approval of live email",
    reads: "the approval of live email in the code",
  },
];
const LAUNCH_APPROVAL_RULE = "scripts/src/valo/architecture-check.ts";

const mentionsApproval = (type: ts.Node, name: string): boolean =>
  (ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === name) ||
  (ts.forEachChild(type, (child) => (mentionsApproval(child, name) ? true : undefined)) ?? false);

function declaredName(fn: ts.SignatureDeclaration): string | undefined {
  if ((ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) && fn.name && ts.isIdentifier(fn.name))
    return fn.name.text;
  if (
    (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
    ts.isVariableDeclaration(fn.parent) &&
    ts.isIdentifier(fn.parent.name)
  )
    return fn.parent.name.text;
  return undefined;
}

/** Whether an argument hands on the approval its own function was given, or the one in the code. */
function forwardsApproval(argument: ts.Expression, approval: OwnerApproval): boolean {
  if (!ts.isIdentifier(argument)) return false;
  if (argument.text === approval.constant) return true;
  for (let node: ts.Node | undefined = argument.parent; node; node = node.parent)
    if (ts.isFunctionLike(node))
      for (const parameter of node.parameters)
        if (
          ts.isIdentifier(parameter.name) &&
          parameter.name.text === argument.text &&
          parameter.type &&
          mentionsApproval(parameter.type, approval.type)
        )
          return true;
  return false;
}

/**
 * launch-approval (docs/architecture/launch-change.md, docs/architecture/live-payments.md, docs/architecture/messages.md):
 * the owner's approval of the launch is LAUNCH_APPROVAL, of live payments LIVE_PAYMENTS_APPROVAL and of live email
 * LIVE_EMAIL_APPROVAL, each in its own file in lib/valo-core, and product code makes no other. Outside those files and the tests, it names no `checklistSha256`, makes no value
 * an approval by assertion, passes a function that takes one no approval but the one its own caller was given or
 * the one in the code, and declares no parameter of an approval's type but the listed ones, each defaulting to the
 * approval in the code. So production opens, and takes a real payment, only when the approval in the code is the
 * owner's, which a test checks against the checklist's text.
 */
export function launchApprovalViolations(path: string, text: string): string[] {
  if (path === LAUNCH_APPROVAL_RULE || OWNER_APPROVALS.some((approval) => approval.file === path)) return [];
  const names = [...new Set(OWNER_APPROVALS.flatMap((approval) => Object.keys(approval.parameters)))];
  const types = OWNER_APPROVALS.map((approval) => approval.type);
  if (!new RegExp(`checklistSha256|${types.join("|")}|\\b(${names.join("|")})\\(`).test(text)) return [];
  const source = parse(path, text);
  const violations: string[] = [];
  const flag = (node: ts.Node, what: string) =>
    violations.push(`${path}:${lineOf(source, node.getStart(source))} launch-approval ${what}`);
  const visit = (node: ts.Node) => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === "checklistSha256")
      flag(node, "only an approval's own file writes an approval of the owner's");
    else if (
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node)
    ) {
      for (const approval of OWNER_APPROVALS)
        if (mentionsApproval(node.type, approval.type)) flag(node, `makes no value ${approval.named}`);
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : undefined;
      for (const approval of OWNER_APPROVALS) {
        const place = name === undefined ? undefined : approval.parameters[name];
        const argument = place === undefined ? undefined : node.arguments[place];
        if (argument && !forwardsApproval(argument, approval))
          flag(node, `${name}() reads ${approval.reads}, and only a test passes it another`);
      }
    } else if (ts.isParameter(node) && node.type) {
      for (const approval of OWNER_APPROVALS) {
        if (!mentionsApproval(node.type, approval.type)) continue;
        const fn = node.parent;
        const name = declaredName(fn);
        const listed =
          name !== undefined &&
          approval.parameters[name] === fn.parameters.indexOf(node) &&
          node.initializer !== undefined &&
          ts.isIdentifier(node.initializer) &&
          node.initializer.text === approval.constant;
        if (!listed)
          flag(
            node,
            `an approval parameter is listed in ${approval.parametersName} and defaults to ${approval.constant}`,
          );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

/** Where product code declares a parameter that takes the approval, by function and place. */
export function launchApprovalDeclarations(
  root = repositoryRoot,
  approval: OwnerApproval = OWNER_APPROVALS[0]!,
): Record<string, number> {
  const declared: Record<string, number> = {};
  for (const file of launchApprovalFiles(root)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes(approval.type)) continue;
    const source = parse(file, text);
    const visit = (node: ts.Node) => {
      if (ts.isParameter(node) && node.type && mentionsApproval(node.type, approval.type)) {
        const name = declaredName(node.parent);
        if (name !== undefined) declared[name] = node.parent.parameters.indexOf(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return declared;
}

const launchApprovalFiles = (root: string) =>
  productSourceUnder(root, [
    "artifacts/api-server/src",
    "artifacts/valo/src",
    "artifacts/valo/app",
    ...libraryDirs(root),
    "scripts/src",
  ]);

export function launchApprovalReport(root = repositoryRoot): string[] {
  return launchApprovalFiles(root).flatMap((file) =>
    launchApprovalViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const graph = apiImportGraph();
  const violations = [
    ...silentCatchReport(),
    ...cycleViolations(graph),
    ...workspaceActorReport(),
    ...inferenceBindingReport(),
    ...publisherConnectionReport(),
    ...drafterConnectionReport(),
    ...reviewerConnectionReport(),
    ...draftingAllowanceReport(),
    ...moduleBoundaryViolations(graph),
    ...publicServerViolations(),
    ...webFormattingReport(),
    ...historyReseedReport(),
    ...deploymentMarkerReport(),
    ...profileCheckReport(),
    ...launchApprovalReport(),
    ...rawHtmlReport(),
    ...rawSqlReport(),
    ...noShellReport(),
  ];
  for (const violation of violations) process.stdout.write(`${violation}\n`);
  process.stdout.write(`architecture check: ${violations.length} violation(s)\n`);
  if (violations.length) process.exitCode = 1;
}
