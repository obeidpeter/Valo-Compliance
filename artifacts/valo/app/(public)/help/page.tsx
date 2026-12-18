import type { ReactNode } from "react";
import { headers } from "next/headers";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { extractNodeText, faqStructuredData, StructuredData } from "@/components/structured-data";
import { HelpFilter } from "@/islands/help-filter";
import { launchedSite } from "@/lib/launch";
import { backgroundJobsPaused } from "@/lib/env";
import { metadataOrigin } from "@/lib/public-metadata";
import { fixedPageMetadata } from "@/server/page-metadata";

/** A link inside an answer. */
function To({ href, children }: { href: string; children: ReactNode }) {
  return (
    <PublicLink href={href} className="text-primary underline underline-offset-4">
      {children}
    </PublicLink>
  );
}

/** Asked until the launch (docs/architecture/launch-change.md): the launched site's privacy notice says what is
 * kept of a business's information. */
const REAL_DETAILS: [question: string, answer: ReactNode] = [
  "Should I enter real business information?",
  "Not yet. Valo is still being built, so please use made-up details only.",
];

/** The questions, grouped by what the visitor is trying to do. Every answer is true of this build. */
const GROUPS: { title: string; questions: [question: string, answer: ReactNode][] }[] = [
  {
    title: "Making a document",
    questions: [
      [
        "How do I make a document?",
        <>
          Sign in and choose "New document". Pick one of the twelve everyday documents, such as an invoice, a
          quotation or a receipt, and answer its questions. Or start with a blank document. Valo saves the
          document as you work, and shows when it has.
        </>,
      ],
      [
        "Does anyone at Valo check a document I write?",
        'No. A document you write is your own. It is marked "Draft", nobody at Valo reviews it, and it does not tell you what the law requires.',
      ],
      [
        "Can I download my document as a PDF or Word file?",
        <>
          Open the saved draft in <To href="/workspace/documents">My documents</To>.{" "}
          {backgroundJobsPaused()
            ? "Make a Word file or a PDF, use Print preview, or download a file that is already ready."
            : "Choose an available format and check the export status before downloading."}{" "}
          For a blank starting file, open <To href="/library?type=template">Templates</To> and check the
          edition’s available formats.
        </>,
      ],
      [
        "What happens if I edit the same document in two tabs?",
        "Valo notices when another tab has saved the document first. It keeps your unsaved text and asks what you want to do.",
      ],
      [
        "Does restoring an earlier version of a document delete the later ones?",
        "No. Restoring saves the earlier text again as the newest version. Nothing in the history is overwritten.",
      ],
      [
        "Why is the list of documents or guides empty?",
        "Clear the filters or try another search. Only published items appear. You can still start a private document or check your requirements.",
      ],
    ],
  },
  {
    title: "Checking your requirements",
    questions: [
      [
        "How do I find out which requirements may apply to my business?",
        <>
          Open <To href="/checker">Check requirements</To> and answer the questions about your business. You
          do not need an account. If you are not sure of an answer, choose "I do not know". Valo then shows
          what its published rules say for your answers, and why, with the official source. Where no published
          rule covers your answers, the page says so. That does not mean you are exempt.
        </>,
      ],
      [
        "Is this legal, tax or accounting advice?",
        "No. Valo gives general information with its sources, and tools for writing your own documents. It does not provide legal, tax or accounting advice, and no regulator endorses it.",
      ],
    ],
  },
  {
    title: "Dates and reminders",
    questions: [
      ["What time zone are dates and times in?", "Lagos time, wherever you are."],
      [
        "Will Valo remind me about a due date?",
        backgroundJobsPaused()
          ? "Email reminders are paused. Open Reminders in your workspace to download calendar alerts for confirmed due dates."
          : "Only if you turn reminders on, and only for a task with a due date you have confirmed. Valo does not send reminder emails to customers yet. You can save your choices now, and the Reminders page shows what has happened to each reminder.",
      ],
    ],
  },
  {
    title: "Your account and your data",
    questions: [
      [
        "I cannot sign in, or my email is not verified.",
        <>
          Use "Forgot password" on the sign-in screen, or finish the email verification step. If your account
          is suspended or you are still stuck, use <To href="/account-access">Trouble signing in</To>, which
          works without signing in.
        </>,
      ],
      [
        "How do I get a copy of my data, or ask for it to be corrected or deleted?",
        backgroundJobsPaused()
          ? 'Sign in and choose "Privacy and data" in the account menu. Download an existing ready file before it expires, or select "Full data request" to ask staff for a copy. You can also ask staff to correct or delete your data.'
          : 'Sign in and choose "Privacy and data". It is in the account menu at the top of the page, and in the menu on a phone. There you can download a copy of your workspace data and save a correction or deletion request for staff.',
      ],
      ...(launchedSite() ? [] : [REAL_DETAILS]),
    ],
  },
  {
    title: "Finding your work and purchases",
    questions: [
      [
        "I cannot find my draft.",
        <>
          Sign in to the account where you saved it and open <To href="/workspace/documents">My documents</To>
          . Search for the title and clear any filters. My templates lists purchased originals. A draft you
          started from one lives in My documents.
        </>,
      ],
      [
        "I cannot download my template.",
        <>
          Open <To href="/workspace/purchases?view=templates">My templates</To> in the purchasing account.
          Search for the title and check its edition. If a download is unavailable, open the order in{" "}
          <To href="/workspace/purchases">Purchases</To> for its status. For a free edition, sign in and open
          it in <To href="/library?type=template&access=free">Free templates</To>.
        </>,
      ],
      [
        "My payment is pending or my file is missing.",
        <>
          Open <To href="/workspace/purchases">Purchases</To> and check the existing order before trying to
          buy again. If you still need help, <To href="/support">report a problem</To> with the order
          reference and edition title. Keep card details, passwords, verification codes and private files out
          of the message.
        </>,
      ],
    ],
  },
  {
    title: "Getting help",
    questions: [
      [
        "Where do I read the reply to a request I sent?",
        <>
          Sign in and open <To href="/support">Report a problem</To>. Your requests are listed under the form,
          each with any reply from staff. Valo does not email replies yet.
        </>,
      ],
    ],
  },
];

export const generateMetadata = () => fixedPageMetadata("/help");

/** Each group with its heading's id and the number of its first question on the page. */
const NUMBERED = GROUPS.map((group, index) => ({
  ...group,
  id: "help-" + group.title.replaceAll(" ", "-").toLowerCase(),
  first: GROUPS.slice(0, index).reduce((count, earlier) => count + earlier.questions.length, 0),
}));

export default async function Help() {
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  const faqEntries = GROUPS.flatMap((group) =>
    group.questions.map(([question, answer]) => ({ question, answer: extractNodeText(answer) })),
  );
  return (
    <div className="mx-auto max-w-4xl px-5 py-14 lg:px-8">
      {origin && <StructuredData data={faqStructuredData(faqEntries)} {...(nonce ? { nonce } : {})} />}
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
      <HelpFilter total={GROUPS.reduce((sum, group) => sum + group.questions.length, 0)} />
      <div className="grid gap-10">
        {NUMBERED.map((group) => (
          <section key={group.id} aria-labelledby={group.id} data-help-group={group.id}>
            <h2 id={group.id} className="font-display text-3xl">
              {group.title}
            </h2>
            <div className="mt-3 divide-y divide-border border-y border-border">
              {group.questions.map(([question, answer], index) => (
                <details key={question} className="group py-5" data-testid={"faq-" + (group.first + index)}>
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-medium">
                    {question}
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 shrink-0 -translate-y-0.5 rotate-45 border-b-2 border-r-2 border-current text-muted-foreground transition-transform group-open:translate-y-0.5 group-open:-rotate-[135deg]"
                    />
                  </summary>
                  <p className="mt-3 max-w-2xl leading-relaxed text-muted-foreground">{answer}</p>
                </details>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
