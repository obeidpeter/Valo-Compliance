"use client";

import { useIdentity } from "./identity-store";
import { PublicLink } from "@/components/public-link";
import { signUpFor } from "@/lib/start";
import { startPath } from "@/lib/landing-tasks";

export function TaskStart({ task, label }: { task: "invoice" | "quotation" | "hire"; label: string }) {
  const signedIn = useIdentity().status === "signed-in";
  const start = startPath(task);
  if (!start) return null;
  return (
    <div>
      <PublicLink
        className="btn btn-primary min-h-11 w-full sm:w-fit"
        data-testid="link-start-task"
        href={signedIn ? start : signUpFor(task)}
      >
        {label}
      </PublicLink>
      {!signedIn && <p className="mt-2 text-sm text-muted-foreground">Sign in to save your own document.</p>}
    </div>
  );
}
