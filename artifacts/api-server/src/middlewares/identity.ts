import { clerkMiddleware } from "@clerk/express";
import { publishableKeyFromHost } from "@clerk/shared/keys";
import { setting } from "../platform/settings";
import { trustedSiteOrigin } from "../lib/valo-site-origin";
import { getClerkProxyHost } from "./clerkProxyMiddleware";

/** Reads each request's sign-in, through the identity provider's library. */
export function identityMiddleware() {
  let cachedKey = "";
  let cachedOptions: { publishableKey: string; authorizedParties?: string[] } | undefined;
  return clerkMiddleware((req) => {
    // Accept only session tokens issued for the trusted site origin (the same origin writes require).
    const origin = trustedSiteOrigin() ?? "";
    const rawKey = setting("CLERK_PUBLISHABLE_KEY") ?? "";
    const proxyHost = getClerkProxyHost(req) ?? "";
    const cacheKey = `${origin}\u0000${rawKey}\u0000${proxyHost}`;
    if (!cachedOptions || cachedKey !== cacheKey) {
      cachedKey = cacheKey;
      cachedOptions = {
        publishableKey: publishableKeyFromHost(proxyHost, rawKey || undefined),
        ...(origin ? { authorizedParties: [origin] } : {}),
      };
    }
    return cachedOptions;
  });
}
