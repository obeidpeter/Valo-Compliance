import type { ReactNode } from "react";
import { PublicLink } from "@/components/public-link";
import { extractNodeText } from "@/components/structured-data";
import { backgroundJobsPaused } from "@/lib/env";

export type HelpFaqEntry = {
  question: string;
  answer: string;
};

export type HelpFaqGroup = {
  title: string;
  questions: [question: string, answer: ReactNode][];
};

/** A link inside a Help answer. */
function To({ href, children }: { href: string; children: ReactNode }) {
  return (
    <PublicLink href={href} className="text-primary underline underline-offset-4">
      {children}
    </PublicLink>
  );
}

/** The single source of truth for permanent Help page questions and FAQPage structured data. */
export function helpFaqGroups(): HelpFaqGroup[] {
  const paused = backgroundJobsPaused();
  return [
    {
      title: "Making a document",
      questions: [
        [
          "How do I make a document?",
          <>
            Sign in and choose "New document". Pick one of the twelve everyday documents, such as an invoice,
            a quotation or a receipt, and answer its questions. Or start with a blank document. Valo saves the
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
            {paused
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
            what its published rules say for your answers, and why, with the official source. Where no
            published rule covers your answers, the page says so. That does not mean you are exempt.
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
          paused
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
            Use "Forgot password" on the sign-in screen, or finish the email verification step. If your
            account is suspended or you are still stuck, use{" "}
            <To href="/account-access">Trouble signing in</To>, which works without signing in.
          </>,
        ],
        [
          "How do I get a copy of my data, or ask for it to be corrected or deleted?",
          paused
            ? 'Sign in and choose "Privacy and data" in the account menu. Download an existing ready file before it expires, or select "Full data request" to ask staff for a copy. You can also ask staff to correct or delete your data.'
            : 'Sign in and choose "Privacy and data". It is in the account menu at the top of the page, and in the menu on a phone. There you can download a copy of your workspace data and save a correction or deletion request for staff.',
        ],
      ],
    },
    {
      title: "Finding your work and purchases",
      questions: [
        [
          "I cannot find my draft.",
          <>
            Sign in to the account where you saved it and open{" "}
            <To href="/workspace/documents">My documents</To>. Search for the title and clear any filters. My
            templates lists purchased originals. A draft you started from one lives in My documents.
          </>,
        ],
        [
          "I cannot download my template.",
          <>
            Open <To href="/workspace/purchases?view=templates">My templates</To> in the purchasing account.
            Search for the title and check its edition. If a download is unavailable, open the order in{" "}
            <To href="/workspace/purchases">Purchases</To> for its status. For a free edition, sign in and
            open it in <To href="/library?type=template&access=free">Free templates</To>.
          </>,
        ],
        [
          "My payment is pending or my file is missing.",
          <>
            Open <To href="/workspace/purchases">Purchases</To> and check the existing order before trying to
            buy again. If you still need help, <To href="/support">report a problem</To> with the order
            reference and edition title. Keep card details, passwords, verification codes and private files
            out of the message.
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
            Sign in and open <To href="/support">Report a problem</To>. Your requests are listed under the
            form, each with any reply from staff. Valo does not email replies yet.
          </>,
        ],
      ],
    },
  ];
}

/** Plain-text FAQ entries derived directly from `helpFaqGroups()` for FAQPage structured data. */
export function helpFaqEntries(): HelpFaqEntry[] {
  return helpFaqGroups().flatMap((group) =>
    group.questions.map(([question, answer]) => ({ question, answer: extractNodeText(answer) })),
  );
}
