import { createContext, lazy, useContext, useState, type ComponentType } from "react";

const RetryScreen = createContext<(() => void) | null>(null);

export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === "ChunkLoadError") return true;
  return /loading (?:css )?chunk .* failed|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module|unable to preload css/i.test(
    error.message,
  );
}

function LoadInterrupted({ landmark = true }: { landmark?: boolean }) {
  const retry = useContext(RetryScreen);
  const content = (
    <div className="max-w-md" role="alert">
      <h1 className="font-display text-3xl">Valo couldn’t finish loading</h1>
      <p className="mt-3 text-muted-foreground">Check your connection, then try again or reload this page.</p>
      <div className="mt-5 flex flex-wrap gap-3">
        {retry && (
          <button type="button" className="btn btn-primary" onClick={retry}>
            Try again
          </button>
        )}
        <button
          type="button"
          className={retry ? "btn btn-ghost" : "btn btn-primary"}
          onClick={() => window.location.reload()}
        >
          Reload this page
        </button>
      </div>
    </div>
  );
  return landmark ? (
    <main className="grid min-h-dvh place-items-center p-6">{content}</main>
  ) : (
    <div className="grid min-h-[60dvh] place-items-center p-6">{content}</div>
  );
}

function InlineLoadInterrupted() {
  return <LoadInterrupted landmark={false} />;
}

type Screen<P extends object> = { default: ComponentType<P> };

// A visitor may go back before a preloaded route ever mounts. Settle the first
// promise immediately and let the mounted screen consume exactly that download.
// Retry a failed chunk once on demand. Other exceptions belong to the error boundary.
export function screenDownload<P extends object>(
  load: () => Promise<Screen<P>>,
  options?: { landmark?: boolean },
) {
  async function attempt() {
    try {
      return { ok: true as const, screen: await load() };
    } catch (error) {
      return { ok: false as const, error };
    }
  }
  const fallback: ComponentType<P> = options?.landmark === false ? InlineLoadInterrupted : LoadInterrupted;
  let initial: ReturnType<typeof attempt> | undefined;
  let retry: ReturnType<typeof attempt> | undefined;
  let loaded: Screen<P> | undefined;
  function preload() {
    initial ??= attempt();
  }
  async function open(): Promise<Screen<P>> {
    if (loaded) return loaded;
    const firstPromise = (initial ??= attempt());
    const first = await firstPromise;
    if (first.ok) {
      loaded = first.screen;
      return first.screen;
    }
    if (!isChunkLoadError(first.error)) {
      if (initial === firstPromise) initial = undefined;
      throw first.error;
    }
    const secondPromise = (retry ??= attempt());
    const second = await secondPromise;
    if (second.ok) {
      loaded = second.screen;
      return second.screen;
    }
    if (!isChunkLoadError(second.error)) {
      if (initial === firstPromise) initial = undefined;
      if (retry === secondPromise) retry = undefined;
      throw second.error;
    }
    // Clear settled failures so a later retry or route re-entry downloads fresh.
    if (initial === firstPromise) initial = undefined;
    if (retry === secondPromise) retry = undefined;
    // A new release may have replaced the files. Reload the page only on request.
    return { default: fallback };
  }
  return { preload, open, resolved: () => loaded };
}

export function lazyScreen<P extends object>(load: () => Promise<Screen<P>>) {
  const route = screenDownload(load, { landmark: false });
  function ScreenRoute(props: P) {
    const resolved = route.resolved();
    const [Lazy, setLazy] = useState(() => lazy(route.open));
    if (resolved) {
      const Resolved = resolved.default;
      return <Resolved {...props} />;
    }
    return (
      <RetryScreen.Provider value={() => setLazy(() => lazy(route.open))}>
        <Lazy {...props} />
      </RetryScreen.Provider>
    );
  }
  return Object.assign(ScreenRoute, { preload: route.preload });
}
