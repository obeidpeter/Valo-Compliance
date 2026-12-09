"use client";

import { lazy, Suspense, useState } from "react";
import { Eye } from "lucide-react";

const SampleDocumentPreviewPanel = lazy(() => import("./sample-document-preview-panel"));

/**
 * Interactive public sample document viewer so visitors can inspect real finished output (rendered
 * with clearly badged synthetic details) before deciding to create an account. Lazy-loads the
 * 146 KB guided-document runtime only when the visitor opens the preview.
 */
export function SampleDocumentPreview() {
  const [open, setOpen] = useState(false);

  return (
    <div className="mt-6" data-testid="panel-sample-preview">
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        aria-expanded={open}
        onClick={() => setOpen((shown) => !shown)}
        data-testid="button-toggle-sample-preview"
      >
        <Eye className="h-4 w-4" aria-hidden="true" />
        {open ? "Hide sample documents" : "Preview sample finished documents"}
      </button>

      {open && (
        <Suspense
          fallback={
            <div className="surface mt-4 p-5 text-sm text-muted-foreground" role="status">
              Loading sample documents…
            </div>
          }
        >
          <SampleDocumentPreviewPanel />
        </Suspense>
      )}
    </div>
  );
}
