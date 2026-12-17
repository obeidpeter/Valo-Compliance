import ts from "typescript";
import { repositoryRoot } from "../repository";
import { apiProductReport, lineOf, parseTsx } from "./shared";

/** HTTP code: routes, middlewares, `*-http.ts` handlers and the app itself. */
export const isHttpSource = (path: string) =>
  /^artifacts\/api-server\/src\/(routes|middlewares)\//.test(path) ||
  /^artifacts\/api-server\/src\/lib\/[^/]+-http\.ts$/.test(path) ||
  path === "artifacts/api-server/src/app.ts";

/**
 * The only code that may enter a workspace's database scope (runInWorkspaceScope): the
 * identity middleware, for the workspace it resolved from the membership; background
 * work, for the workspace of the stored record it processes; and the unsubscribe link's
 * action, for the workspace a link Valo signed names. A new caller needs review.
 */
export const WORKSPACE_SCOPE_ENTRIES = [
  "artifacts/api-server/src/middlewares/valo-identity.ts",
  "artifacts/api-server/src/modules/exports/valo-exports.ts",
  "artifacts/api-server/src/modules/privacy/valo-privacy-processing.ts",
  "artifacts/api-server/src/modules/tasks/valo-reminder-worker.ts",
  "artifacts/api-server/src/modules/tasks/reminder-unsubscribe.ts",
  "artifacts/api-server/src/modules/messages/valo-message-dispatcher.ts",
  "artifacts/api-server/src/modules/messages/valo-email-events.ts",
  "artifacts/api-server/src/modules/privacy/valo-workspace-export-jobs.ts",
  "artifacts/api-server/src/modules/privacy/valo-privacy-requester.ts",
];

/** The only file that may leave an active customer workspace scope to run inline export service work. */
export const WORKSPACE_SCOPE_SERVICE_EXIT_ENTRY = "artifacts/api-server/src/modules/exports/valo-exports.ts";

/**
 * workspace-actor: a workspace named by the browser must never become the workspace a
 * request acts in (see platform/workspace-context.ts). HTTP code may not create an
 * actor, cast to WorkspaceActor, or write a `workspaceId` in an object literal. No
 * code may copy an actor while changing its workspace or identity.
 * `workspaceActorFromMembership` belongs to resolveWorkspace alone, and only the files in
 * WORKSPACE_SCOPE_ENTRIES may enter a workspace scope.
 */
export function workspaceActorViolations(path: string, text: string): string[] {
  if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path)) return [];
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const http = isHttpSource(path);
  const report = (node: ts.Node, message: string) =>
    violations.push(`${path}:${lineOf(source, node.getStart(source))} workspace-actor ${message}`);
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      if (http && node.text === "workspaceActorFromRecord")
        report(node, "HTTP code may not create a workspace actor from a record");
      if (
        node.text === "workspaceActorFromMembership" &&
        path !== "artifacts/api-server/src/modules/workspaces/valo-workspaces.ts" &&
        path !== "artifacts/api-server/src/platform/workspace-context.ts"
      )
        report(node, "only resolveWorkspace may issue an actor from a membership");
      if (node.text === "runInWorkspaceScope" && !WORKSPACE_SCOPE_ENTRIES.includes(path))
        report(node, "only the reviewed entries in WORKSPACE_SCOPE_ENTRIES may enter a workspace scope");
      if (node.text === "exitWorkspaceScopeForServiceWork" && path !== WORKSPACE_SCOPE_SERVICE_EXIT_ENTRY)
        report(node, "only modules/exports/valo-exports.ts may leave a workspace scope for service work");
    }
    if (
      http &&
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      ts.isTypeReferenceNode(node.type) &&
      node.type.typeName.getText(source) === "WorkspaceActor"
    )
      report(node, "HTTP code may not cast a value to WorkspaceActor");
    if (ts.isObjectLiteralExpression(node)) {
      const named = (property: ts.ObjectLiteralElementLike) =>
        (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
        ["workspaceId", "identityId"].includes(property.name.getText(source).replace(/["']/g, ""));
      const spreadsActor = node.properties.some(
        (property) =>
          ts.isSpreadAssignment(property) && /(^|\.)\w*[aA]ctor$/.test(property.expression.getText(source)),
      );
      if (spreadsActor && node.properties.some(named))
        report(node, "do not change the workspace or identity of an existing actor");
    }
    if (http && ts.isObjectLiteralExpression(node))
      for (const property of node.properties)
        if (
          (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
          property.name.getText(source).replace(/["']/g, "") === "workspaceId"
        )
          report(property, "HTTP code may not write a workspaceId; use the server-issued actor");
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function workspaceActorReport(root = repositoryRoot): string[] {
  return apiProductReport(root, workspaceActorViolations);
}

/**
 * The only code that may hand the inference dispatcher the checks that compare approved work
 * with the current code (provideFiniteWorkBindings): the operator commands that run approved
 * inference work. A new caller needs review.
 */
export const FINITE_WORK_BINDING_ENTRIES = [
  "artifacts/api-server/src/scripts/finite-customer-evaluation.ts",
  "artifacts/api-server/src/scripts/finite-inference-run.ts",
];

/**
 * inference-bindings: outside its own module, provideFiniteWorkBindings may appear only in the
 * entries in FINITE_WORK_BINDING_ENTRIES, and there only as a call that passes the real
 * assertFiniteWorkBindings, or where it is destructured from the module. Tests may pass
 * stand-ins.
 */
export function inferenceBindingViolations(path: string, text: string): string[] {
  if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path) || !text.includes("provideFiniteWorkBindings"))
    return [];
  if (path === "artifacts/api-server/src/modules/ai/managed-inference.ts") return [];
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const report = (node: ts.Node, message: string) =>
    violations.push(`${path}:${lineOf(source, node.getStart(source))} inference-bindings ${message}`);
  const entry = FINITE_WORK_BINDING_ENTRIES.includes(path);
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node.text === "provideFiniteWorkBindings") {
      const parent = node.parent;
      const call = ts.isCallExpression(parent) && parent.expression === node ? parent : undefined;
      const destructured = ts.isBindingElement(parent) && parent.name === node && !parent.propertyName;
      if (!entry)
        report(
          node,
          "only the reviewed entries in FINITE_WORK_BINDING_ENTRIES may provide work-binding checks",
        );
      else if (call) {
        const [checks] = call.arguments;
        if (
          call.arguments.length !== 1 ||
          !checks ||
          !ts.isIdentifier(checks) ||
          checks.text !== "assertFiniteWorkBindings"
        )
          report(node, "provide the real assertFiniteWorkBindings");
      } else if (!destructured)
        report(node, "call provideFiniteWorkBindings directly; do not pass it on or rename it");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function inferenceBindingReport(root = repositoryRoot): string[] {
  return apiProductReport(root, inferenceBindingViolations);
}

/** The one file that releases a content version, on the publisher's own database connection. */
export const PUBLISHER_CONNECTION_ENTRY =
  "artifacts/api-server/src/modules/publication/publication-publisher.ts";

/**
 * publisher-connection (decision 0017): the database publishes a content version only in a session
 * that logged in as the publisher. `publisherDb` opens such a session, so it may be named only by
 * the publisher itself. Any other code that reached for it could publish past the gates. Tests
 * may name it, to stand in for it or to check the boundary.
 */
export function publisherConnectionViolations(path: string, text: string): string[] {
  return serviceConnectionViolations(path, text, {
    rule: "publisher-connection",
    names: ["publisherDb"],
    entries: [PUBLISHER_CONNECTION_ENTRY],
    message: "only the publisher may use the publisher's database connection",
  });
}

export function publisherConnectionReport(root = repositoryRoot): string[] {
  return apiProductReport(root, publisherConnectionViolations);
}

/**
 * The files that may name drafting's own database connection: the three drafting paths
 * (docs/architecture/service-logins.md, part 1), the check that drafting can log in, and the record of
 * drafting's own AI attempt.
 */
export const DRAFTER_CONNECTION_ENTRIES = [
  "artifacts/api-server/src/modules/ai-lanes/inference-reviewed-publication.ts",
  "artifacts/api-server/src/modules/editorial/guidance-preparation.ts",
  // A template that states the law is kept as a candidate, as a guide is
  // (docs/architecture/reviewed-route.md, part 4): its preparer keeps the candidate on drafting's
  // connection through guidance-preparation.ts, which prepares both.
  "artifacts/api-server/src/modules/editorial/law-template-preparation.ts",
  "artifacts/api-server/src/modules/editorial/operational-authoring.ts",
  "artifacts/api-server/src/modules/editorial/operational-preparation.ts",
  // A rule prepared for the reviewed route is kept as a candidate, as a guide is
  // (docs/architecture/reviewed-route.md, part 3).
  "artifacts/api-server/src/modules/editorial/reviewed-rule-preparation.ts",
  "artifacts/api-server/src/modules/publication/drafting-login.ts",
];

/** The one file that records an AI review's attempt, on review's own database connection (part 2). */
export const REVIEWER_CONNECTION_ENTRIES = [
  "artifacts/api-server/src/modules/editorial/operational-review.ts",
];

/** Reports each naming of a service login's connection outside the files that may use it. */
function serviceConnectionViolations(
  path: string,
  text: string,
  service: { rule: string; names: readonly string[]; entries: readonly string[]; message: string },
): string[] {
  if (!/\.tsx?$/.test(path) || /\.test\.tsx?$/.test(path) || !service.names.some((n) => text.includes(n)))
    return [];
  if (service.entries.includes(path)) return [];
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && service.names.includes(node.text))
      violations.push(`${path}:${lineOf(source, node.getStart(source))} ${service.rule} ${service.message}`);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

/**
 * drafter-connection (docs/architecture/service-logins.md, part 1; SEC-006): the database adds a content
 * version or a prepared candidate, and records a drafting attempt, only in a session that logged in as
 * the drafting login. `drafterDb` and `drafterLogin` open such a session, so they may be named only by
 * the drafting paths and the check that drafting can log in. Any other code that reached for them could
 * add content past the preparers' checks. Tests and their fixtures may name them, to stand in for them,
 * to add synthetic content or to check the boundary.
 */
export function drafterConnectionViolations(path: string, text: string): string[] {
  return serviceConnectionViolations(path, text, {
    rule: "drafter-connection",
    names: ["drafterDb", "drafterLogin"],
    entries: DRAFTER_CONNECTION_ENTRIES,
    message: "only the drafting paths may use drafting's database connection",
  });
}

export function drafterConnectionReport(root = repositoryRoot): string[] {
  return apiProductReport(root, drafterConnectionViolations);
}

/**
 * reviewer-connection (docs/architecture/service-logins.md, part 2; SEC-006): the database records and
 * updates an AI review's attempt only in a session that logged in as the review login. `reviewerDb` and
 * `reviewerLogin` open such a session, so they may be named only by the code that records a review's
 * attempt. Any other code that reached for them could record a review that was never run. Tests may
 * name them, to stand in for them or to check the boundary.
 */
export function reviewerConnectionViolations(path: string, text: string): string[] {
  return serviceConnectionViolations(path, text, {
    rule: "reviewer-connection",
    names: ["reviewerDb", "reviewerLogin"],
    entries: REVIEWER_CONNECTION_ENTRIES,
    message: "only the review's record may use review's database connection",
  });
}

export function reviewerConnectionReport(root = repositoryRoot): string[] {
  return apiProductReport(root, reviewerConnectionViolations);
}

/**
 * The files that may name the drafting assistant's call under the standing daily allowance (decision
 * 0021): where it is defined, and the drafting service, its one caller.
 */
export const DRAFTING_ALLOWANCE_ENTRIES = [
  "artifacts/api-server/src/modules/ai/standing-drafting.ts",
  "artifacts/api-server/src/modules/ai-lanes/valo-customer-ai.ts",
];

/**
 * drafting-allowance (decision 0021): `standingDraftingCompletion` asks the drafting assistant's model
 * under the owner's standing daily allowance, so it may be named only where it is defined and by the
 * drafting service, which reserves each attempt for a draft of the customer's own workspace after that
 * service's own checks. Any other caller could spend the allowance past them. Tests may name it, to
 * stand in for it or to check the boundary.
 */
export function draftingAllowanceViolations(path: string, text: string): string[] {
  return serviceConnectionViolations(path, text, {
    rule: "drafting-allowance",
    names: ["standingDraftingCompletion"],
    entries: DRAFTING_ALLOWANCE_ENTRIES,
    message: "only the drafting service may ask the model under the standing daily allowance",
  });
}

export function draftingAllowanceReport(root = repositoryRoot): string[] {
  return apiProductReport(root, draftingAllowanceViolations);
}
