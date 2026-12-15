"use client";
import { useOnlineStatus } from "@/hooks/use-online-status";

/** In the document flow so a network change never covers a focused control or steals focus. */
export function ConnectionNotice() {
  const online = useOnlineStatus();
  if (online) return null;
  return (
    <aside
      className="no-print border-b border-border bg-secondary px-5 py-3 text-center text-sm text-foreground"
      data-testid="connection-notice"
    >
      <p role="status">
        <strong>Connection lost.</strong> Keep this tab open. Check what has saved before retrying when you
        reconnect.
      </p>
    </aside>
  );
}
