import { useEffect, type ReactNode } from "react";
import { Redirect, useLocation, useSearch } from "wouter";
import { Show, useAuth } from "@clerk/react";
import { holdDocumentTitle } from "@/lib/document-title";
import { checkoutSignInPath } from "@/lib/template-checkout";

const INTERNAL_RETURN_PATH = /^\/(?:workspace|staff)(?:\/[a-zA-Z0-9_-]+)*(?:\?[a-zA-Z0-9_=&%+-]*)?$/;

function signInRedirectTarget(path: string, search: string): string {
  if (path === "/workspace/purchases") return checkoutSignInPath(search);
  const full = search ? `${path}?${search}` : path;
  if (full !== "/workspace" && !full.includes("..") && INTERNAL_RETURN_PATH.test(full)) {
    return `/sign-in?returnTo=${encodeURIComponent(full)}`;
  }
  return "/sign-in";
}

/** Names the open screen in the document title, which browsers and screen readers announce. The
 * title names the screen, never the account's own records. Leaving the screen puts back the title
 * it found. */
function Titled({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => holdDocumentTitle(`${title} — Valo`, { restore: true }), [title]);
  return children;
}

export function RequireAuth({ title, children }: { title: string; children: ReactNode }) {
  const [path] = useLocation();
  const search = useSearch();
  const { isLoaded } = useAuth();
  if (!isLoaded) {
    return (
      <div
        role="status"
        aria-busy="true"
        className="flex min-h-[40vh] items-center justify-center text-sm text-muted-foreground"
      >
        Checking your sign-in…
      </div>
    );
  }
  return (
    <>
      <Show when="signed-in">
        <Titled title={title}>{children}</Titled>
      </Show>
      <Show when="signed-out">
        <Redirect to={signInRedirectTarget(path, search)} />
      </Show>
    </>
  );
}
