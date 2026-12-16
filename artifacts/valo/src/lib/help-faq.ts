import { backgroundJobsPaused } from "./env";

export type HelpFaqEntry = {
  question: string;
  answer: string;
};

/** Plain-text FAQ entries matching the Help page's permanent questions for FAQPage structured data. */
export function helpFaqEntries(): HelpFaqEntry[] {
  const paused = backgroundJobsPaused();
  return [
    {
      question: "How do I make a document?",
      answer:
        'Sign in and choose "New document". Pick one of the twelve everyday documents, such as an invoice, a quotation or a receipt, and answer its questions. Or start with a blank document. Valo saves the document as you work, and shows when it has.',
    },
    {
      question: "Does anyone at Valo check a document I write?",
      answer:
        'No. A document you write is your own. It is marked "Draft", nobody at Valo reviews it, and it does not tell you what the law requires.',
    },
    {
      question: "Can I download my document as a PDF or Word file?",
      answer: paused
        ? "Open the saved draft in My documents. Make a Word file, use Print preview to save a PDF, or download a file that is already ready. For a blank starting file, open Templates and check the edition’s available formats."
        : "Open the saved draft in My documents. Choose an available format and check the export status before downloading. For a blank starting file, open Templates and check the edition’s available formats.",
    },
    {
      question: "What happens if I edit the same document in two tabs?",
      answer:
        "Valo notices when another tab has saved the document first. It keeps your unsaved text and asks what you want to do.",
    },
    {
      question: "Does restoring an earlier version of a document delete the later ones?",
      answer:
        "No. Restoring saves the earlier text again as the newest version. Nothing in the history is overwritten.",
    },
    {
      question: "Why is the list of documents or guides empty?",
      answer:
        "Clear the filters or try another search. Only published items appear. You can still start a private document or check your requirements.",
    },
    {
      question: "How do I find out which requirements may apply to my business?",
      answer:
        'Open Check requirements and answer the questions about your business. You do not need an account. If you are not sure of an answer, choose "I do not know". Valo then shows what its published rules say for your answers, and why, with the official source. Where no published rule covers your answers, the page says so. That does not mean you are exempt.',
    },
    {
      question: "Is this legal, tax or accounting advice?",
      answer:
        "No. Valo gives general information with its sources, and tools for writing your own documents. It does not provide legal, tax or accounting advice, and no regulator endorses it.",
    },
    {
      question: "What time zone are dates and times in?",
      answer: "Lagos time, wherever you are.",
    },
    {
      question: "Will Valo remind me about a due date?",
      answer: paused
        ? "Email reminders are paused. Open Reminders in your workspace to download calendar alerts for confirmed due dates."
        : "Only if you turn reminders on, and only for a task with a due date you have confirmed. Valo does not send reminder emails to customers yet. You can save your choices now, and the Reminders page shows what has happened to each reminder.",
    },
    {
      question: "I cannot sign in, or my email is not verified.",
      answer:
        'Use "Forgot password" on the sign-in screen, or finish the email verification step. If your account is suspended or you are still stuck, use Trouble signing in, which works without signing in.',
    },
    {
      question: "How do I get a copy of my data, or ask for it to be corrected or deleted?",
      answer: paused
        ? 'Sign in and choose "Privacy and data" in the account menu. Download an existing ready file before it expires, or select "Full data request" to ask staff for a copy. You can also ask staff to correct or delete your data.'
        : 'Sign in and choose "Privacy and data". It is in the account menu at the top of the page, and in the menu on a phone. There you can download a copy of your workspace data and save a correction or deletion request for staff.',
    },
    {
      question: "I cannot find my draft.",
      answer:
        "Sign in to the account where you saved it and open My documents. Search for the title and clear any filters. My templates lists purchased originals. A draft you started from one lives in My documents.",
    },
    {
      question: "I cannot download my template.",
      answer:
        "Open My templates in the purchasing account. Search for the title and check its edition. If a download is unavailable, open the order in Purchases for its status. For a free edition, sign in and open it in Free templates.",
    },
    {
      question: "My payment is pending or my file is missing.",
      answer:
        "Open Purchases and check the existing order before trying to buy again. If you still need help, report a problem with the order reference and edition title. Keep card details, passwords, verification codes and private files out of the message.",
    },
    {
      question: "Where do I read the reply to a request I sent?",
      answer:
        "Sign in and open Report a problem. Your requests are listed under the form, each with any reply from staff. Valo does not email replies yet.",
    },
  ];
}
