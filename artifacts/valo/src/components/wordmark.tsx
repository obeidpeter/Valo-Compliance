/** The wordmark link's classes, for a shell that links home with its own link component. */
export const WORDMARK_LINK_CLASS =
  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-sm";

/** The wordmark itself, with no link and no router: the browser app and the server-rendered pages
 * both draw it. Paths are inlined to avoid an extra slow-4G round trip for the header mark. */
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
        <path
          fill="#214638"
          stroke="#527262"
          d="M9.5.5h22l16 16v22a9 9 0 0 1-9 9h-29a9 9 0 0 1-9-9v-29a9 9 0 0 1 9-9Z"
        />
        <path fill="#e3b76b" d="m31.5.5 16 16H36.7a5.2 5.2 0 0 1-5.2-5.2Z" />
        <path
          fill="#fff8eb"
          d="M7.3 13.7h11.4v1.5c-1.8.3-2.2 1-1.5 2.6l7.6 16.7 7.4-15.7h4.7L26.1 40h-3.8L11.1 17.9c-.8-1.6-1.9-2.3-3.8-2.7Z"
        />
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
