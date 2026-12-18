import { useId, type ReactNode } from "react";
import { useModalDialog } from "@/hooks/use-modal-dialog";

/**
 * Asks before an action that discards something the customer entered. The button that keeps
 * everything comes first, so it takes the focus when the dialog opens, and Escape does the same.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  keep,
  confirm,
  destructive = false,
  busy = false,
  onKeep,
  onConfirm,
  testId = "dialog-confirm",
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  /** The button that leaves everything as it is. */
  keep: string;
  /** The button that goes ahead. */
  confirm: string;
  /** Highlights the confirm button as a destructive action. */
  destructive?: boolean;
  /** Disables buttons while the confirmed action is running. */
  busy?: boolean;
  onKeep: () => void;
  onConfirm: () => void;
  testId?: string;
}) {
  const dialog = useModalDialog(open, { restoreFocusOnUnmount: true });
  const id = useId();
  const bodyId = useId();
  return (
    <dialog
      ref={dialog}
      className="max-w-md rounded-2xl border border-border bg-background p-6 text-foreground shadow-xl backdrop:bg-black/40"
      aria-labelledby={id}
      aria-describedby={bodyId}
      onCancel={(event) => {
        event.preventDefault();
        onKeep();
      }}
      data-testid={testId}
    >
      <h2 id={id} className="font-display text-2xl">
        {title}
      </h2>
      <div id={bodyId} className="mt-3 text-sm leading-relaxed">
        {children}
      </div>
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={onKeep}
          data-testid="button-keep"
        >
          {keep}
        </button>
        <button
          type="button"
          className={destructive ? "btn btn-destructive btn-sm" : "btn btn-ghost btn-sm"}
          disabled={busy}
          onClick={onConfirm}
          data-testid="button-confirm"
        >
          {confirm}
        </button>
      </div>
    </dialog>
  );
}
