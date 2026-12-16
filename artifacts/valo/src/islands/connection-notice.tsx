"use client";
import { useEffect, useRef, useState } from "react";
import { useOnlineStatus } from "@/hooks/use-online-status";

/** In the document flow so a network change never covers a focused control or steals focus.
 * Keep the live region mounted before an outage so assistive technologies announce changes. */
export function ConnectionNotice() {
  const online = useOnlineStatus();
  const wasOffline = useRef(false);
  const [reconnected, setReconnected] = useState(false);

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      setReconnected(false);
      return;
    }
    if (!wasOffline.current) return;
    wasOffline.current = false;
    setReconnected(true);
    const timer = setTimeout(() => setReconnected(false), 5000);
    return () => clearTimeout(timer);
  }, [online]);

  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      {!online ? (
        <div
          className="no-print border-b border-border bg-secondary px-5 py-3 text-center text-sm text-foreground"
          data-testid="connection-notice"
        >
          <strong>Connection lost.</strong> Keep this tab open. Check what has saved before retrying when you
          reconnect.
        </div>
      ) : reconnected ? (
        <div
          className="no-print border-b border-[hsl(var(--forest-border))] bg-accent px-5 py-2.5 text-center text-sm text-accent-foreground"
          data-testid="connection-restored"
        >
          Connection restored. Check what has saved before retrying.
        </div>
      ) : null}
    </div>
  );
}
