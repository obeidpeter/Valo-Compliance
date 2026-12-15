import { lazy, type ComponentType } from "react";

function LoadInterrupted() {
  return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div className="max-w-md">
        <h1 className="font-display text-3xl">Valo couldn’t finish loading</h1>
        <p className="mt-3 text-muted-foreground">
          Check your connection, then reload this page to try again.
        </p>
        <button type="button" className="btn btn-primary mt-5" onClick={() => window.location.reload()}>
          Reload this page
        </button>
      </div>
    </div>
  );
}

type Screen<P extends object> = { default: ComponentType<P> };

// A visitor may go back before a preloaded route ever mounts. Settle the first
// promise immediately and let the mounted screen consume exactly that download.
// Retry a failed chunk once on demand. Other exceptions belong to the error boundary.
export function screenDownload<P extends object>(load: () => Promise<Screen<P>>) {
  async function attempt() {
    try {
      return { ok: true as const, screen: await load() };
    } catch (error) {
      return { ok: false as const, error };
    }
  }
  let initial: ReturnType<typeof attempt> | undefined;
  let retry: ReturnType<typeof attempt> | undefined;
  function preload() {
    initial ??= attempt();
  }
  async function open(): Promise<Screen<P>> {
    const first = await (initial ??= attempt());
    if (first.ok) return first.screen;
    if (!(first.error instanceof Error && first.error.name === "ChunkLoadError")) throw first.error;
    const second = await (retry ??= attempt());
    if (second.ok) return second.screen;
    if (!(second.error instanceof Error && second.error.name === "ChunkLoadError")) throw second.error;
    // A new release may have replaced the files. Reload the page only on request.
    return { default: LoadInterrupted };
  }
  return { preload, open };
}

export function lazyScreen<P extends object>(load: () => Promise<Screen<P>>) {
  const route = screenDownload(load);
  return Object.assign(lazy(route.open), { preload: route.preload });
}
