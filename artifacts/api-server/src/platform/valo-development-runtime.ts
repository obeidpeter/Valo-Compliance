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
  return env.NODE_ENV === "development" && !deploymentMarked(env);
}
export function assertDevelopmentRuntime(env: Record<string, string | undefined> = environment()): void {
  if (!isDevelopmentRuntime(env))
    throw Object.assign(new Error("Explicit non-deployed development is required"), {
      code: "DEVELOPMENT_RUNTIME_REQUIRED",
    });
}
