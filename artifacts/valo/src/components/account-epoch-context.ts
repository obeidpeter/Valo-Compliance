import { createContext, useContext } from "react";

/** Loading without an identity and confirming a guest are the same public visit.
 * A new key remounts all forms and discards outstanding requests, including a checker preview.
 * Never share that key with a known identity or a partly loaded session. */
export function accountEpochKey(
  auth: { isLoaded: boolean; userId: string | null | undefined; sessionId: string | null | undefined },
  profile: {
    isLoaded: boolean;
    user:
      | { id: string; primaryEmailAddress?: { verification: { status: string | null } } | null }
      | null
      | undefined;
  },
) {
  const user = profile.user;
  const loaded = auth.isLoaded && profile.isLoaded;
  if (!auth.userId && !auth.sessionId && !user && (!loaded || user === null)) return "anonymous";
  if (!loaded || !auth.userId || !auth.sessionId || user?.id !== auth.userId) return null;
  return `${auth.userId}/${auth.sessionId}/${user.primaryEmailAddress?.verification.status ?? "none"}`;
}

export const AccountEpoch = createContext<{ active: boolean } | null>(null);
export function useAccountEpoch() {
  const epoch = useContext(AccountEpoch);
  return () => epoch?.active === true;
}
