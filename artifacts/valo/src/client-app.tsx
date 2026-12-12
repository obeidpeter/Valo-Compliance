"use client";

import dynamic from "next/dynamic";
import * as React from "react";
import { ErrorBoundary } from "@/components/error-boundary";

function LoadingApp() {
  return (
    <div className="boot" aria-busy="true" aria-label="Loading Valo">
      <span className="boot-mark">V</span>
    </div>
  );
}

// App reads window.location at module scope. Keep that module browser-only, and start
// downloading its chunk immediately in the browser instead of waiting for hydration useEffect.
if (typeof window !== "undefined") {
  void import("./App");
}

const App = dynamic(() => import("./App"), {
  ssr: false,
  loading: LoadingApp,
});

export default function ClientApp({ nonce }: { nonce?: string | undefined }) {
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
    <LoadingApp />
  );
}
