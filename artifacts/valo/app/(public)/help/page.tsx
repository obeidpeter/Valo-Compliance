import type { ReactNode } from "react";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { HelpFilter } from "@/islands/help-filter";
import { helpFaqGroups } from "@/lib/help-faq";
import { launchedSite } from "@/lib/launch";
import { fixedPageMetadata } from "@/server/page-metadata";

/** Asked until the launch (docs/architecture/launch-change.md): the launched site's privacy notice says what is
 * kept of a business's information. */
const REAL_DETAILS: [question: string, answer: ReactNode] = [
  "Should I enter real business information?",
  "Not yet. Valo is still being built, so please use made-up details only.",
];

export const generateMetadata = () => fixedPageMetadata("/help");

export default function Help() {
  const groups = helpFaqGroups().map((group) =>
    group.title === "Your account and your data" && !launchedSite()
      ? { ...group, questions: [...group.questions, REAL_DETAILS] }
      : group,
  );
  const numbered = groups.map((group, index) => ({
    ...group,
    id: "help-" + group.title.replaceAll(" ", "-").toLowerCase(),
    first: groups.slice(0, index).reduce((count, earlier) => count + earlier.questions.length, 0),
  }));
  return (
    <div className="mx-auto max-w-4xl px-5 py-14 lg:px-8">
      <PageHeader eyebrow="Help" title="Questions and answers">
        Choose the task you need help with. Cannot sign in?{" "}
        <PublicLink href="/account-access" className="text-primary underline underline-offset-4">
          Trouble signing in
        </PublicLink>
        . Something not working?{" "}
        <PublicLink href="/support" className="text-primary underline underline-offset-4">
          Report a problem
        </PublicLink>
        . Anything else?{" "}
        <PublicLink href="/contact" className="text-primary underline underline-offset-4">
          Contact us
        </PublicLink>
        .
      </PageHeader>
      <nav aria-label="Common help tasks" className="mb-6 flex flex-wrap gap-2">
        <PublicLink href="/account-access" className="btn btn-ghost">
          I cannot sign in
        </PublicLink>
        <PublicLink
          href="/help?q=I+cannot+find+my+draft#help-finding-your-work-and-purchases"
          className="btn btn-ghost"
        >
          I cannot find my draft
        </PublicLink>
        <PublicLink
          href="/help?q=I+cannot+download+my+template#help-finding-your-work-and-purchases"
          className="btn btn-ghost"
        >
          I cannot download my template
        </PublicLink>
      </nav>
      <section className="mb-8 border-y border-border py-5" aria-label="Practical starting points">
        <h2 className="font-display text-2xl">Plan your next task</h2>
        <div className="mt-2 grid gap-x-5 text-sm sm:grid-cols-2">
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/free-invoice-template-nigeria"
          >
            Free invoice template for Nigeria
          </PublicLink>
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/quotation-template-nigeria"
          >
            Quotation template for Nigeria
          </PublicLink>
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/employment-contract-nigeria"
          >
            Preparing an employment contract in Nigeria
          </PublicLink>
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/business-registration-nigeria"
          >
            Business registration in Nigeria
          </PublicLink>
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/nafdac-preparation"
          >
            Preparing for a NAFDAC enquiry
          </PublicLink>
          <PublicLink
            className="inline-flex min-h-11 items-center text-primary underline underline-offset-4"
            href="/glossary"
          >
            Look up a business term
          </PublicLink>
        </div>
      </section>
      <HelpFilter total={groups.reduce((sum, group) => sum + group.questions.length, 0)} />
      <div className="grid gap-10">
        {numbered.map((group) => (
          <section key={group.id} aria-labelledby={group.id} data-help-group={group.id}>
            <h2 id={group.id} className="font-display text-3xl">
              {group.title}
            </h2>
            <div className="mt-3 divide-y divide-border border-y border-border">
              {group.questions.map(([question, answer], index) => (
                <details key={question} className="group" data-testid={"faq-" + (group.first + index)}>
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-4 py-4 text-lg font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                    {question}
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 -translate-y-0.5 rotate-45 border-b-2 border-r-2 border-current text-muted-foreground transition-transform group-open:translate-y-0.5 group-open:-rotate-[135deg]"
                    />
                  </summary>
                  <p className="max-w-2xl pb-5 leading-relaxed text-muted-foreground">{answer}</p>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
