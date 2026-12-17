import { Check } from "lucide-react";
import type { MissingFieldItem } from "@/lib/api";

/**
 * The document editor's card of the details a document still needs. Each one the editor can take
 * the customer to is a button that asks the editor to go there; with nothing missing, the card says
 * so and asks for the whole document to be read before it is used.
 */
export function StillNeededCard({
  missing,
  onJump,
}: {
  missing: readonly MissingFieldItem[];
  onJump: (selector: string) => void;
}) {
  return (
    <div
      className="scroll-mt-24 rounded-md border border-border bg-card p-5"
      id="still-needed-card"
      data-testid="card-missing"
    >
      <p className="eyebrow">Still needed</p>
      {missing.length ? (
        <ul className="mt-3 grid gap-1.5 text-sm">
          {missing.map((m) => (
            <li key={m.label}>
              {m.selector ? (
                <button
                  type="button"
                  className="flex w-full items-start gap-2 rounded-md text-left transition-colors hover:text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={() => onJump(m.selector!)}
                >
                  <span
                    className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                    aria-hidden="true"
                  />
                  {m.label}
                </button>
              ) : (
                <span className="flex items-start gap-2">
                  <span
                    className="mt-[0.45rem] h-1.5 w-1.5 shrink-0 rounded-full bg-[hsl(var(--ochre))]"
                    aria-hidden="true"
                  />
                  {m.label}
                </span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 flex items-center gap-2 text-sm">
          <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" /> Nothing is missing from the
          details Valo checks. Read the whole document before you use it.
        </p>
      )}
      <p className="hint mt-3">
        {missing.length
          ? "Select any item above to jump straight to it. A document saves with details missing; Valo fills nothing in for you."
          : "A document saves with details missing. Valo fills nothing in for you."}
      </p>
    </div>
  );
}
