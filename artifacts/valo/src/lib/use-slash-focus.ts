"use client";

import { useEffect, type RefObject } from "react";

/**
 * Pressing "/" moves the focus to the page's search box, the shortcut its aria-keyshortcuts names.
 * In a form field, or with Ctrl, Cmd or Alt held, "/" does what it does anyway.
 */
export function useSlashFocus(
  input: RefObject<HTMLInputElement | null>,
  {
    enabled = true,
    skipContentEditable = false,
    skipWithoutInput = false,
  }: {
    /** The shortcut works only while this is true, such as while the page shows its search box. */
    enabled?: boolean;
    /** "/" also does what it does anyway in an element made editable with contenteditable. */
    skipContentEditable?: boolean;
    /** "/" does what it does anyway while the search box is not on the page, instead of nothing. */
    skipWithoutInput?: boolean;
  } = {},
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (/INPUT|TEXTAREA|SELECT/.test(target.tagName) || (skipContentEditable && target.isContentEditable))
      )
        return;
      if (skipWithoutInput && !input.current) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, input, skipContentEditable, skipWithoutInput]);
}
