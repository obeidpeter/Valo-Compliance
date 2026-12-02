import { basePath } from "@/lib/env";

/** The wordmark link's classes, for a shell that links home with its own link component. */
export const WORDMARK_LINK_CLASS =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-sm";

/** The wordmark itself, with no link and no router: the browser app and the server-rendered pages
 * both draw it. */
export function WordmarkMark({ compact = false }: { compact?: boolean }) {
  return (
    <>
      <svg
        viewBox="0 0 48 48"
        width={36}
        height={36}
        aria-hidden="true"
        focusable="false"
        className="size-9 shrink-0"
      >
        <use href={`${basePath}/logo.svg#valo-mark`} />
      </svg>
      <span
        className={
          compact
            ? "sr-only"
            : "font-display pt-1 text-[2rem] font-medium lowercase leading-none tracking-[-0.04em]"
        }
      >
        Valo
        <span aria-hidden="true" className="text-[hsl(var(--ochre))]">
          .
        </span>
      </span>
    </>
  );
}
