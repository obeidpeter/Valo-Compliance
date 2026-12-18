import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { Archive, CalendarDays, CalendarPlus, CheckCircle2, Loader2, Pencil, Repeat } from "lucide-react";
import {
  useCreateTask,
  useUpdateTask,
  useDeleteTask,
  getListTasksQueryKey,
  getListTasksPageQueryKey,
  TaskState,
  type WorkspaceTask,
  type TaskPage,
} from "@workspace/api-client-react";
import { TaskForm, type TaskDraft } from "@/components/task-form";
import { Notice } from "@/components/states";
import { useToast } from "@/hooks/use-toast";
import { describeError } from "@/lib/describe-error";
import { buildTasksIcs, downloadIcsFile } from "@/lib/calendar-export";
import { addCalendarMonths, dueDateUrgency } from "@/lib/date-shortcuts";
import { formatDateTime, formatDay, lagosToday } from "@/lib/format";
import { savedRuleChangeWords } from "@/lib/result-words";
import { refreshTaskViews } from "@/lib/task-queries";
import { cn } from "@/lib/utils";

const STATE_LABEL: Record<TaskState, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  completed_by_user: "Done (by you)",
  needs_review: "Needs review",
};
const STATE_TONE: Record<TaskState, string> = {
  not_started: "pill-ink",
  in_progress: "pill-forest",
  completed_by_user: "pill-forest",
  needs_review: "pill-ochre",
};

function toDraft(t: WorkspaceTask): TaskDraft {
  return { title: t.title, notes: t.notes, dueDate: t.dueDate ?? "", dateConfirmed: t.dateConfirmed };
}

export function TaskRow({
  task,
  onEditing,
}: {
  task: WorkspaceTask;
  onEditing: (editing: boolean, task: WorkspaceTask) => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const rollingRef = useRef(false);
  const refresh = () => refreshTaskViews(qc);
  const cancelTaskQueries = () =>
    Promise.all([
      qc.cancelQueries({ queryKey: getListTasksQueryKey() }),
      qc.cancelQueries({ queryKey: getListTasksPageQueryKey() }),
    ]);
  const update = useUpdateTask({
    mutation: {
      onMutate: cancelTaskQueries,
      onSuccess: (saved) => {
        qc.setQueryData<WorkspaceTask[]>(getListTasksQueryKey(), (old) =>
          old?.map((row) => (row.id === saved.id ? saved : row)),
        );
        qc.setQueriesData<TaskPage>({ queryKey: getListTasksPageQueryKey() }, (old) =>
          old ? { ...old, items: old.items.map((row) => (row.id === saved.id ? saved : row)) } : old,
        );
        if (!rollingRef.current) return refresh();
        return undefined;
      },
    },
  });
  const archive = useDeleteTask({
    mutation: {
      onMutate: cancelTaskQueries,
      onSuccess: (_result, variables) => {
        qc.setQueryData<WorkspaceTask[]>(getListTasksQueryKey(), (old) =>
          old?.filter((row) => row.id !== variables.id),
        );
        return refresh();
      },
    },
  });
  const createNext = useCreateTask();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const [baseRev, setBaseRev] = useState(task.revision);
  const [conflict, setConflict] = useState<number | null>(null);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [rollOpen, setRollOpen] = useState(false);
  const [nextDueDate, setNextDueDate] = useState("");
  const [nextConfirmed, setNextConfirmed] = useState(false);
  const [rollError, setRollError] = useState<string | null>(null);
  const [rollPartialFailure, setRollPartialFailure] = useState<{
    dueDate: string;
    message: string;
  } | null>(null);

  const pinned = editing || rollOpen || Boolean(rollPartialFailure);
  useEffect(() => {
    onEditing(pinned, task);
    return () => onEditing(false, task);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the task's id, so a refetched task does not report editing stopping and starting
  }, [pinned, task.id, onEditing]);

  function openRollForward() {
    if (!task.dueDate) return;
    setNextDueDate(addCalendarMonths(task.dueDate, 1));
    setNextConfirmed(false);
    setRollError(null);
    setRollPartialFailure(null);
    setRollOpen(true);
  }

  async function saveNextTaskOnly(targetDueDate: string) {
    setRollError(null);
    try {
      await createNext.mutateAsync({
        data: {
          title: task.title,
          notes: task.notes,
          dueDate: targetDueDate,
          dateConfirmed: true,
          assessmentId: task.assessmentId,
          ruleId: task.ruleId,
        },
      });
      await refresh();
      setRollPartialFailure(null);
      setRollOpen(false);
      toast({
        title: "Marked done and added next task",
        description: `Next reminder set for ${formatDay(targetDueDate)}.`,
      });
    } catch (e) {
      const msg = describeError(e).message;
      await refresh();
      setRollPartialFailure({ dueDate: targetDueDate, message: msg });
      toast({
        variant: "destructive",
        title: "Next reminder task could not be saved",
        description: `This task was marked done, but the next task for ${formatDay(targetDueDate)} could not be saved: ${msg}`,
      });
    }
  }

  async function submitRollForward() {
    if (!nextDueDate || !nextConfirmed || update.isPending || createNext.isPending) return;
    setRollError(null);
    setRollPartialFailure(null);
    rollingRef.current = true;
    try {
      await update.mutateAsync({
        id: task.id,
        data: {
          title: task.title,
          notes: task.notes,
          dueDate: task.dueDate,
          dateConfirmed: task.dateConfirmed,
          state: "completed_by_user",
          expectedRevision: task.revision,
        },
      });
    } catch (e) {
      rollingRef.current = false;
      const d = describeError(e);
      if (d.kind === "conflict") void refresh();
      setRollError(d.message);
      return;
    }
    rollingRef.current = false;
    await saveNextTaskOnly(nextDueDate);
  }

  function startEdit() {
    setDraft(toDraft(task));
    setBaseRev(task.revision);
    setConflict(null);
    update.reset();
    setEditing(true);
  }

  function saveEdit(rev = baseRev) {
    if (!draft) return;
    update.mutate(
      {
        id: task.id,
        data: {
          title: draft.title.trim(),
          notes: draft.notes,
          dueDate: draft.dueDate || null,
          dateConfirmed: !!draft.dueDate && draft.dateConfirmed,
          state: task.state,
          expectedRevision: rev,
        },
      },
      {
        onSuccess: () => {
          setEditing(false);
          setDraft(null);
          setConflict(null);
          toast({ title: "Task updated" });
        },
        onError: (e) => {
          const d = describeError(e);
          if (d.kind === "conflict") {
            setConflict(d.currentRevision ?? -1);
            void refresh();
          }
        },
      },
    );
  }

  function setState(state: TaskState) {
    update.mutate(
      {
        id: task.id,
        data: {
          title: task.title,
          notes: task.notes,
          dueDate: task.dueDate,
          dateConfirmed: task.dateConfirmed,
          state,
          expectedRevision: task.revision,
        },
      },
      {
        onError: (e) => {
          if (describeError(e).kind === "conflict") void refresh();
        },
      },
    );
  }

  function confirmDate() {
    if (!task.dueDate || task.dateConfirmed) return;
    update.mutate(
      {
        id: task.id,
        data: {
          title: task.title,
          notes: task.notes,
          dueDate: task.dueDate,
          dateConfirmed: true,
          state: task.state,
          expectedRevision: task.revision,
        },
      },
      {
        onSuccess: () => {
          toast({ title: "Due date confirmed" });
        },
        onError: (e) => {
          if (describeError(e).kind === "conflict") void refresh();
        },
      },
    );
  }

  function doArchive() {
    archive.mutate(
      { id: task.id, data: { expectedRevision: task.revision } },
      {
        onSuccess: () => {
          toast({ title: "Task archived" });
        },
        onError: (e) => {
          if (describeError(e).kind === "conflict") void refresh();
          setConfirmArchive(false);
        },
      },
    );
  }

  const err = !conflict && update.error ? describeError(update.error) : null;
  const archErr = archive.error ? describeError(archive.error) : null;
  const done = task.state === "completed_by_user";
  const urgency = dueDateUrgency(task.dueDate, done);
  const latestDiffers = conflict !== null && task.revision !== baseRev;

  return (
    <li
      className={cn("surface p-5 transition-colors", done && !editing && "bg-secondary/45")}
      data-testid={"card-task-" + task.id}
    >
      {editing && draft ? (
        <>
          <p className="eyebrow mb-4">Editing version {baseRev}</p>
          {conflict !== null && (
            <Notice className="mb-4" title="This task was changed somewhere else">
              What you typed is still in the form below. The newest saved one is version {task.revision}
              {latestDiffers ? "" : " (refreshing)"}.
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  className="btn btn-ink btn-sm"
                  disabled={update.isPending}
                  onClick={() => {
                    setBaseRev(task.revision);
                    saveEdit(task.revision);
                  }}
                  data-testid={"button-overwrite-" + task.id}
                >
                  Save mine over version {task.revision}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setDraft(toDraft(task));
                    setBaseRev(task.revision);
                    setConflict(null);
                    update.reset();
                  }}
                  data-testid={"button-load-latest-" + task.id}
                >
                  Discard mine and load the newest
                </button>
              </div>
            </Notice>
          )}
          <TaskForm
            idPrefix={"edit-" + task.id}
            draft={draft}
            onChange={setDraft}
            onSubmit={() => saveEdit()}
            pending={update.isPending}
            submitLabel="Save changes"
            extra={
              err ? (
                <p role="alert" className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
                  {err.message}
                </p>
              ) : undefined
            }
            footer={
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setEditing(false);
                  setDraft(null);
                  setConflict(null);
                  update.reset();
                }}
              >
                Discard edits
              </button>
            }
          />
        </>
      ) : (
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <button
            type="button"
            aria-label={done ? "Mark as not done" : "Mark done by me"}
            disabled={update.isPending}
            onClick={() => setState(done ? "in_progress" : "completed_by_user")}
            className="-m-2 grid h-11 w-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            data-testid={"button-toggle-" + task.id}
          >
            <span
              className={cn(
                "grid h-7 w-7 place-items-center rounded-full border-2 transition-colors",
                done
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input hover:border-primary",
              )}
            >
              {update.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : done ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : null}
            </span>
          </button>
          <div className="min-w-0 flex-1">
            <p
              className={cn(
                "font-medium leading-snug",
                done && "line-through decoration-muted-foreground/60",
              )}
            >
              {task.title}
            </p>
            {task.notes && (
              <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {task.notes}
              </p>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              <span className={"pill " + STATE_TONE[task.state]}>{STATE_LABEL[task.state]}</span>
              {task.needsReview && (
                <span className="pill pill-ochre">Linked rule changed. Review this task.</span>
              )}
              {task.dueDate && (
                <span className="pill pill-ink">
                  <CalendarDays className="h-3 w-3" />
                  {formatDay(task.dueDate)}
                  {task.dateConfirmed ? "" : " (unconfirmed)"}
                </span>
              )}
              {urgency === "overdue" && (
                <span
                  className="pill border-destructive/40 bg-destructive/15 text-destructive"
                  data-testid={"badge-overdue-" + task.id}
                >
                  Overdue
                </span>
              )}
              {urgency === "due_soon" && (
                <span className="pill pill-ochre" data-testid={"badge-due-soon-" + task.id}>
                  Due within 7 days
                </span>
              )}
              {task.ruleId && task.assessmentId && (
                <Link
                  href={"/workspace/assessments/" + task.assessmentId}
                  className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-2 hover:text-foreground sm:min-h-8"
                  title={"Rule " + task.ruleId}
                >
                  From a saved result
                </Link>
              )}
              <span className="text-muted-foreground">
                Version {task.revision} · saved {formatDateTime(task.updatedAt)}
              </span>
            </div>
            {/* docs/architecture/rule-changes.md, slice 3: why its linked rule changed. */}
            {task.needsReview && task.ruleChange && (
              <p
                className="mt-2 text-sm text-[hsl(var(--ochre-foreground))]"
                data-testid={"task-rule-change-" + task.id}
              >
                {savedRuleChangeWords(task.ruleChange)}
              </p>
            )}
            {done && (
              <p className="mt-2 text-xs text-muted-foreground">
                Recorded as done by you. Not regulator approval.
              </p>
            )}
            {task.dueDate && !done && rollOpen && (
              <div
                className="mt-3 rounded-xl border border-border bg-sidebar/50 p-4 text-sm"
                data-testid={"panel-roll-forward-" + task.id}
              >
                <p className="font-medium">Mark done and add next reminder task</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Choose and confirm the next due date yourself. Valo does not calculate or set official
                  deadlines.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5" aria-label="Quick cadence offsets">
                  {(
                    [
                      { label: "+1 month", months: 1 },
                      { label: "+3 months", months: 3 },
                      { label: "+1 year", months: 12 },
                    ] as const
                  ).map((opt) => {
                    const candidate = addCalendarMonths(task.dueDate!, opt.months);
                    return (
                      <button
                        key={opt.months}
                        type="button"
                        className={cn(
                          "min-h-9 rounded-full border px-3 py-1 text-xs transition-colors",
                          nextDueDate === candidate
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground",
                        )}
                        onClick={() => {
                          setNextDueDate(candidate);
                          setNextConfirmed(false);
                        }}
                        data-testid={`button-roll-offset-${opt.months}-${task.id}`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-3 grid gap-3 sm:max-w-xs">
                  <div>
                    <label className="label !text-xs" htmlFor={"roll-date-" + task.id}>
                      Next due date
                    </label>
                    <input
                      id={"roll-date-" + task.id}
                      type="date"
                      className="field"
                      value={nextDueDate}
                      onChange={(e) => {
                        setNextDueDate(e.target.value);
                        setNextConfirmed(false);
                      }}
                      data-testid={"input-roll-date-" + task.id}
                    />
                    {nextDueDate && nextDueDate < lagosToday() && (
                      <p className="mt-1 text-xs text-[hsl(var(--ochre-foreground))]">
                        This date is in the past. Choose a future date if you want a reminder ahead of time.
                      </p>
                    )}
                  </div>
                </div>
                <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-xs">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 accent-primary"
                    checked={nextConfirmed}
                    onChange={(e) => setNextConfirmed(e.target.checked)}
                    data-testid={"checkbox-roll-confirm-" + task.id}
                  />
                  <span>I checked this next due date myself.</span>
                </label>
                {rollError && (
                  <p role="alert" className="mt-2 text-xs text-destructive">
                    {rollError}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={!nextDueDate || !nextConfirmed || update.isPending || createNext.isPending}
                    onClick={() => void submitRollForward()}
                    data-testid={"button-roll-submit-" + task.id}
                  >
                    {(update.isPending || createNext.isPending) && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Done &amp; add next task
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={update.isPending || createNext.isPending}
                    onClick={() => setRollOpen(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {rollPartialFailure && (
              <div
                role="alert"
                className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 p-3.5 text-sm text-destructive"
                data-testid={"panel-roll-retry-" + task.id}
              >
                <p>
                  This task was marked done, but the next reminder task for{" "}
                  {formatDay(rollPartialFailure.dueDate)} could not be saved: {rollPartialFailure.message}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={createNext.isPending}
                    onClick={() => void saveNextTaskOnly(rollPartialFailure.dueDate)}
                    data-testid={"button-roll-retry-" + task.id}
                  >
                    {createNext.isPending && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    )}
                    Retry adding next task
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={createNext.isPending}
                    onClick={() => {
                      setRollPartialFailure(null);
                      setRollOpen(false);
                    }}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            {err && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {err.kind === "conflict"
                  ? "This task was changed somewhere else. The list now shows its newest version. Try again."
                  : err.message}
              </p>
            )}
            {archErr && (
              <p role="alert" className="mt-2 text-sm text-destructive">
                {archErr.kind === "conflict"
                  ? "This task was changed somewhere else. The list now shows its newest version. Archive it again if you still want to."
                  : archErr.message}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
            <label className="sr-only" htmlFor={"state-" + task.id}>
              Status
            </label>
            <select
              id={"state-" + task.id}
              className="field min-h-11 text-base sm:min-h-9 sm:w-40 sm:py-1 sm:text-sm"
              value={task.state}
              disabled={update.isPending}
              onChange={(e) => setState(e.target.value as TaskState)}
              data-testid={"select-state-" + task.id}
            >
              {Object.values(TaskState).map((s) => (
                <option key={s} value={s}>
                  {STATE_LABEL[s]}
                </option>
              ))}
            </select>
            <div className="flex flex-wrap gap-2">
              {task.dueDate && !task.dateConfirmed && !done && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={update.isPending}
                  onClick={confirmDate}
                  data-testid={"button-confirm-date-" + task.id}
                >
                  Confirm date
                </button>
              )}
              {task.dueDate && !done && (
                <>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    aria-expanded={rollOpen}
                    onClick={() => (rollOpen ? setRollOpen(false) : openRollForward())}
                    data-testid={"button-roll-forward-" + task.id}
                  >
                    <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                    Done &amp; next
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title="Download calendar file (.ics) for Google, Apple, or Outlook Calendar"
                    onClick={() => {
                      const ics = buildTasksIcs([task], {
                        alarmDaysBefore: [1, 0],
                        includeUnconfirmed: true,
                      });
                      if (ics) downloadIcsFile(ics, `valo-task-${task.dueDate}.ics`);
                    }}
                    data-testid={"button-ics-" + task.id}
                  >
                    <CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />
                    Calendar
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={startEdit}
                data-testid={"button-edit-" + task.id}
              >
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </button>
              {confirmArchive ? (
                <span className="flex gap-1">
                  <button
                    type="button"
                    className="btn btn-destructive btn-sm"
                    disabled={archive.isPending}
                    onClick={doArchive}
                    data-testid={"button-confirm-archive-" + task.id}
                  >
                    {archive.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}Archive
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setConfirmArchive(false)}
                  >
                    Keep
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Archive task"
                  onClick={() => {
                    archive.reset();
                    setConfirmArchive(true);
                  }}
                  data-testid={"button-archive-" + task.id}
                >
                  <Archive className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </li>
  );
}
