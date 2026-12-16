import type { ReleasedTemplate } from "@workspace/api-client-react";
import { editionExample } from "@/lib/edition-examples";
import { PublicLink as Link } from "./public-link";

export function EditionSample({ edition, guided }: { edition: ReleasedTemplate; guided: boolean }) {
  const example = editionExample(edition.title);
  if (!example) return null;
  const word = edition.formats.includes("docx");
  return (
    <div data-testid="edition-example" className="mt-4 grid min-w-0 gap-5">
      <p className="text-sm leading-relaxed">
        <strong>Who it suits</strong> · {example.who} {example.when}.
      </p>
      <figure className="relative isolate overflow-hidden rounded-md border border-border bg-card px-5 py-6 shadow-sm sm:p-8">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 -z-10 grid -rotate-12 place-items-center font-display text-6xl tracking-wider text-primary/[0.055] sm:text-8xl"
        >
          SAMPLE
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          <span className="font-mono uppercase tracking-wider">Sample · Kora Studio</span>
          <span>Edition {edition.version}</span>
        </div>
        <p className="font-display mb-5 mt-2 border-b-2 border-primary pb-4 text-2xl leading-tight text-primary">
          {edition.title}
        </p>
        <dl className="divide-y divide-border text-sm">
          {example.rows.map(([key, value]) => (
            <div key={key} className="grid gap-1 py-3 sm:grid-cols-[2fr_3fr]">
              <dt className="text-muted-foreground">{key}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        <figcaption className="mt-4 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
          Fictional example to help you plan. The purchased file has its own wording and layout.
        </figcaption>
      </figure>
      <div className="grid gap-4 text-sm leading-relaxed sm:grid-cols-2">
        <div>
          <h3 className="font-semibold">What you get</h3>
          <p className="mt-1">
            {word ? "A Word file you can edit in a compatible app." : "A PDF file to read or print."}
            {word && edition.formats.includes("pdf") ? " Also available in PDF." : ""}{" "}
            {guided
              ? "Eligible owners can also start a separate guided draft."
              : "Use the downloaded file to work on your own copy."}
          </p>
          {edition.offer && (
            <a
              className="mt-2 inline-flex min-h-10 items-center text-primary underline"
              href="#licence-heading"
            >
              Read this edition’s licence
            </a>
          )}
        </div>
        <div>
          <h3 className="font-semibold">A related free tool</h3>
          <p className="mt-1">
            For a simpler task, look for the {example.alternative.toLowerCase()} among the free templates. It
            serves a different purpose.
          </p>
          <Link
            className="mt-2 inline-flex min-h-10 items-center text-primary underline"
            href={"/library?type=template&access=free&q=" + encodeURIComponent(example.alternative)}
          >
            Find {example.alternative.toLowerCase()} →
          </Link>
        </div>
      </div>
    </div>
  );
}
