"use client";

import { useState } from "react";
import { Check, Share2 } from "lucide-react";

/**
 * Shares the current page URL using the browser's native share sheet (ideal for WhatsApp on
 * Android phones) with a clean clipboard copy fallback.
 */
export function SharePageButton({ title, className = "" }: { title: string; className?: string }) {
  const [status, setStatus] = useState<"idle" | "copied" | "shared" | "failed">("idle");

  async function share() {
    const url = window.location.href;
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url });
        setStatus("shared");
        window.setTimeout(() => setStatus("idle"), 3000);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        /* Fall through to clipboard copy when native share is declined or unsupported. */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setStatus("copied");
      window.setTimeout(() => setStatus("idle"), 3000);
    } catch {
      /* Clipboard access may be denied on non-secure origins or locked webviews. */
      setStatus("failed");
      window.setTimeout(() => setStatus("idle"), 3000);
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        className={`btn btn-ghost btn-sm ${className}`.trim()}
        onClick={() => void share()}
        data-testid="button-share-page"
      >
        {status === "copied" || status === "shared" ? (
          <Check className="h-4 w-4 text-primary" aria-hidden="true" />
        ) : (
          <Share2 className="h-4 w-4" aria-hidden="true" />
        )}
        {status === "copied" ? "Link copied" : status === "shared" ? "Shared" : "Share link"}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {status === "copied"
          ? "Page link copied to clipboard."
          : status === "failed"
            ? "Could not copy the link automatically. Copy the address from your browser bar."
            : ""}
      </span>
    </span>
  );
}
