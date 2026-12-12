import Link from "next/link";

export default function RootNotFound() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-16">
      <div className="surface p-8">
        <p className="eyebrow">Not found</p>
        <h1 className="font-display mt-2 text-3xl">We could not find that page</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Check the web address, or browse Valo&apos;s published templates and guides.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/" className="btn btn-primary">
            Go to home
          </Link>
          <Link href="/library" className="btn btn-ghost">
            Browse templates and guides
          </Link>
        </div>
      </div>
    </main>
  );
}
