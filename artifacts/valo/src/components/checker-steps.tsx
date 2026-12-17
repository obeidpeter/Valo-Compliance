import { Check } from "lucide-react";
import { RULE_FAMILIES, type RuleFamily } from "@workspace/valo-core/checker-questionnaire";
import { cn } from "@/lib/utils";

export const CHECK_TOPICS: Record<RuleFamily, { name: string; search: string }> = {
  businessName: { name: "Business names", search: "business name" },
  tax: { name: "Tax", search: "tax" },
  product: { name: "Products", search: "NAFDAC" },
  privacy: { name: "Data protection", search: "data protection" },
};

/** The check's topics, one for each kind of rule. A kind whose rules are in use is a button to its
 * step (`onPick`) that says whether its questions need sign-in; any other kind, and every kind while
 * the rules in use cannot be read, links to its guides. */
export function CheckerTopics({
  unavailable,
  inUse,
  families,
  basePath,
  onPick,
}: {
  unavailable: boolean;
  inUse: ReadonlyMap<RuleFamily, readonly string[]>;
  families: ReadonlySet<RuleFamily>;
  basePath: string;
  onPick: (family: RuleFamily) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
      {RULE_FAMILIES.map((family) => {
        const { name, search } = CHECK_TOPICS[family];
        const active = !unavailable && inUse.has(family);
        const label = active
          ? families.has(family)
            ? "Go to questions"
            : "Sign-in needed"
          : unavailable
            ? "Browse guides"
            : "Guides only";
        const contents = (
          <>
            <span className="block font-semibold">{name}</span>
            <span className="mt-1 block text-xs underline underline-offset-2">{label}</span>
          </>
        );
        const style =
          "min-w-0 rounded-md border border-border p-3 text-left transition-colors hover:bg-secondary";
        return active ? (
          <button
            type="button"
            key={family}
            className={style + " bg-secondary/60 text-primary"}
            data-testid={"topic-" + family}
            onClick={() => onPick(family)}
          >
            {contents}
          </button>
        ) : (
          <a
            href={basePath + "/library?type=guidance&q=" + encodeURIComponent(search)}
            className={style}
            key={family}
            data-testid={"browse-topic-" + family}
          >
            {contents}
          </a>
        );
      })}
    </div>
  );
}

/** The check's steps, each a button that goes to it (`onPick`), the current one marked, and each that
 * `stepsDone` marks ticked. progressOf marks a step once all the questions it counts are dealt with, so
 * never the review step, which asks none. */
export function CheckerSteps({
  steps,
  step,
  stepsDone,
  onPick,
}: {
  steps: readonly string[];
  step: number;
  stepsDone: readonly boolean[];
  onPick: (step: number) => void;
}) {
  return (
    <ol className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:flex lg:flex-col" aria-label="Steps">
      {steps.map((s, i) => {
        const done = stepsDone[i] ?? false;
        return (
          <li key={s}>
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={i === step ? "step" : undefined}
              className={cn(
                "relative flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm transition-colors lg:gap-3 lg:px-3",
                i === step
                  ? "bg-accent font-medium text-accent-foreground"
                  : "text-muted-foreground hover:bg-secondary",
              )}
              data-testid={"button-step-" + i}
            >
              <span
                className={cn(
                  "grid h-6 w-6 shrink-0 place-items-center rounded-full border font-mono text-[0.7rem]",
                  done ? "border-primary bg-primary text-primary-foreground" : "border-border",
                )}
              >
                {done ? <Check className="h-3 w-3" /> : i + 1}
              </span>
              {s}
              {done && <span className="sr-only"> (answered)</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}
