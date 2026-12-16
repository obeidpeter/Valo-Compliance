import { useMemo, useState, useRef, useCallback, useEffect } from "react";
import { Link, useSearch } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpDown, ListTodo, Plus, Search, X } from "lucide-react";
import {
  listTasksPage,
  useCreateTask,
  getListTasksQueryKey,
  getListRemindersQueryKey,
  getListTasksPageQueryKey,
  type WorkspaceTask,
} from "@workspace/api-client-react";
import { WorkspaceNav } from "@/components/workspace-nav";
import { TaskForm, emptyDraft, type TaskDraft } from "@/components/task-form";
import { TaskRow } from "@/components/task-row";
import { EmptyState, ErrorState, Skel } from "@/components/states";
import { describeError } from "@/lib/describe-error";
import { DeadlineMonth } from "@/components/deadline-month";
import { TaskCalendar } from "@/components/task-calendar";
import { completeTasks } from "@/lib/complete-tasks";
import { live } from "@/lib/checker";
import {
  TASK_FOCUS_LABELS,
  matchesTaskFocus,
  parseTaskFilter,
  parseTaskFocus,
  sortTasksByDueDate,
  type TaskFocus,
  type TaskListFilter,
  type TaskSortMode,
} from "@/lib/date-shortcuts";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";

type Filter = TaskListFilter;

export default function TasksPage() {
  const [monthOpen, setMonthOpen] = useState(false);
  const qc = useQueryClient();
  const search = useSearch();
  const initialParams = useMemo(() => new URLSearchParams(search), [search]);
  const [filter, setFilter] = useState<Filter>(() => parseTaskFilter(initialParams.get("filter")));
  const [focus, setFocus] = useState<TaskFocus>(() => parseTaskFocus(initialParams.get("focus")));
  const [page, setPage] = useState(1),
    [editEpoch, setEditEpoch] = useState(0);
  const [pinned, setPinned] = useState<Record<string, WorkspaceTask>>({});
  const pinnedRef = useRef(pinned);
  /** The view asked for while a task edit is unsaved: the customer is asked before it is discarded. */
  const [leaving, setLeaving] = useState<{ filter: Filter; page: number } | null>(null);
  const pin = useCallback((editing: boolean, task: WorkspaceTask) => {
    if ((editing && pinnedRef.current[task.id]) || (!editing && !pinnedRef.current[task.id])) return;
    const next = { ...pinnedRef.current };
    if (editing) next[task.id] = task;
    else delete next[task.id];
    pinnedRef.current = next;
    setPinned(next);
  }, []);
  const [newOpen, setNewOpen] = useState(false);
  const [newDraft, setNewDraft] = useState<TaskDraft>(emptyDraft());
  const [taskQuery, setTaskQuery] = useState(() => initialParams.get("q")?.trim() ?? "");
  const [sortMode, setSortMode] = useState<TaskSortMode>(() => {
    const startFocus = parseTaskFocus(initialParams.get("focus"));
    return startFocus === "overdue" || startFocus === "due_soon" ? "due_soonest" : "default";
  });
  const syncedSearch = useRef(search);
  useEffect(() => {
    if (syncedSearch.current === search) return;
    syncedSearch.current = search;
    const params = new URLSearchParams(search);
    const nextFilter = parseTaskFilter(params.get("filter"));
    const nextFocus = parseTaskFocus(params.get("focus"));
    setFilter(nextFilter);
    setFocus(nextFocus);
    setTaskQuery(params.get("q")?.trim() ?? "");
    setSortMode(nextFocus === "overdue" || nextFocus === "due_soon" ? "due_soonest" : "default");
    setPage(1);
  }, [search]);
  const searchRef = useRef<HTMLInputElement>(null);
  const newDraftRef = useRef(newDraft);
  newDraftRef.current = newDraft;
  const navigation = useUnsavedNavigation(
    () =>
      Object.keys(pinnedRef.current).length > 0 ||
      JSON.stringify(newDraftRef.current) !== JSON.stringify(emptyDraft()),
  );
  // Leaving asks its own question, about every task edit that is not saved. A question about the
  // view, still open underneath it, is answered by staying.
  useEffect(() => {
    if (navigation.blocked) setLeaving(null);
  }, [navigation.blocked]);
  const create = useCreateTask();
  const { toast } = useToast();

  const trimmedTaskQuery = taskQuery.trim().toLowerCase();
  // Keep private title/notes searches out of URLs and query keys. Only a filtered view
  // needs the remaining pages. Typing more letters reuses the same loaded result.
  const complete = focus !== "all" || !!trimmedTaskQuery;
  const params = {
    page: complete ? 1 : page,
    filter,
    ...(!complete && sortMode === "due_soonest" ? { sort: sortMode } : {}),
  };
  const tasks = useQuery({
    queryKey: complete ? [...getListTasksPageQueryKey(params), "complete"] : getListTasksPageQueryKey(params),
    queryFn: ({ signal }) => (complete ? completeTasks(filter, signal) : listTasksPage(params, { signal })),
    ...live,
  });
  const rows = useMemo(() => {
    const all = [...(tasks.data?.items ?? [])];
    for (const task of Object.values(pinned)) if (!all.some((row) => row.id === task.id)) all.push(task);
    return all;
  }, [tasks.data, pinned]);
  const focusCounts = useMemo(
    () => ({
      overdue:
        tasks.data?.openDeadlines?.overdue ?? rows.filter((t) => matchesTaskFocus(t, "overdue")).length,
      review: tasks.data?.openDeadlines?.review ?? rows.filter((t) => matchesTaskFocus(t, "review")).length,
      due_soon:
        tasks.data?.openDeadlines?.dueSoon ?? rows.filter((t) => matchesTaskFocus(t, "due_soon")).length,
    }),
    [rows, tasks.data?.openDeadlines],
  );
  const matchingRows = useMemo(() => {
    const filtered = rows.filter((task) => {
      if (pinned[task.id]) return true;
      if (focus !== "all" && !matchesTaskFocus(task, focus)) return false;
      if (!trimmedTaskQuery) return true;
      return (
        task.title.toLowerCase().includes(trimmedTaskQuery) ||
        (task.notes ?? "").toLowerCase().includes(trimmedTaskQuery)
      );
    });
    return sortTasksByDueDate(filtered, sortMode);
  }, [rows, pinned, focus, sortMode, trimmedTaskQuery]);
  const pageSize = tasks.data?.pageSize ?? 20;
  const matchingCount = complete ? matchingRows.length : (tasks.data?.filteredTotal ?? 0);
  const visibleRows = complete
    ? matchingRows.filter(
        (task, index) => pinned[task.id] || (index >= (page - 1) * pageSize && index < page * pageSize),
      )
    : matchingRows;
  const showFocusBar =
    filter !== "done" &&
    (focus !== "all" || focusCounts.overdue > 0 || focusCounts.review > 0 || focusCounts.due_soon > 0);
  const showTaskSearch = (tasks.data?.filteredTotal ?? rows.length) > 2 || Boolean(taskQuery);
  useEffect(() => {
    if (!showTaskSearch) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showTaskSearch]);
  function changeView(nextFilter: Filter, nextPage: number) {
    if (Object.keys(pinnedRef.current).length) setLeaving({ filter: nextFilter, page: nextPage });
    else changeViewNow(nextFilter, nextPage);
  }
  function changeViewNow(nextFilter: Filter, nextPage: number) {
    pinnedRef.current = {};
    setPinned({});
    setEditEpoch((value) => value + 1);
    setFilter(nextFilter);
    if (nextFilter === "done") setFocus("all");
    setPage(nextPage);
  }

  function createTask() {
    create.mutate(
      {
        data: {
          title: newDraft.title.trim(),
          notes: newDraft.notes,
          dueDate: newDraft.dueDate || null,
          dateConfirmed: !!newDraft.dueDate && newDraft.dateConfirmed,
          assessmentId: null,
          ruleId: null,
        },
      },
      {
        onSuccess: () => {
          void qc.invalidateQueries({ queryKey: getListTasksQueryKey() });
          void qc.invalidateQueries({ queryKey: getListTasksPageQueryKey() });
          void qc.invalidateQueries({ queryKey: getListRemindersQueryKey() });
          setNewDraft(emptyDraft());
          setNewOpen(false);
          create.reset();
          toast({ title: "Task created" });
        },
      },
    );
  }

  const total = tasks.data?.total ?? 0;
  const open = tasks.data?.openCount ?? 0;

  return (
    <div className="mx-auto max-w-4xl px-5 py-12 lg:px-8">
      <UnsavedNavigationDialog
        open={navigation.blocked}
        busy={create.isPending}
        title="Leave unsaved task changes?"
        description="You have task edits that are not saved. Stay here to finish and save them, or leave and discard them."
        onStay={() => navigation.stay()}
        onDiscard={() => navigation.proceed()}
      />
      <ConfirmDialog
        open={leaving !== null}
        title="Leave your task edits?"
        keep="Stay and save them"
        confirm="Discard them and change view"
        onKeep={() => setLeaving(null)}
        onConfirm={() => {
          const next = leaving;
          setLeaving(null);
          if (next) changeViewNow(next.filter, next.page);
        }}
      >
        You have task edits that are not saved. Changing this view discards them.
      </ConfirmDialog>
      <WorkspaceNav />
      <div className="reveal flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Personal tasks</p>
          <h1 className="font-display mt-2 text-4xl">Tasks</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tasks.isSuccess &&
            (tasks.data.openDeadlines
              ? tasks.data.openDeadlines.confirmed > 0
              : rows.some((t) => t.dueDate && t.dateConfirmed && t.state !== "completed_by_user")) && (
              <TaskCalendar />
            )}
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setNewOpen((o) => !o)}
            aria-expanded={newOpen}
            data-testid="button-new-task"
          >
            <Plus className="h-4 w-4" />
            New task
          </button>
        </div>
      </div>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Your own to-do list. Marking a task done records your progress only; it is not approval or
        confirmation from any regulator.
      </p>
      <button
        type="button"
        data-testid="toggle-month"
        aria-expanded={monthOpen}
        aria-controls="deadline-month-panel"
        className="mt-1 min-h-11 text-sm font-medium text-primary underline underline-offset-4"
        onClick={() => setMonthOpen((v) => !v)}
      >
        {monthOpen ? "Close calendar" : "View confirmed dates by month"}
      </button>
      {monthOpen && <DeadlineMonth />}

      {newOpen && (
        <div className="surface reveal mt-6 p-5 sm:p-6" data-testid="panel-new-task">
          <TaskForm
            idPrefix="new"
            draft={newDraft}
            onChange={setNewDraft}
            onSubmit={createTask}
            pending={create.isPending}
            submitLabel="Create task"
            extra={
              create.error ? (
                <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
                  {describeError(create.error).message}
                </p>
              ) : undefined
            }
            footer={
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setNewOpen(false)}>
                Close
              </button>
            }
          />
          <p className="hint mt-3">
            To link a task to a rule, open a saved result and use "Add task" on an item marked "Likely
            relevant".
          </p>
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter tasks"
          className="inline-flex rounded-full border border-border bg-card p-1"
        >
          {(["open", "done", "all"] as Filter[]).map((f) => (
            <button
              key={f}
              aria-pressed={filter === f}
              type="button"
              onClick={() => changeView(f, 1)}
              className={cn(
                "rounded-full px-4 py-1.5 text-sm capitalize focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                filter === f
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground",
              )}
              data-testid={"tab-" + f}
            >
              {f}
            </button>
          ))}
        </div>
        {tasks.isSuccess && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-xs text-muted-foreground">
              {open} open / {total} total
            </span>
            <Link
              href="/workspace/reminders"
              className="text-xs font-medium text-primary underline underline-offset-4"
            >
              Manage reminders
            </Link>
          </div>
        )}
      </div>

      {showFocusBar && (
        <div
          className="mt-3 flex flex-wrap items-center gap-2"
          role="group"
          aria-label="Focus on urgent tasks"
          data-testid="bar-task-focus"
        >
          {(["overdue", "review", "due_soon"] as const).map((key) => {
            const count = focusCounts[key];
            if (count === 0 && focus !== key) return null;
            const active = focus === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPage(1);
                  setFocus(active ? "all" : key);
                }}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
                  active
                    ? "border-foreground bg-foreground text-background"
                    : key === "overdue"
                      ? "border-destructive/35 bg-destructive/5 text-destructive hover:bg-destructive/10"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                )}
                data-testid={"filter-task-focus-" + key}
              >
                {TASK_FOCUS_LABELS[key]} ({count})
              </button>
            );
          })}
          {focus !== "all" && (
            <button
              type="button"
              className="btn btn-ghost btn-sm !min-h-7 !px-2.5 text-xs"
              onClick={() => {
                setPage(1);
                setFocus("all");
              }}
              data-testid="button-clear-task-focus"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" /> Show all
            </button>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        {showTaskSearch ? (
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:max-w-sm">
            <div className="relative min-w-0 flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                type="search"
                className="field !pl-10"
                aria-label="Filter tasks"
                aria-keyshortcuts="/"
                placeholder="Filter tasks (press /)"
                value={taskQuery}
                onChange={(e) => {
                  setPage(1);
                  setTaskQuery(e.target.value);
                }}
                data-testid="input-task-search"
              />
            </div>
            {trimmedTaskQuery && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setPage(1);
                  setTaskQuery("");
                }}
                data-testid="button-clear-task-search"
              >
                <X className="h-4 w-4" aria-hidden="true" /> Clear
              </button>
            )}
          </div>
        ) : (
          <div />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {(tasks.data?.filteredTotal ?? rows.length) > 1 && (
            <button
              type="button"
              className={cn("btn btn-ghost btn-sm", sortMode === "due_soonest" && "bg-secondary")}
              aria-pressed={sortMode === "due_soonest"}
              onClick={() => {
                setPage(1);
                setSortMode((m) => (m === "default" ? "due_soonest" : "default"));
              }}
              data-testid="button-sort-due"
            >
              <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
              {sortMode === "due_soonest" ? "Sorted: Due soonest" : "Sort by due date"}
            </button>
          )}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={tasks.isFetching}
            onClick={() => tasks.refetch()}
            data-testid="button-refresh-tasks"
          >
            {tasks.isFetching ? "Refreshing…" : "Refresh tasks"}
          </button>
        </div>
      </div>
      <div className="mt-4">
        {tasks.isError && rows.length > 0 && (
          <p role="alert" className="mb-3 text-sm text-destructive">
            Refresh failed. Your open edits are still here; retry without closing them.
          </p>
        )}
        {tasks.isLoading && !rows.length ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skel key={i} className="h-24" />
            ))}
          </div>
        ) : tasks.isError && !rows.length ? (
          <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            mark={<ListTodo className="h-5 w-5 text-muted-foreground" />}
            title={total === 0 ? "No tasks yet" : "Nothing in this view"}
            action={
              total === 0 ? (
                <>
                  <button type="button" className="btn btn-primary" onClick={() => setNewOpen(true)}>
                    Write a task
                  </button>
                  <Link href="/workspace/assessments" className="btn btn-ghost">
                    From a saved result
                  </Link>
                </>
              ) : undefined
            }
          >
            {total === 0
              ? "Add anything you need to remember. Tasks work even where no published rule covers your situation."
              : "Try another filter."}
          </EmptyState>
        ) : visibleRows.length === 0 ? (
          <div className="surface p-6 text-sm text-muted-foreground" role="status">
            <p>
              {trimmedTaskQuery
                ? `No tasks match "${taskQuery.trim()}".`
                : focus !== "all"
                  ? `No tasks match "${TASK_FOCUS_LABELS[focus]}".`
                  : "No tasks match this filter."}
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-sm mt-3"
              onClick={() => {
                setPage(1);
                setTaskQuery("");
                setFocus("all");
              }}
            >
              Show all tasks
            </button>
          </div>
        ) : (
          <ul className="grid gap-3">
            {visibleRows.map((t) => (
              <TaskRow key={`${editEpoch}-${t.id}`} task={t} onEditing={pin} />
            ))}
          </ul>
        )}
      </div>
      {!!Object.keys(pinned).length && (
        <p role="status" className="hint">
          Open edits are kept here even when background results change. Save or discard them before changing
          pages.
        </p>
      )}
      {tasks.isSuccess && (
        <nav aria-label="Task pages" className="mt-5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={page === 1}
            onClick={() => changeView(filter, page - 1)}
            data-testid="button-task-prev"
          >
            Previous
          </button>
          <span className="text-sm" data-testid="text-task-total">
            Page {page} · {matchingCount} matching tasks · {tasks.data.total} total
          </span>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={complete ? page * pageSize >= matchingCount : !tasks.data.hasNext}
            onClick={() => changeView(filter, page + 1)}
            data-testid="button-task-next"
          >
            Next
          </button>
        </nav>
      )}
    </div>
  );
}
