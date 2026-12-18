import type { ReactNode } from "react";
import { ArrowRight, ChevronDown, FileText, Link2, Scale, Search } from "lucide-react";
import { PublicLink as Link } from "@/components/public-link";
import { SampleDocumentPreview } from "@/islands/sample-document-preview";
import { SampleSale, SampleSaleProvider, InvoiceExampleLink } from "@/islands/sample-sale";
import { backgroundJobsPaused, basePath } from "@/lib/env";
import { formatCount } from "@/lib/format";
import { landingTasks } from "@/lib/landing-tasks";
import { launchedSite } from "@/lib/launch";
import { publicSampleInvoiceData } from "@/lib/sample-documents";
import { ANY_DOCUMENT, signUpFor } from "@/lib/start";
import type { HomeSections } from "./home-sections";

const WRAP = "mx-auto w-full max-w-[80rem] px-[clamp(1.25rem,3vw,2rem)]";
const SPACE = "py-10 sm:py-14 lg:py-16";
const H2 = "font-display text-4xl leading-[1.06] sm:text-5xl";

const INLINE =
  "font-medium text-primary underline decoration-primary/45 underline-offset-4 hover:decoration-primary";
const ARROW_LINK =
  "mt-5 inline-flex min-h-11 items-center gap-2 font-semibold text-primary hover:underline underline-offset-4";
const TEMPLATE_LIBRARY = "/library?type=template";

export function Home({
  rules,
  templates,
  industriesCount,
  livePayments,
  paused = backgroundJobsPaused(),
  sections,
}: {
  rules: string[] | null;
  templates: number | undefined;
  industriesCount?: number | undefined;
  livePayments: boolean | null;
  paused?: boolean | undefined;
  sections: HomeSections;
}) {
  return (
    <>
      <SampleSaleProvider>
        <Hero rules={rules} />
        <div className={WRAP + " pb-5"}>
          <SampleDocumentPreview />
          <nav aria-label="On this page" className="mt-2 flex flex-wrap gap-x-5 text-sm">
            <a href="#home-how" className={INLINE + " py-3"}>
              How it works
            </a>
            <a href="#home-pricing" className={INLINE + " py-3"}>
              Pricing
            </a>
            <a href="#home-questions" className={INLINE + " py-3"}>
              Questions
            </a>
          </nav>
        </div>
      </SampleSaleProvider>
      <LibrarySearch templates={templates} industriesCount={industriesCount} />
      {sections.industries}
      {sections.checker}
      <HowItWorks paused={paused} />
      {sections.featured}
      {sections.topics}
      {sections.pricing}
      <Questions livePayments={livePayments} />
    </>
  );
}

function Hero({ rules }: { rules: string[] | null }) {
  const canCheck = !!rules?.length;
  // Give instant press feedback. On touch WebKit a tap transition can stay running after Back.
  const action =
    "btn min-h-14 justify-between gap-3 rounded-md px-4 py-3 text-left text-base leading-tight whitespace-normal transition-none sm:px-5";
  return (
    <section
      className={
        WRAP + " grid items-center gap-5 pt-6 sm:pt-10 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pt-12"
      }
      aria-labelledby="home-title"
    >
      <div id="home-introduction" className="min-w-0">
        <p className="eyebrow">For Nigerian small businesses</p>
        <h1
          id="home-title"
          className="font-display mt-3 text-[clamp(2.05rem,4.5vw,3.8rem)] leading-[1.03] tracking-[-0.035em]"
          data-testid="text-headline"
        >
          Make your business documents.{" "}
          <em className="block text-balance text-[#416e69] dark:text-[#a3d0c8]">
            {canCheck ? "See which rules may apply." : "Explore business requirements."}
          </em>
        </h1>
        <p className="mt-3 max-w-xl text-base leading-relaxed text-muted-foreground">
          Start without an account. Try an example or read guidance with links to official sources.
        </p>
        <div className="mt-5 grid auto-rows-fr gap-2 sm:grid-cols-2">
          <Link href={TEMPLATE_LIBRARY} className={action + " btn-primary"} data-testid="link-hero-documents">
            <FileText className="size-5 shrink-0" aria-hidden />
            <span className="grow">Browse templates</span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
          <Link
            href={canCheck ? "/checker" : "/compliance"}
            className={action + " border border-primary bg-card text-primary hover:bg-accent"}
            data-testid="link-hero-compliance"
          >
            <Scale className="size-5 shrink-0" aria-hidden />
            <span className="grow">
              {canCheck ? "Check my requirements" : "Browse business requirements"}
            </span>
            <ArrowRight className="size-4 shrink-0" aria-hidden />
          </Link>
        </div>
        {!canCheck && (
          <p className="mt-3 text-sm text-muted-foreground" data-testid="home-check-availability">
            {rules === null ? (
              <>
                We couldn’t confirm whether personalised checks are available.{" "}
                <a href={basePath + "/"} className={INLINE}>
                  Try again
                </a>
                .
              </>
            ) : (
              "Personalised checks are being prepared. You can browse the guides now."
            )}
          </p>
        )}
        <div className="mt-5 border-t border-border pt-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="font-display text-2xl sm:text-3xl">What do you need today?</h2>
            <InvoiceExampleLink className={INLINE + " inline-flex min-h-11 items-center text-sm"} />
          </div>
          <p className="mb-2 mt-1 text-xs text-muted-foreground">
            Free guided forms — create a free account to fill in and save your draft.
          </p>
          <ul className="grid grid-cols-2 gap-x-4 sm:gap-x-6" data-testid="list-tasks">
            {landingTasks().map((task) => (
              <li key={task.id} className="flex border-t border-border">
                <Link
                  href={signUpFor(task.id)}
                  className="group flex min-h-11 w-full items-center justify-between gap-1.5 py-2 text-sm font-medium text-primary hover:underline"
                  data-testid={"link-task-" + task.id}
                >
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug">
                    <span>{task.task}</span>
                    <span className="inline-block rounded-full bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground no-underline">
                      Free
                    </span>
                    <span className="sr-only"> · {task.with}</span>
                  </span>
                  <ArrowRight className="size-4 shrink-0" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-muted-foreground">
            <Link href={signUpFor(ANY_DOCUMENT)} className={INLINE} data-testid="link-hero-create">
              Create a document
            </Link>{" "}
            or choose a task above. Sign in to save your draft.
          </p>
        </div>
      </div>
      <Examples canCheck={canCheck} />
    </section>
  );
}

function Examples({ canCheck }: { canCheck: boolean }) {
  const { values, tables } = publicSampleInvoiceData();
  return (
    <SampleSale
      issuer={values.issuerName!}
      recipient={values.recipientName!}
      product={tables.items![0]!.description!}
      unit={Number(tables.items![0]!.unitPriceKobo)}
      delivery={Number(tables.items![1]!.unitPriceKobo)}
    >
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-card px-4 py-3 text-sm">
        <Link2 className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="font-medium">
          {canCheck ? "Which documents fit your business?" : "Explore your industry."}
        </span>
        <Link href="/industries" className={INLINE + " inline-flex min-h-11 items-center"}>
          Find your toolkit
        </Link>
      </div>
    </SampleSale>
  );
}

const SEARCH_TERMS = [
  "Invoice",
  "Employment contract",
  "Annual returns",
  "NAFDAC",
  "Tax ID",
  "Data protection",
];

function LibrarySearch({
  templates,
  industriesCount,
}: {
  templates: number | undefined;
  industriesCount: number | undefined;
}) {
  const scopeParts = [
    templates !== undefined
      ? `${formatCount(templates)} published ${templates === 1 ? "template" : "templates"}`
      : null,
    industriesCount !== undefined
      ? `${formatCount(industriesCount)} ${industriesCount === 1 ? "industry" : "industries"}`
      : null,
  ].filter(Boolean);
  return (
    <section className="border-y border-border bg-sidebar" aria-labelledby="home-search-label">
      <form
        action={basePath + "/library"}
        method="get"
        role="search"
        aria-label="Search templates and guidance"
        className="mx-auto max-w-3xl px-5 py-6 sm:px-8 lg:py-10"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <label id="home-search-label" htmlFor="landing-search" className="eyebrow">
            Search templates and guidance
          </label>
          {scopeParts.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="text-home-scope">
              <span data-testid={templates !== undefined ? "text-template-count" : undefined}>
                {scopeParts.join(" · ")}
              </span>
            </p>
          )}
        </div>
        <div className="mt-3 flex items-center gap-2 border-b-2 border-foreground pb-2 sm:gap-4">
          <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <input
            id="landing-search"
            name="q"
            type="search"
            placeholder="Try invoice, NAFDAC, tax…"
            className="font-display min-h-11 min-w-0 grow bg-transparent px-1 text-xl leading-tight placeholder:text-muted-foreground sm:text-3xl"
          />
          <button type="submit" className="btn btn-primary shrink-0 rounded-md px-3 sm:px-5">
            Search
          </button>
        </div>
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="Suggested searches">
          {SEARCH_TERMS.map((term) => (
            <li key={term}>
              <Link
                href={"/library?q=" + encodeURIComponent(term)}
                className="inline-flex min-h-11 items-center rounded-full border border-border px-3.5 text-sm text-muted-foreground hover:border-primary hover:text-primary sm:min-h-9 sm:px-3"
              >
                {term}
              </Link>
            </li>
          ))}
        </ul>
      </form>
    </section>
  );
}

const steps = (paused: boolean) => [
  ["Choose a template or guide", "Search by topic or browse your industry."],
  [
    "Review the document or guidance",
    "Read the file description or see why a requirement may apply. Follow the source link to the official text.",
  ],
  [
    "Prepare your paperwork",
    paused
      ? "Sign in for a private draft. Download an available template in its listed format, make a Word file or a PDF for a document you created, or print its preview."
      : "Sign in for a private draft. Download an available template in its listed format, or request a Word or PDF export for a document you created.",
  ],
  [
    "Save and track your next steps",
    "Add tasks and tick them off in your workspace. Filings and applications go to the relevant authority.",
  ],
];

function HowItWorks({ paused }: { paused: boolean }) {
  return (
    <section className={WRAP + " " + SPACE} aria-labelledby="home-how">
      <p className="eyebrow">How it works</p>
      <h2 className={H2 + " mt-3"} id="home-how">
        From a first question to finished paperwork.
      </h2>
      <ol className="mt-8 divide-y divide-border border-y border-border">
        {steps(paused).map(([title, description], index) => (
          <li
            key={title}
            className="grid items-baseline gap-2 py-5 sm:grid-cols-[4rem_1fr] sm:gap-x-6 lg:grid-cols-[5rem_0.85fr_1.15fr] lg:py-6"
          >
            <span className="font-mono text-sm text-[hsl(var(--ochre-foreground))]">Step {index + 1}</span>
            <h3 className="font-display text-2xl leading-tight">{title}</h3>
            <p className="leading-relaxed text-muted-foreground sm:col-start-2 lg:col-start-auto">
              {description}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function homeFaqEntries(livePayments: boolean | null): readonly [string, ReactNode][] {
  return [
    [
      "Is Valo affiliated with a government agency?",
      <>
        Valo is independent. Government agencies publish the official rules and receive applications. Find
        their websites in our{" "}
        <Link href="/compliance#official-sources" className={INLINE}>
          official source directory
        </Link>
        .
      </>,
    ],
    [
      "Which form should I use when filing with a government agency?",
      "Valo templates help you prepare your own business documents. Use the form or portal specified by the authority when you file.",
    ],
    [
      "Where can I check a tax question for my business?",
      <>
        Start with the{" "}
        <Link href="/library?type=guidance&q=tax" className={INLINE}>
          published tax guides
        </Link>
        . Follow the cited source and confirm your circumstances with the relevant tax authority or a
        qualified adviser.
      </>,
    ],
    [
      "What does a guide’s source date mean?",
      "Each published guide explains how that version was checked. A source date tells you when the cited material was checked. Whether a rule may apply depends on your circumstances.",
    ],
    [
      "Who can see my documents?",
      <>
        Your saved documents and revisions are private to your workspace.{" "}
        {!launchedSite() && "Use made-up business details on this preview. "}
        Our{" "}
        <Link href="/privacy" className={INLINE}>
          privacy notice
        </Link>{" "}
        explains what Valo stores and how to request access or deletion.
      </>,
    ],
    [
      "Which parts of Valo are free?",
      <>
        You can browse published guidance for free. Free templates are labelled Free. Each available paid
        edition lists its one-time price and licence.{" "}
        {livePayments === null
          ? "Check payment availability on"
          : livePayments
            ? "One-time NGN checkout via Paystack is available. See"
            : "Online checkout is currently paused. See"}{" "}
        <Link href="/pricing" className={INLINE}>
          Pricing
        </Link>
        .
      </>,
    ],
  ];
}

function Questions({ livePayments }: { livePayments: boolean | null }) {
  const answers = homeFaqEntries(livePayments);
  return (
    <section className={"mx-auto max-w-4xl px-5 sm:px-8 " + SPACE} aria-labelledby="home-questions">
      <h2 id="home-questions" className={H2}>
        Frequently asked questions.
      </h2>
      <div className="mt-6 divide-y divide-border border-y border-border" data-testid="list-questions">
        {answers.map(([question, answer]) => (
          <details key={question} className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              {question}{" "}
              <ChevronDown
                className="size-4 shrink-0 text-muted-foreground group-open:rotate-180"
                aria-hidden
              />
            </summary>
            <p className="max-w-prose pb-5 leading-relaxed text-muted-foreground">{answer}</p>
          </details>
        ))}
      </div>
      <p
        className="mt-6 rounded-md border border-dashed border-border p-4 text-sm leading-relaxed text-muted-foreground"
        data-testid="text-good-to-know"
      >
        Valo provides independent general guidance. For legal, tax or regulatory advice about your business,
        check with the authority or a qualified professional.{" "}
        <Link href="/about" className={INLINE}>
          About Valo
        </Link>
      </p>
      <Link href="/help" className={ARROW_LINK}>
        Visit the help centre <ArrowRight className="size-4" aria-hidden />
      </Link>
    </section>
  );
}
