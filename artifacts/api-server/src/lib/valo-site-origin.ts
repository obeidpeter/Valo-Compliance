import { environment } from "../platform/settings";
import { allows } from "../platform/profile-capabilities";
import { parseSiteOrigin } from "../platform/site-origin";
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
