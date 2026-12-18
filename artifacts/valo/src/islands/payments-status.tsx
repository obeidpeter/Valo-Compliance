"use client";

import { useEffect, useState } from "react";
import { Skel } from "@/components/page-parts";

/**
 * Whether live payments are on, as the server read it. When the server could not read it, the
 * browser asks the API itself (decision 0011, point 3), with a placeholder until the answer comes.
 * An unreadable status leaves payment availability unknown and offers a retry.
 * A plain request to the one public endpoint keeps the browser's API client off this page.
 */
export function PaymentsStatus({ live }: { live: boolean | null }) {
  const [known, setKnown] = useState<boolean | null>(live);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (live !== null) return;
    const controller = new AbortController();
    fetch("/api/public/status", { headers: { accept: "application/json" }, signal: controller.signal })
      .then((response) =>
        response.ok ? (response.json() as Promise<{ livePaymentsEnabled?: unknown }>) : null,
      )
      .then(
        (status) => {
          if (controller.signal.aborted) return;
          if (typeof status?.livePaymentsEnabled === "boolean") setKnown(status.livePaymentsEnabled);
          else setFailed(true);
        },
        () => {
          if (!controller.signal.aborted) setFailed(true);
        },
      );
    return () => controller.abort();
  }, [live, attempt]);
  const answer = live ?? known;
  if (answer === null && !failed) return <Skel className="mt-3 h-8 w-40" />;
  if (answer === null) {
    return (
      <div className="mt-3">
        <p role="status" data-testid="text-payments-status">
          Payment availability could not be checked.
        </p>
        <button
          type="button"
          className="btn btn-ghost mt-2"
          onClick={() => {
            setFailed(false);
            setAttempt((current) => current + 1);
          }}
        >
          Check payment availability again
        </button>
      </div>
    );
  }
  return (
    <p className="font-display mt-3 text-3xl" data-testid="text-payments-status">
      {answer ? "Available via Paystack (NGN)" : "Checkout currently paused"}
    </p>
  );
}
