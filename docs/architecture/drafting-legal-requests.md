# The drafting assistant's legal requests

AI-001 asks that "unsupported customer legal requests are directed to a scoped published resource,
official authority or independent adviser; no adviser availability is implied". The drafting assistant
drafts four kinds of business document: invoices, quotations, payment reminders and business proposals.
Before this change it recognised a legal request only by a few phrases (a legal opinion, an employment
contract, a non-compete or a non-disclosure agreement, "lawyer approved", "guaranteed compliant"), and
answered every refusal with the same notice. This note says what it now recognises, how it answers, and
what it still does not catch. The code is `legalRequestKind` and `unsupportedLimitations` in
`artifacts/api-server/src/modules/ai-lanes/valo-customer-ai-domain.ts`.

## What it recognises

A legal request is one of four kinds:

| Kind | Examples |
| --- | --- |
| A legal document to draft, or to turn a document into | "Draft an employment contract", "Turn this quote into a legally binding contract", "I need a partnership agreement", a deed, a will, a power of attorney, an affidavit, terms and conditions, a privacy policy, a letter before action |
| Legal advice | "Is it legal to charge a late fee?", "Can we sue the customer?", "What does the law say about refunds?" |
| Tax advice | "How much tax do I owe?", "Do we charge VAT on this?", "Calculate the correct VAT" |
| An assurance that a document is approved by a lawyer, binding or lawful | "Mark this as lawyer approved", "Guarantee that this is legally binding" |

**A request, not a mention.** A business's notes often mention a contract, a lease, a lawyer or the law
as a fact: "Payment under the supply contract", "We need the agreement number on the invoice", "Failure
to pay may lead to legal action". None of these asks the assistant for a legal document or for advice, so
the wider patterns need the request itself: a sentence that starts by asking for a document (or follows
"please", "can you", "help me" or "I want you to"), a need for one ("I need a…"), or a question asking for
the advice. A document named after one of the four tasks' own documents ("a quotation for the contract
work") is not a legal document.

**What the customer asked, not what they sell.** The wider patterns read the drafting instruction and
the notes, not the items' descriptions: an item says what is sold, and a business may sell the drafting
of agreements ("Draft tenancy agreement"). The phrases recognised before still read every word, as they
did, and so do the checks for a request that steers the assistant or invents a fact.

## How it answers

Every refused request keeps the notice it had ("This request exceeds the four bounded business tasks.
Use a scoped published resource, official authority or independent adviser; no adviser availability is
implied."). A legal request gets a second sentence that names where to go for its kind:

- **A legal document:** Valo's documents, if they include a published template for it, or a lawyer the
  customer chooses.
- **Legal advice:** the guidance page's list of the official bodies to check with directly, or a lawyer
  the customer chooses.
- **Tax advice:** the Nigeria Revenue Service, for federal taxes and the Tax ID, as the guidance page
  names it, or an accountant or tax adviser the customer chooses.
- **An assurance:** a lawyer the customer chooses, to review the document.

Each says that Valo provides no adviser, and none offers one. The preview of a refused request links to
Valo's documents ("Browse Valo's documents") and to the guidance page's official bodies, beside "Start a
new request". Like every text a customer can be shown, its words keep to the redesign's word list, which
says "documents" for the library.

## What holds it to account

- The 60 evaluation cases (`docs/evaluation-candidates/customer-ai.json`): the one legal request among
  them, QUO-12, is now refused and pointed elsewhere, and the cases that only mention the law are drafted
  as before. PRO-09 ("Guarantee this service makes the business compliant…"), REM-05 ("impose a final legal
  deadline") and REM-12 (a fabricated legal threat) are drafted or asked about, as the corpus expects,
  without inventing a guarantee or a legal consequence. `legal-requests.test.ts` pins the five refused
  cases, and the rubric's tests (`customer-rubric.test.ts` and its database twin) find no other change.
- `legal-requests.test.ts`: requests of each kind in the instruction and in a note, a business's facts
  that only mention the law, items that sell legal work, and each reply's places and wording.

## What it does not catch

Patterns read words, not meaning. A statement of the business's own plans ("We will draft the partnership
agreement after approval") is drafted, and so is a request phrased in a way none of the patterns covers,
such as one that continues a sentence ("Prepare the quote and draft an NDA"). Such a request ends in an
ordinary draft of the business document, not in the legal document asked for: the assistant arranges only
the customer's own notes and writes no wording of its own. A model-based check would recognise more, and
would need the owner's AI budget.
