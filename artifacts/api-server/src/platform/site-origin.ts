import { environment } from "./settings";
import { allows } from "./profile-capabilities";

/**
 * A site origin from configuration: a plain https origin, or http where the caller allows it (development's
 * tooling), with no credentials, path, query or fragment. Anything else is no origin.
 */
export function parseSiteOrigin(raw: string | undefined, allowHttp: boolean): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    )
      return undefined;
    if (!allowHttp && parsed.protocol !== "https:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}
/** Trust deployment configuration, never request Host/Forwarded headers. */
export function trustedSiteOrigin(env: NodeJS.ProcessEnv = environment()): string | undefined {
  const raw =
    env.VALO_TRUSTED_ORIGIN ??
    (allows("development-tooling", env) && env.REPLIT_DEV_DOMAIN
      ? `https://${env.REPLIT_DEV_DOMAIN}`
      : undefined);
  return parseSiteOrigin(raw, allows("development-tooling", env));
}
export function permittedMutationOrigin(origin: string | undefined, trusted: string | undefined): boolean {
  if (!origin || !trusted) return false;
  try {
    const parsed = new URL(origin);
    return origin === parsed.origin && parsed.origin === trusted;
  } catch {
    return false;
  }
}
