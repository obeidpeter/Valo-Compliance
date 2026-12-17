import type { QueryClient } from "@tanstack/react-query";
import {
  getListRemindersQueryKey,
  getListTasksPageQueryKey,
  getListTasksQueryKey,
} from "@workspace/api-client-react";

/**
 * Marks every view of the workspace's tasks out of date after a task changes: the task list, its
 * pages and the reminders, in that order. Those on screen are fetched again, and the promise
 * settles once they have been.
 */
export function refreshTaskViews(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: getListTasksQueryKey() }),
    qc.invalidateQueries({ queryKey: getListTasksPageQueryKey() }),
    qc.invalidateQueries({ queryKey: getListRemindersQueryKey() }),
  ]);
}
