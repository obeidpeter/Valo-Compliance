import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { repositoryRoot } from "../repository";
import { apiImportGraph } from "./api-graph";
import { isProductSource, lineOf, parse, parseTsx, posixRelative, sourceFiles } from "./shared";

/** The files that may read the host's deployment markers by name: the helper that reads them all, the
 * settings registry, and the activation's fingerprint of the configuration. */
export const DEPLOYMENT_MARKER_ENTRIES = [
  "artifacts/api-server/src/platform/valo-development-runtime.ts",
  "artifacts/api-server/src/platform/settings.ts",
  "artifacts/api-server/src/platform/valo-runtime-activation.ts",
];

/**
 * deployment-marker: a deployment is told by any REPLIT_DEPLOYMENT variable, or one whose name starts
 * REPLIT_DEPLOYMENT_, so the API's code asks for a capability (`allows`, platform/profile-capabilities.ts)
 * or `deploymentMarked` (platform/valo-development-runtime.ts), which read them all, and never reads one
 * by its name: a check
 * of the exact name alone lets a deployment that sets only another of them pass as development. It reads
 * the operator commands the API image holds as well; the other operator scripts keep their own.
 */
export function deploymentMarkerViolations(path: string, text: string): string[] {
  if (DEPLOYMENT_MARKER_ENTRIES.includes(path) || !text.includes("REPLIT_DEPLOYMENT")) return [];
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const marker = /^REPLIT_DEPLOYMENT(_[A-Z0-9_]*)?$/;
  const visit = (node: ts.Node) => {
    if (
      (ts.isPropertyAccessExpression(node) && marker.test(node.name.text)) ||
      (ts.isStringLiteralLike(node) && marker.test(node.text))
    )
      violations.push(
        `${path}:${lineOf(source, node.getStart(source))} deployment-marker read a deployment through a capability or deploymentMarked, which read every marker`,
      );
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

const BUILD = "artifacts/api-server/build.mjs";

/** The API image's entry points, as its build names them: each must be `path.resolve(artifactDir, "…")`,
 * and a build the check cannot read that way fails it, so no entry goes unread. */
export function apiImageEntries(root = repositoryRoot): string[] {
  const source = parse(BUILD, readFileSync(join(root, BUILD), "utf8"));
  const entries: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAssignment(node) && node.name.getText(source) === "entryPoints") {
      if (!ts.isObjectLiteralExpression(node.initializer))
        throw Error(`${BUILD}: entryPoints is not an object`);
      for (const entry of node.initializer.properties) {
        const call = ts.isPropertyAssignment(entry) ? entry.initializer : undefined;
        const file =
          call &&
          ts.isCallExpression(call) &&
          call.expression.getText(source) === "path.resolve" &&
          call.arguments.length === 2 &&
          call.arguments[0]!.getText(source) === "artifactDir"
            ? call.arguments[1]
            : undefined;
        if (!file || !ts.isStringLiteral(file))
          throw Error(`${BUILD}: an entry point the check cannot read: ${entry.getText(source)}`);
        entries.push(`artifacts/api-server/${file.text}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (!entries.length) throw Error(`${BUILD}: no entry points`);
  return entries;
}

/** The operator scripts in src/scripts that the API image holds: the commands its build names, and any
 * script the image's code imports. The others are development tooling, outside the image, and keep
 * their own checks (AGENTS.md, section 8). */
export function imageOperatorScripts(root = repositoryRoot): Set<string> {
  const graph = apiImportGraph(root);
  const queue = apiImageEntries(root);
  for (const entry of queue)
    if (!graph.has(entry)) throw Error(`${BUILD} names ${entry}, which is not the API's product source`);
  const reached = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    for (const next of graph.get(file) ?? []) queue.push(next);
  }
  return new Set([...reached].filter((file) => file.includes("/src/scripts/")));
}

/** The API's product source in the image, which the deployment-marker and profile-capability reports
 * read: all of it but the operator scripts outside the image. */
function imageSource(root: string): string[] {
  const image = imageOperatorScripts(root);
  return sourceFiles(join(root, "artifacts/api-server/src"), isProductSource).filter((file) => {
    const path = posixRelative(root, file);
    return !path.includes("/src/scripts/") || image.has(path);
  });
}

export function deploymentMarkerReport(root = repositoryRoot): string[] {
  return imageSource(root).flatMap((file) =>
    deploymentMarkerViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
}

/** The files of the API that may read the profile itself, each with why. Every other guard asks
 * `allows` or `assertCapability` (platform/profile-capabilities.ts) for its capability. */
export const PROFILE_CHECK_ENTRIES: Record<string, string> = {
  "artifacts/api-server/src/platform/valo-development-runtime.ts":
    "names the profile from NODE_ENV, VALO_ENVIRONMENT and the deployment markers",
  "artifacts/api-server/src/platform/profile-capabilities.ts": "the table of each profile's capabilities",
  "artifacts/api-server/src/platform/valo-runtime-activation.ts":
    "start-up checks each profile's own configuration and database",
  "artifacts/api-server/src/platform/valo-production-readiness.ts":
    "the deployed preflight needs a production build",
  "artifacts/api-server/src/platform/valo-storage-scope.ts":
    "each profile keeps its private files under a root of its own",
  "artifacts/api-server/src/platform/synthetic-identities.ts": "staging lets in only test accounts",
  "artifacts/api-server/src/platform/logger.ts": "a production build writes its log without colour",
  "artifacts/api-server/src/platform/production-gate.ts":
    "the gate: a production build serves only the health check, unless it is staging",
  "artifacts/api-server/src/middlewares/clerkProxyMiddleware.ts":
    "the sign-in provider's proxy, which its production instances need, runs in a production build",
  "artifacts/api-server/src/scripts/production-bootstrap.ts":
    "the empty database's bootstrap runs only in the profile its command names",
  "artifacts/api-server/src/scripts/production-preflight.ts":
    "an activation's preflight runs only in the profile it is for: the rehearsal's or staging's",
  "artifacts/api-server/src/scripts/host-compatibility.ts":
    "only a deployed profile has a host to check, and each checks it in its own configuration",
  "artifacts/api-server/src/scripts/export-retention-inventory.ts":
    "the retention inventory runs in a development or a production build, and labels its target by which",
};

/**
 * profile-capability: what each profile may do is in one table, PROFILE_CAPABILITIES
 * (platform/profile-capabilities.ts; docs/architecture/launch-profiles.md), so the API's code asks
 * `allows` or `assertCapability` for a capability and never checks for development itself: it calls
 * neither `assertDevelopmentRuntime`, `isDevelopmentRuntime` nor `runtimeProfile`, and reads neither
 * NODE_ENV nor VALO_ENVIRONMENT, outside the files in PROFILE_CHECK_ENTRIES. A guard that checked for
 * development alone would stay shut in staging, and open in production, whatever the table says. It reads
 * the operator commands the API image holds as well; the other operator scripts keep their own.
 */
export function profileCheckViolations(path: string, text: string): string[] {
  return path in PROFILE_CHECK_ENTRIES ? [] : profileReads(path, text);
}

/** Where a file reads the profile itself, whether or not PROFILE_CHECK_ENTRIES lets it. */
export function profileReads(path: string, text: string): string[] {
  if (!/DevelopmentRuntime|runtimeProfile|NODE_ENV|VALO_ENVIRONMENT/.test(text)) return [];
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const checks = new Set(["assertDevelopmentRuntime", "isDevelopmentRuntime", "runtimeProfile"]);
  const names = new Set(["NODE_ENV", "VALO_ENVIRONMENT"]);
  const visit = (node: ts.Node) => {
    const call =
      ts.isCallExpression(node) &&
      ((ts.isIdentifier(node.expression) && checks.has(node.expression.text)) ||
        (ts.isPropertyAccessExpression(node.expression) && checks.has(node.expression.name.text)));
    const read =
      (ts.isPropertyAccessExpression(node) && names.has(node.name.text)) ||
      (ts.isStringLiteralLike(node) && names.has(node.text));
    if (call || read)
      violations.push(
        `${path}:${lineOf(source, node.getStart(source))} profile-capability ask allows or assertCapability for the capability (platform/profile-capabilities.ts), not for the profile itself`,
      );
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function profileCheckReport(root = repositoryRoot): string[] {
  return imageSource(root).flatMap((file) =>
    profileCheckViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
}
