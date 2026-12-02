/** The wordmark link's classes, for a shell that links home with its own link component. */
export const WORDMARK_LINK_CLASS = "group inline-flex items-center gap-2.5";

/** The wordmark itself, with no link and no router: the browser app and the server-rendered pages
 * both draw it. */
export function WordmarkMark({ compact = false }: { compact?: boolean }) {
  return (
    <>
      <span className="grid h-9 w-9 place-items-center rounded-[7px] bg-primary text-primary-foreground">
        <svg viewBox="0 0 48 48" className="h-8 w-8" aria-hidden="true">
          <path
            d="M9 10 24 35 39 10"
            fill="none"
            stroke="currentColor"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <circle cx="39" cy="10" r="3.1" fill="#d7a54b" />
          <path d="M9 40h30" stroke="#d7a54b" strokeWidth="1.7" />
        </svg>
      </span>
      <span className={compact ? "sr-only" : "font-display text-[1.8rem] lowercase leading-none"}>
        Valo
        <span aria-hidden="true" className="text-[hsl(var(--ochre))]">
          .
        </span>
      </span>
    </>
  );
}
