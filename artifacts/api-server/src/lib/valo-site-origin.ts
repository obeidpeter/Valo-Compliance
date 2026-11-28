import { environment } from "../platform/settings";
import { allows } from "../platform/profile-capabilities";
/** Trust deployment configuration, never request Host/Forwarded headers. */
export function trustedSiteOrigin(env: NodeJS.ProcessEnv = environment()): string | undefined {
  const raw =
    env.VALO_TRUSTED_ORIGIN ??
    (allows("development-tooling", env) && env.REPLIT_DEV_DOMAIN
      ? `https://${env.REPLIT_DEV_DOMAIN}`
      : undefined);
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
    if (!allows("development-tooling", env) && parsed.protocol !== "https:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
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
