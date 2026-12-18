"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { MenuPanel } from "@/components/menu-panel";

/**
 * The header of a server-rendered public page, with its menu button. The server renders the header's
 * row and the menu's contents; this island only opens and closes the menu: with the button, with
 * Escape from any control in the header, when keyboard focus moves on from the header, and on moving
 * to another page.
 */
export function HeaderWithMenu({
  row,
  menu,
  mobileAction,
}: {
  row: ReactNode;
  menu: ReactNode;
  mobileAction?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const path = usePathname();
  const previousPath = useRef(path);
  useEffect(() => {
    // The first tap may arrive while the server-rendered header is mounting.
    if (path !== previousPath.current) {
      previousPath.current = path;
      setOpen(false);
    }
  }, [path]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !headerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);
  return (
    // oxlint-disable-next-line jsx-a11y/no-static-element-interactions -- Escape from any control in the header closes the menu, and so does focus moving on from the header; the header takes no focus
    <header
      ref={headerRef}
      className="masthead"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
      // The opened menu lies over the top of the page. When keyboard focus moves on to the page, the
      // menu closes, so the control that takes the focus is not hidden under it.
      onBlur={(e) => {
        if (open && e.relatedTarget instanceof Node && !e.currentTarget.contains(e.relatedTarget))
          setOpen(false);
      }}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 lg:px-8">
        {row}
        <div className="flex items-center gap-1 lg:hidden">
          {mobileAction}
          <button
            ref={button}
            type="button"
            className="btn btn-ghost btn-sm min-h-11 min-w-11 !px-2.5"
            aria-expanded={open}
            aria-controls={open ? "mobile-menu-panel" : undefined}
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((o) => !o)}
            data-testid="button-menu"
          >
            {open ? (
              <X className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Menu className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
      {open && <MenuPanel id="mobile-menu-panel">{menu}</MenuPanel>}
    </header>
  );
}
