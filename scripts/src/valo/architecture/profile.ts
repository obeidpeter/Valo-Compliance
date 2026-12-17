import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { repositoryRoot } from "../repository";
import { isProductSource, lineOf, parseTsx, posixPath, posixRelative, sourceFiles } from "./shared";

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
 * of the exact name alone lets a deployment that sets only another of them pass as development. The
 * operator scripts in src/scripts are development tooling, outside the API image, and keep their own.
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

/** Product source outside the operator scripts in src/scripts, which keep their own checks (AGENTS.md,
 * section 8): the deployment-marker and profile-capability reports do not read them. */
const isProductSourceOutsideScripts = (path: string) =>
  isProductSource(path) && !posixPath(path).includes("/src/scripts/");

export function deploymentMarkerReport(root = repositoryRoot): string[] {
  return sourceFiles(join(root, "artifacts/api-server/src"), isProductSourceOutsideScripts).flatMap((file) =>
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
};

/**
 * profile-capability: what each profile may do is in one table, PROFILE_CAPABILITIES
 * (platform/profile-capabilities.ts; docs/architecture/launch-profiles.md), so the API's code asks
 * `allows` or `assertCapability` for a capability and never checks for development itself: it calls
 * neither `assertDevelopmentRuntime`, `isDevelopmentRuntime` nor `runtimeProfile`, and reads neither
 * NODE_ENV nor VALO_ENVIRONMENT, outside the files in PROFILE_CHECK_ENTRIES. A guard that checked for
 * development alone would stay shut in staging, and open in production, whatever the table says. The
 * operator scripts in src/scripts are development tooling, outside the API image, and keep their own.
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
  return sourceFiles(join(root, "artifacts/api-server/src"), isProductSourceOutsideScripts).flatMap((file) =>
    profileCheckViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
}
