import { useLayoutEffect, useState, useRef, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { QueryClient, QueryClientProvider, MutationCache } from "@tanstack/react-query";
import { installRequestScopeProvider, expiredAccountRequest } from "@workspace/api-client-react";
import { AccountEpoch } from "./account-epoch-context";
import { resetAccountToasts } from "@/hooks/use-toast";
import { clearCheckerHandoff } from "@/lib/checker-handoff";
import { basePath } from "@/lib/env";
import { cancelFileDownloads } from "@/lib/file-session";
// The support components (support-cases, staff-support-cases and content-escalations) import
// useAccountEpoch from here: the support harnesses (valo-support-ui.test.ts and
// support-case-browser.mjs in the API server) replace this module, by its path, with a stand-in.
export { useAccountEpoch } from "./account-epoch-context";

function AccountState({ children, onInvalidated }: { children: ReactNode; onInvalidated: () => void }) {
  const [epoch] = useState(() => ({ active: true, controller: new AbortController() }));
  const invalidated = useRef(onInvalidated);
  invalidated.current = onInvalidated;
  const assertActive = () => {
    if (!epoch.active || epoch.controller.signal.aborted) throw expiredAccountRequest();
  };
  const [client] = useState(
    () =>
      new QueryClient({
        mutationCache: new MutationCache({
          onMutate: (_variables, mutation) => {
            assertActive();
            const previous = mutation.options;
            mutation.setOptions({
              ...previous,
              mutationFn: async (variables, context) => {
                assertActive();
                if (!previous.mutationFn) throw Error("Missing mutation");
                const result = await previous.mutationFn(variables, context);
                assertActive();
                return result;
              },
              onMutate: async (...args) => {
                assertActive();
                const result = await previous.onMutate?.(...args);
                assertActive();
                return result;
              },
              onSuccess: (...args) => (epoch.active ? previous.onSuccess?.(...args) : undefined),
              onError: (...args) => (epoch.active ? previous.onError?.(...args) : undefined),
              onSettled: (...args) => (epoch.active ? previous.onSettled?.(...args) : undefined),
            });
          },
        }),
        defaultOptions: {
          mutations: { retry: false, networkMode: "always" },
          queries: {
            staleTime: 15_000,
            refetchOnWindowFocus: false,
            retry: (count, error) => {
              const status = (error as { status?: number })?.status;
              return !(status && status >= 400 && status < 500) && count < 2;
            },
          },
        },
      }),
  );
  useLayoutEffect(() => {
    if (epoch.controller.signal.aborted) epoch.controller = new AbortController();
    epoch.active = true;
    const uninstall = installRequestScopeProvider(() => ({
      isCurrent: () => epoch.active,
      signal: epoch.controller.signal,
      onUnauthorized: () => invalidated.current(),
    }));
    return () => {
      epoch.active = false;
      cancelFileDownloads();
      epoch.controller.abort();
      uninstall();
      void client.cancelQueries();
      client.clear();
      resetAccountToasts();
    };
  }, [client, epoch]);
  return (
    <AccountEpoch.Provider value={epoch}>
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    </AccountEpoch.Provider>
  );
}
/** Remounts component state AND query/mutation caches before the next paint.
 * A cache-only effect is insufficient for copied profile/checker form state. */
export function AccountStateBoundary({
  identityKey,
  sessionKey,
  children,
}: {
  identityKey: string | null;
  sessionKey?: string | null;
  children: ReactNode;
}) {
  const session =
    sessionKey === undefined
      ? identityKey && !/^(anonymous|unresolved)/.test(identityKey)
        ? identityKey
        : null
      : sessionKey;
  const [blocked, setBlocked] = useState<{ session: string; reason: "expired" | "another-tab" } | null>(null);
  const previous = useRef<string | null>(session ?? null);
  useLayoutEffect(() => {
    if (identityKey === null) return;
    const channel =
      typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("valo-account-boundary-v1");
    const prior = previous.current;
    if (prior !== session) {
      if (prior) {
        clearCheckerHandoff();
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a BroadcastChannel, which takes no target origin
        channel?.postMessage({ type: "session-ended", session: prior });
      }
      previous.current = session ?? null;
      setBlocked(null);
    }
    if (channel)
      channel.onmessage = (event) => {
        if (session && event.data?.type === "session-ended" && event.data.session === session) {
          clearCheckerHandoff();
          flushSync(() => setBlocked({ session, reason: "another-tab" }));
        }
      };
    return () => channel?.close();
  }, [identityKey, session]);
  const [suspended, setSuspended] = useState(false),
    [restoration, setRestoration] = useState(0);
  const hiddenRef = useRef(false);
  useLayoutEffect(() => {
    const hide = () => {
      hiddenRef.current = true;
      flushSync(() => setSuspended(true));
    };
    const show = (event: PageTransitionEvent) => {
      if (event.persisted) {
        window.location.reload();
        return;
      }
      if (!hiddenRef.current) return;
      hiddenRef.current = false;
      flushSync(() => {
        setRestoration((n) => n + 1);
        setSuspended(false);
      });
    };
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    return () => {
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
    };
  }, []);
  if (blocked && blocked.session === session)
    return (
      <main className="mx-auto max-w-lg px-5 py-16">
        <section role="alert" className="surface p-6 sm:p-8">
          <p className="eyebrow">Session ended</p>
          <h1 className="font-display mt-2 text-2xl">
            {blocked.reason === "another-tab" ? "Signed out in another tab" : "Your sign-in session expired"}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {blocked.reason === "another-tab"
              ? "Your session ended or changed in another tab. Previous account details have been cleared from this page."
              : "Your sign-in session expired or could no longer be verified. Previous account details have been cleared from this page."}
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href={`${basePath}/sign-in`} className="btn btn-primary btn-sm">
              Sign in again
            </a>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.location.reload()}>
              Reload to continue
            </button>
          </div>
        </section>
      </main>
    );
  if (suspended || identityKey === null)
    return (
      <p role="status" className="p-6 text-sm text-muted-foreground">
        Refreshing your account…
      </p>
    );
  return (
    <AccountState
      key={`${identityKey}/${restoration}`}
      onInvalidated={() => {
        if (session) flushSync(() => setBlocked({ session, reason: "expired" }));
      }}
    >
      {children}
    </AccountState>
  );
}
