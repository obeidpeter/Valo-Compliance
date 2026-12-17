import { useEffect, useRef } from "react";

/**
 * Shows a native <dialog> as a modal while `open` is true and closes it when `open` turns false,
 * returning the focus to the element that had it when the dialog opened. Give the returned ref to the
 * <dialog>; while none is rendered, nothing happens.
 */
export function useModalDialog(
  open: boolean,
  {
    restoreFocusOnUnmount = false,
    remountedBy,
  }: {
    /** Also return the focus when the component unmounts and leaves the page with none. */
    restoreFocusOnUnmount?: boolean;
    /** A value that changes when the component renders its <dialog> afresh, such as a pause that
     * renders another tree in its place, so that the new dialog opens while `open` stays true. */
    remountedBy?: unknown;
  } = {},
) {
  const dialog = useRef<HTMLDialogElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      previousFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      element.showModal();
    } else if (!open && element.open) {
      element.close();
      const prev = previousFocus.current;
      previousFocus.current = null;
      if (prev?.isConnected) prev.focus();
    }
  }, [open, remountedBy]);
  useEffect(() => {
    if (!restoreFocusOnUnmount) return;
    return () => {
      const prev = previousFocus.current;
      previousFocus.current = null;
      if (prev?.isConnected && document.activeElement === document.body) prev.focus();
    };
  }, [restoreFocusOnUnmount]);
  return dialog;
}
