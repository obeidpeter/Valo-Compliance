import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getListTasksPageQueryKey } from "@workspace/api-client-react";
import { completeTasks } from "@/lib/complete-tasks";
import { addCalendarDays } from "@/lib/date-shortcuts";
import { formatDay, lagosToday } from "@/lib/format";
import { live } from "@/lib/query-options";

function move(first: string, offset: number) {
  return addCalendarDays(first, offset < 0 ? -1 : 32).slice(0, 7) + "-01";
}

/** Read every page only on demand. Never treat an estimate or a completed task as a deadline. */
export function DeadlineMonth() {
  const today = lagosToday();
  const [month, setMonth] = useState(today.slice(0, 7) + "-01");
  const [selection, select] = useState("");
  const query = useQuery({
    queryKey: [...getListTasksPageQueryKey({ page: 1, filter: "open" }), "complete"],
    queryFn: ({ signal }) => completeTasks("open", signal),
    ...live,
  });
  const due = (query.data?.items ?? [])
    .filter((task) => task.state !== "completed_by_user" && task.dateConfirmed && task.dueDate)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const relevant = due.filter((task) => task.dueDate!.slice(0, 7) === month.slice(0, 7));
  const filter = relevant.some((task) => task.dueDate === selection) ? selection : "";
  const list = filter ? relevant.filter((task) => task.dueDate === filter) : relevant;
  const offset = (new Date(month + "T00:00:00Z").getUTCDay() + 6) % 7;
  const days = Number(addCalendarDays(move(month, 1), -1).slice(-2));
  const next = due.find((task) => task.dueDate! >= today)?.dueDate ?? due.at(-1)?.dueDate;
  function change(day: string, highlight = "") {
    setMonth(day.slice(0, 7) + "-01");
    select(highlight);
  }
  if (query.isError)
    return (
      <p id="deadline-month-panel" role="alert" className="mt-3 text-sm">
        We couldn’t load all deadlines.{" "}
        <button
          type="button"
          onClick={() => void query.refetch()}
          className="inline-flex min-h-11 items-center underline"
        >
          Try again
        </button>
      </p>
    );
  if (query.isPending)
    return (
      <p id="deadline-month-panel" role="status" className="mt-3">
        Loading confirmed dates…
      </p>
    );
  const monthLabel = formatDay(month).slice(2);
  const summary =
    list.length === 0
      ? `No confirmed deadlines in ${monthLabel}.`
      : filter
        ? `Showing ${list.length} confirmed ${list.length === 1 ? "deadline" : "deadlines"} for ${formatDay(filter)}.`
        : `Showing ${list.length} confirmed ${list.length === 1 ? "deadline" : "deadlines"} in ${monthLabel}.`;
  return (
    <section
      id="deadline-month-panel"
      aria-label="Confirmed deadlines"
      className="surface mt-4 grid gap-5 p-3 sm:p-5 md:grid-cols-2"
      data-testid="deadline-month"
    >
      <div className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => change(move(month, -1))}
            aria-label="Previous month"
          >
            ←
          </button>
          <h2 aria-live="polite" className="font-display text-2xl">
            {monthLabel}
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => change(move(month, 1))}
            aria-label="Next month"
          >
            →
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-sm">
          {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d) => (
            <span key={d} aria-hidden="true" className="text-xs text-muted-foreground">
              {d}
            </span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={"gap-" + i} />
          ))}
          {Array.from({ length: days }, (_, i) => {
            const date = addCalendarDays(month, i),
              count = relevant.filter((t) => t.dueDate === date).length;
            const cell =
              "grid min-h-10 place-content-center rounded-sm " +
              (date === today ? "border border-primary " : "");
            return count ? (
              <button
                key={date}
                type="button"
                className={
                  cell +
                  (filter === date
                    ? "bg-primary text-primary-foreground"
                    : "bg-secondary font-semibold text-primary underline")
                }
                aria-pressed={date === filter}
                aria-label={formatDay(date) + ", " + count + " due"}
                onClick={() => select(date === filter ? "" : date)}
              >
                {i + 1}
              </button>
            ) : (
              <span key={date} aria-hidden="true" className={cell + " text-muted-foreground"}>
                {i + 1}
              </span>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => change(today)}>
            This month
          </button>
          {next && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => change(next, next)}>
              {next >= today ? "Next deadline" : "Last overdue date"}
            </button>
          )}
        </div>
      </div>
      <div className="min-w-0 text-sm">
        <h3 className="font-semibold">Open tasks with dates you confirmed</h3>
        <p className="mt-1 text-muted-foreground">
          Your own dates, in Lagos time. Select a highlighted day to filter this list.
        </p>
        {filter && (
          <button
            type="button"
            className="mt-2 inline-flex min-h-11 items-center underline"
            onClick={() => select("")}
          >
            Show entire month
          </button>
        )}
        <p className="sr-only" role="status">
          {summary}
        </p>
        {list.length === 0 ? (
          <p className="mt-4">No confirmed deadlines this month.</p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {list.map((t) => (
              <li key={t.id} className="py-2 [overflow-wrap:anywhere]">
                <time
                  dateTime={t.dueDate!}
                  className={
                    t.dueDate! < today
                      ? "block font-medium text-destructive"
                      : "block font-medium text-primary"
                  }
                >
                  {formatDay(t.dueDate!)}
                  {t.dueDate! < today ? " · Overdue" : t.dueDate === today ? " · Today" : ""}
                </time>
                {t.title}
                {t.needsReview && <span className="block text-xs">Review the rule for this task</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
