"use client";

import dynamic from "next/dynamic";
import * as React from "react";
import { screenDownload } from "@/lib/screen-download";
import { ErrorBoundary } from "@/components/error-boundary";

function LoadingApp() {
  return (
    <div className="boot" aria-busy="true" aria-label="Loading Valo">
      <span className="boot-mark">V</span>
    </div>
  );
}

// App reads window.location at module scope. Preload only in a browser.
type ClientProps = { nonce?: string | undefined; fallback?: React.ReactNode };
const entry = screenDownload<{ nonce?: string | undefined }>(() => import("./App"));
if (typeof window !== "undefined") entry.preload();

const App = dynamic(() => entry.open(), { ssr: false, loading: LoadingApp });

export default function ClientApp({ nonce, fallback }: ClientProps) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    setMounted(true);
  }, []);

  // Render identical HTML on the server and the first client pass, even if the
  // dynamic chunk is already cached. Mount the browser router after hydration.
  return mounted ? (
    <ErrorBoundary>
      <App nonce={nonce} />
    </ErrorBoundary>
  ) : (
    (fallback ?? <LoadingApp />)
  );
}
