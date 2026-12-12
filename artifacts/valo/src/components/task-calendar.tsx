import { useEffect, useRef, useState } from "react";
import { CalendarPlus } from "lucide-react";
import { useAccountEpoch } from "./account-epoch-context";
import { buildTasksIcs, downloadIcsFile } from "@/lib/calendar-export";
import { completeTasks } from "@/lib/complete-tasks";

export function TaskCalendar({ home = false }: { home?: boolean }) {
  const current = useAccountEpoch();
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => request.current?.abort(), []);
  async function download() {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const { items } = await completeTasks("open", controller.signal);
      if (!current() || controller.signal.aborted) return;
      const ics = buildTasksIcs(items, { alarmDaysBefore: [7, 1, 0] });
      if (ics) downloadIcsFile(ics, "valo-tasks.ics");
      else setError("There are no open tasks with confirmed dates to export.");
    } catch {
      if (current() && !controller.signal.aborted)
        setError("The full calendar could not be prepared. Nothing was downloaded. Try again.");
    } finally {
      request.current = null;
      if (current() && !controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div>
      <button
        type="button"
        className={home ? "btn btn-ghost btn-sm" : "btn btn-ghost"}
        disabled={busy}
        onClick={() => void download()}
        data-testid={home ? "button-home-export-ics" : "button-export-tasks-ics"}
      >
        <CalendarPlus className="h-4 w-4" aria-hidden />
        {busy ? "Preparing calendar…" : home ? "Calendar (.ics)" : "Export calendar (.ics)"}
      </button>
      {error && (
        <p role="alert" className="max-w-sm text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
