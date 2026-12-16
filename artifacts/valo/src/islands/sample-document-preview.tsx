"use client";

import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Eye } from "lucide-react";
import { ErrorBoundary, type ErrorFallbackProps } from "@/components/error-boundary";
import { useSampleSaleOptional } from "./sample-sale";

function loadSamplePreviewPanel() {
  return import("./sample-document-preview-panel");
}

function SamplePreviewError({ resetError }: ErrorFallbackProps) {
  return (
    <div className="surface mt-4 p-5 text-sm" role="alert">
      <p className="font-medium text-foreground">The sample documents could not load right now.</p>
      <p className="mt-1 text-muted-foreground">
        Check your connection or try loading the sample preview again.
      </p>
      <button type="button" className="btn btn-ghost btn-sm mt-3" onClick={resetError}>
        Try again
      </button>
    </div>
  );
}

/**
 * Interactive public sample document viewer so visitors can inspect real finished output (rendered
 * with clearly badged synthetic details) before deciding to create an account. Lazy-loads the
 * 146 KB guided-document runtime only when the visitor opens the preview.
 */
export function SampleDocumentPreview() {
  const [open, setOpen] = useState(false);
  const [Panel, setPanel] = useState(() => lazy(loadSamplePreviewPanel));
  const [attempt, setAttempt] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const sample = useSampleSaleOptional();
  const previewRequest = sample?.previewRequest ?? 0;

  useEffect(() => {
    const syncHash = () => {
      if (window.location.hash === "#sample-preview") {
        setOpen(true);
        // The page's scroll padding already clears the sticky header. Let the page choose
        // smooth or instant scrolling according to the visitor's reduced-motion setting.
        containerRef.current?.scrollIntoView?.({ block: "start" });
      }
    };
    syncHash();
    window.addEventListener("hashchange", syncHash);
    return () => window.removeEventListener("hashchange", syncHash);
  }, []);

  useEffect(() => {
    if (previewRequest > 0) {
      setOpen(true);
      containerRef.current?.scrollIntoView?.({ block: "start" });
    }
  }, [previewRequest]);

  const renderErrorFallback = useCallback(
    ({ error, resetError }: ErrorFallbackProps) => (
      <SamplePreviewError
        error={error}
        resetError={() => {
          setPanel(() => lazy(loadSamplePreviewPanel));
          setAttempt((n) => n + 1);
          resetError();
        }}
      />
    ),
    [],
  );

  return (
    <div id="sample-preview" ref={containerRef} className="mt-6" data-testid="panel-sample-preview">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-expanded={open}
        onClick={() => {
          // A second click on the jump link must reopen a previously collapsed preview.
          if (open && window.location.hash === "#sample-preview")
            history.replaceState(history.state, "", window.location.pathname + window.location.search);
          setOpen((shown) => !shown);
        }}
        data-testid="button-toggle-sample-preview"
      >
        <Eye className="h-4 w-4" aria-hidden="true" />
        {open ? "Hide sample documents" : "Preview sample finished documents"}
      </button>

      {open && (
        <ErrorBoundary
          FallbackComponent={renderErrorFallback}
          resetKey={`${open ? "open" : "closed"}-${attempt}`}
        >
          <Suspense
            fallback={
              <div className="surface mt-4 p-5 text-sm text-muted-foreground" role="status">
                Loading sample documents…
              </div>
            }
          >
            <Panel />
          </Suspense>
        </ErrorBoundary>
      )}
    </div>
  );
}
