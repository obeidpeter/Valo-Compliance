import { listTasksPage, type TaskPage } from "@workspace/api-client-react";
import type { TaskListFilter } from "./date-shortcuts";

/** The legacy list endpoint stops at 200. Walk the paginated endpoint, refusing incomplete
 * and shifting result sets. The ordinary task and dashboard views still need only one page. */
export async function completeTasks(
  filter: TaskListFilter,
  signal: AbortSignal,
  read = listTasksPage,
): Promise<TaskPage> {
  const first = await read({ page: 1, filter }, { signal });
  const rows = [];
  const ids = new Set<string>();
  const changed = () => new Error("The task list changed while loading. Please try again.");
  if (
    !Number.isSafeInteger(first.pageSize) ||
    first.pageSize < 1 ||
    !Number.isSafeInteger(first.filteredTotal) ||
    first.filteredTotal < 0
  )
    throw changed();
  const pages = Math.max(1, Math.ceil(first.filteredTotal / first.pageSize));
  for (let page = 1; page <= pages; page++) {
    signal.throwIfAborted();
    const part = page === 1 ? first : await read({ page, filter }, { signal });
    if (
      part.page !== page ||
      part.pageSize !== first.pageSize ||
      part.filteredTotal !== first.filteredTotal ||
      part.hasNext !== page < pages ||
      part.openDeadlines?.confirmed !== first.openDeadlines?.confirmed ||
      part.items.length !== Math.min(first.pageSize, first.filteredTotal - rows.length)
    )
      throw changed();
    for (const task of part.items) {
      if (ids.has(task.id)) throw changed();
      ids.add(task.id);
      rows.push(task);
    }
  }
  signal.throwIfAborted();
  if (
    filter === "open" &&
    first.openDeadlines &&
    rows.filter((t) => t.dueDate && t.dateConfirmed && t.state !== "completed_by_user").length !==
      first.openDeadlines.confirmed
  )
    throw changed();
  return { ...first, items: rows, hasNext: false };
}
