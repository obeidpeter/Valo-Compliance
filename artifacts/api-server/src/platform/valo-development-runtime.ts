import { environment } from "./settings";
/** Approval boundary, not an environment-name heuristic. No environment values
 * are included in errors/logs. Whitespace and "0"/"false" are nonempty markers. */
export const deployedEnvironmentMarkers = [
  "REPLIT_DEPLOYMENT",
  "REPLIT_DEPLOYMENT_ID",
  "REPLIT_DEPLOYMENT_TYPE",
  "REPLIT_DEPLOYMENT_REGION",
] as const;
/** Whether the host says this process is a deployment: any REPLIT_DEPLOYMENT variable, or one whose name
 * starts REPLIT_DEPLOYMENT_, set to anything at all. Every check of a deployment goes through this. */
export function deploymentMarked(env: Record<string, string | undefined> = environment()): boolean {
  return Object.keys(env).some(
    (k) => (k === "REPLIT_DEPLOYMENT" || k.startsWith("REPLIT_DEPLOYMENT_")) && Boolean(env[k]?.length),
  );
}
export function isDevelopmentRuntime(env: Record<string, string | undefined> = environment()): boolean {
  return (
    env.NODE_ENV === "development" &&
    [undefined, "", "development"].includes(env.VALO_ENVIRONMENT) &&
    !deploymentMarked(env)
  );
}
export type RuntimeProfile = "development" | "staging" | "production";
/** The profile this process runs as (docs/architecture/launch-profiles.md). VALO_ENVIRONMENT names it, and
 * NODE_ENV must agree: development is NODE_ENV=development with no deployment marker; staging and
 * production are NODE_ENV=production builds, and production is also what an unnamed production build is,
 * the profile that opens least. An empty value is no name, as an empty marker is none. Any other combination
 * refuses. */
export function runtimeProfile(env: Record<string, string | undefined> = environment()): RuntimeProfile {
  const named = env.VALO_ENVIRONMENT || undefined;
  if (isDevelopmentRuntime(env)) return "development";
  if (env.NODE_ENV === "production" && (named === undefined || named === "production")) return "production";
  if (env.NODE_ENV === "production" && named === "staging") return "staging";
  throw Object.assign(new Error("RUNTIME_PROFILE_INVALID"), { code: "RUNTIME_PROFILE_INVALID" });
}
export function assertDevelopmentRuntime(env: Record<string, string | undefined> = environment()): void {
  if (!isDevelopmentRuntime(env))
    throw Object.assign(new Error("Explicit non-deployed development is required"), {
      code: "DEVELOPMENT_RUNTIME_REQUIRED",
    });
}
