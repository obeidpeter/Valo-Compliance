"use client";

import { useEffect } from "react";
import { ClerkProvider, useAuth, useClerk, useUser } from "@clerk/react";
import { publishableKeyFromHost } from "@clerk/react/internal";
import { setAuthTokenGetter } from "@workspace/api-client-react";
import { basePath } from "@/lib/env";
import { clearBrowserSessionData } from "@/lib/session-clear";
import { publishIdentity } from "./identity-store";

/** Tells the page's islands who the identity provider says the visitor is. */
function Publish() {
  const auth = useAuth(),
    user = useUser(),
    clerk = useClerk();
  useEffect(() => {
    if (!auth.isLoaded || !user.isLoaded) {
      publishIdentity({ status: "unknown" });
      return;
    }
    const signedIn = auth.userId && user.user && user.user.id === auth.userId ? user.user : null;
    if (!signedIn || !auth.sessionId) {
      setAuthTokenGetter(null);
      publishIdentity({ status: "signed-out" });
      return;
    }
    const getToken = auth.getToken;
    if (typeof getToken === "function") {
      setAuthTokenGetter((options) =>
        getToken(options?.skipCache ? { skipCache: true } : undefined).catch(() => {
          // A transient Clerk token error falls back to the session cookie; a 401 still triggers refresh or sign-in.
          return null;
        }),
      );
    }
    const email = signedIn.primaryEmailAddress?.emailAddress ?? "";
    publishIdentity({
      status: "signed-in",
      sessionId: auth.sessionId,
      email,
      initials: (signedIn.firstName?.[0] ?? email[0] ?? "V").toUpperCase(),
      signOut: async () => {
        setAuthTokenGetter(null);
        await clearBrowserSessionData();
        return clerk.signOut({ redirectUrl: basePath || "/" });
      },
    });
    return () => {
      setAuthTokenGetter(null);
    };
  }, [auth.isLoaded, auth.userId, auth.sessionId, auth.getToken, user.isLoaded, user.user, clerk]);
  return null;
}

/**
 * The identity provider on a server-rendered public page, loaded by IdentityLoader only once the page
 * is interactive. It renders nothing itself: the account islands read what it publishes. The key is
 * worked out from the host name here, in the browser, never on the server.
 */
export function IdentityBridge({ nonce }: { nonce?: string | undefined }) {
  const publishableKey = publishableKeyFromHost(
    window.location.hostname,
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  );
  const proxyUrl = process.env.NEXT_PUBLIC_CLERK_PROXY_URL;
  useEffect(() => {
    if (!publishableKey) publishIdentity({ status: "signed-out" });
  }, [publishableKey]);
  if (!publishableKey) return null;
  return (
    <ClerkProvider
      {...(nonce !== undefined ? { nonce } : {})}
      publishableKey={publishableKey}
      {...(proxyUrl ? { proxyUrl } : {})}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
    >
      <Publish />
    </ClerkProvider>
  );
}
