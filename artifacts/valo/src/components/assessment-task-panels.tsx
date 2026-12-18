import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { createTask, useCreateTask, type AssessmentItem } from "@workspace/api-client-react";
import { TaskForm, emptyDraft, type TaskDraft } from "@/components/task-form";
import { Notice } from "@/components/states";
import { describeError } from "@/lib/describe-error";
import { refreshTaskViews } from "@/lib/task-queries";
import { useToast } from "@/hooks/use-toast";

export function TaskFromItem({
  assessmentId,
  item,
  personalOnly = false,
  onDone,
}: {
  assessmentId: string;
  item: AssessmentItem;
  /** True when creating an unlinked personal reminder for a "May apply" / check-only item. */
  personalOnly?: boolean;
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const [draft, setDraft] = useState<TaskDraft>(() => ({
    ...emptyDraft((personalOnly ? `Check whether this applies: ${item.title}` : item.title).slice(0, 200)),
    notes: item.nextStep.slice(0, 6000),
  }));
  const create = useCreateTask();
  function submit() {
    create.mutate(
      {
        data: {
          title: draft.title.trim(),
          notes: draft.notes,
          dueDate: draft.dueDate || null,
          dateConfirmed: !!draft.dueDate && draft.dateConfirmed,
          assessmentId: personalOnly ? null : assessmentId,
          ruleId: personalOnly ? null : item.ruleId,
        },
      },
      {
        onSuccess: () => {
          void refreshTaskViews(qc);
          toast({ title: "Task added", description: "Find it under Tasks." });
          onDone();
        },
      },
    );
  }
  return (
    <div
      ref={panelRef}
      className="surface mt-4 border-primary/40 p-5 sm:p-6"
      data-testid="panel-task-from-item"
    >
      <p className="eyebrow">{personalOnly ? "New personal reminder task" : "New task from this item"}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {personalOnly ? (
          "Saved as a personal to-do item (not linked to a confirmed requirement). Confirm directly with the authority or a qualified adviser."
        ) : (
          <>
            Linked to rule <span className="font-mono">{item.ruleId}</span>. Marking it done later records
            your own progress, not regulator approval.
          </>
        )}
      </p>
      <div className="mt-4">
        <TaskForm
          idPrefix="from-item"
          draft={draft}
          onChange={setDraft}
          onSubmit={submit}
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
            <button type="button" className="btn btn-ghost btn-sm" onClick={onDone}>
              Cancel
            </button>
          }
        />
      </div>
      <Notice className="mt-4" tone="ink" title="Tasks are yours">
        Valo does not file anything or contact any agency on your behalf.
      </Notice>
    </div>
  );
}

export function BatchTasksPanel({
  assessmentId,
  items,
  onClose,
}: {
  assessmentId: string;
  items: AssessmentItem[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const [selected, setSelected] = useState<string[]>(() => items.map((item) => item.ruleId));
  const [dueDate, setDueDate] = useState("");
  const [dateConfirmed, setDateConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");

  function toggle(ruleId: string) {
    setSelected((prev) => (prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId]));
  }

  async function createSelected() {
    const targets = items.filter((item) => selected.includes(item.ruleId));
    if (!targets.length || saving) return;
    setSaving(true);
    setError("");
    setProgress({ done: 0, total: targets.length });
    let created = 0;
    const succeededRuleIds = new Set<string>();
    const failedByIndex = new Map<number, string>();
    let nextIndex = 0;
    const workers = Math.min(3, targets.length);
    await Promise.all(
      Array.from({ length: workers }, async () => {
        while (nextIndex < targets.length) {
          const index = nextIndex++;
          const item = targets[index]!;
          try {
            await createTask({
              title: item.title.slice(0, 200),
              notes: item.nextStep.slice(0, 6000),
              dueDate: dueDate || null,
              dateConfirmed: Boolean(dueDate && dateConfirmed),
              assessmentId,
              ruleId: item.ruleId,
            });
            created++;
            succeededRuleIds.add(item.ruleId);
          } catch {
            // Record each failed item so already-created tasks remain intact and the user sees what failed.
            failedByIndex.set(index, item.title);
          }
          setProgress({ done: created + failedByIndex.size, total: targets.length });
        }
      }),
    );
    if (succeededRuleIds.size > 0) {
      setSelected((prev) => prev.filter((id) => !succeededRuleIds.has(id)));
    }
    const failedTitles = [...failedByIndex.entries()].sort((a, b) => a[0] - b[0]).map(([, title]) => title);
    await refreshTaskViews(qc);
    setSaving(false);
    if (failedTitles.length > 0) {
      setError(
        `Added ${created} of ${targets.length} tasks. Could not add: ${failedTitles.join(", ")}. Try those again.`,
      );
      return;
    }
    toast({
      title: created === 1 ? "1 task added" : `${created} tasks added`,
      description: "Find them under Tasks.",
    });
    onClose();
  }

  return (
    <section
      className="surface mt-6 border-primary/40 p-5 sm:p-6"
      aria-labelledby="batch-tasks-title"
      data-testid="panel-batch-tasks"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Add multiple tasks</p>
          <h2 id="batch-tasks-title" className="font-display mt-1 text-2xl">
            Choose results to track in your Tasks
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Your own personal to-do list. Valo does not file anything or contact any authority for you.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setSelected(items.map((item) => item.ruleId))}
          >
            Select all
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected([])}>
            Clear
          </button>
        </div>
      </div>

      <ul className="mt-4 grid gap-2">
        {items.map((item) => {
          const checked = selected.includes(item.ruleId);
          return (
            <li key={item.ruleId}>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-sidebar/40 p-3 text-sm hover:bg-secondary/50">
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
                  checked={checked}
                  disabled={saving}
                  onChange={() => toggle(item.ruleId)}
                  data-testid={"checkbox-batch-task-" + item.ruleId}
                />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{item.title}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {item.label} · Rule {item.ruleId}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="mt-4 grid gap-3 rounded-xl border border-border p-4 sm:grid-cols-2 sm:items-end">
        <div>
          <label className="label" htmlFor="batch-due-date">
            Optional shared due date
          </label>
          <input
            id="batch-due-date"
            type="date"
            className="field"
            value={dueDate}
            disabled={saving}
            onChange={(e) => {
              setDueDate(e.target.value);
              if (!e.target.value) setDateConfirmed(false);
            }}
          />
        </div>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-[hsl(var(--primary))]"
            disabled={!dueDate || saving}
            checked={dateConfirmed}
            onChange={(e) => setDateConfirmed(e.target.checked)}
          />
          <span className={!dueDate ? "text-muted-foreground" : ""}>
            I confirmed this due date from an official source
          </span>
        </label>
      </div>

      {error && (
        <p role="alert" className="mt-4 rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={saving || selected.length === 0 || (Boolean(dueDate) && !dateConfirmed)}
          onClick={() => void createSelected()}
          data-testid="button-create-batch-tasks"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {saving
            ? `Adding ${progress.done} of ${progress.total}…`
            : selected.length === 1
              ? "Add 1 task"
              : `Add ${selected.length} tasks`}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={onClose}>
          Cancel
        </button>
        {dueDate && !dateConfirmed && (
          <p className="text-xs text-muted-foreground">
            Tick the confirmation box above or clear the shared due date to continue.
          </p>
        )}
      </div>
    </section>
  );
}
