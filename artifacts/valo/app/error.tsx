"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function RootError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    document.title = "Something went wrong — Valo";
  }, []);

  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <div role="alert" className="surface p-8">
        <p className="eyebrow">Something went wrong</p>
        <h1 className="font-display mt-2 text-3xl">This page ran into a problem</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Try loading the page again, or go back to the home page.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className="btn btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" className="btn btn-ghost">
            Go to home
          </Link>
        </div>
      </div>
    </main>
  );
}
