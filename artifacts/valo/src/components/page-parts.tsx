import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Presentational pieces a page is built from, with no router, identity or API client, so server
 * components and the browser app both render them. */
export function Skel({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg border border-border/60 bg-secondary", className)} />;
}

export function EmptyState({
  mark,
  title,
  headingLevel = 3,
  children,
  action,
}: {
  mark?: ReactNode;
  title: string;
  headingLevel?: 2 | 3;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <div
      className="surface rule-lines relative overflow-hidden px-6 py-12 text-center sm:px-12"
      data-testid="status-empty"
    >
      <div className="mx-auto max-w-md">
        {mark && (
          <div className="mx-auto mb-5 grid h-12 w-12 place-items-center rounded-full border border-border bg-card">
            {mark}
          </div>
        )}
        <Heading className="font-display text-2xl">{title}</Heading>
        {children && (
          <div className="mt-3 text-[0.95rem] leading-relaxed text-muted-foreground">{children}</div>
        )}
        {action && <div className="mt-6 flex flex-wrap justify-center gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Notice({
  tone = "ochre",
  title,
  children,
  className,
}: {
  tone?: "ochre" | "forest" | "ink";
  title: string;
  children?: ReactNode;
  className?: string;
}) {
  const tones = {
    ochre: "border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))]",
    forest: "border-[hsl(var(--forest-border))] bg-accent",
    ink: "border-border bg-secondary",
  };
  return (
    <div
      role="note"
      className={cn("rounded-lg border px-5 py-4", tones[tone], className)}
      data-testid="notice"
    >
      <p className="text-sm font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm leading-relaxed text-foreground/80">{children}</div>}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="mb-6 border-b border-border pb-5 sm:mb-10 sm:pb-8">
      <p className="eyebrow">{eyebrow}</p>
      <h1 className="font-display mt-2.5 max-w-4xl text-[clamp(1.875rem,4.5vw,3.75rem)] leading-[1.08]">
        {title}
      </h1>
      {children && (
        <div className="mt-3.5 max-w-2xl text-base leading-relaxed text-muted-foreground sm:mt-4 sm:text-lg">
          {children}
        </div>
      )}
    </header>
  );
}
