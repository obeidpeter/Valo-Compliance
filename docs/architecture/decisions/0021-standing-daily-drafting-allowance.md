# 0021 — A standing daily allowance for customers' drafting

Date: 2026-11-28. Status: **accepted under the owner's delegation**, for the path only. On 24 November
2026 the product owner approved the finishing plan and left its decisions to be made for them ("Implement
all (make the best decisions for me)"). The plan's delegated decision 4 reads: "Its decision record is
written and its path is built, switched off. The amount is an AI budget, which only the owner sets
(AGENTS.md section 1). Until the owner records one, the allowance is nothing and no customer request
reaches a model." This record sets out that path. It records no amount. Nobody but the owner records
one, and until they do, nothing here lets a request reach a model.

## Context

AI-001 asks Valo to draft invoices, quotations, payment reminders and business proposals. AI-007 asks it
to "enforce workspace and global limits", and accepts when "a quota breach stops new AI calls without
blocking manual document access". AI-002 allows one retry of an invalid answer, and AI-009 asks for a
kill switch.

Today a customer's own request never reaches a model. The drafting assistant asks one only inside an
operator command that holds the owner's approval of an exact finite package, and every piece of work
in such a package is bound to one of the 60 frozen evaluation cases (`assertFiniteWorkShape`,
`assertFiniteWorkBindings`). A request from the site has no such context. It ends as the manual
fallback, with the failure code `AI_MANAGED_BUDGET_HELD`, and no model is asked.

The finite allocation behind those packages (decision 0008's ledger) was built for finite evaluation
work, not for a standing service:

- It holds US$30 for its whole life, and 94 customer attempts for its whole life. It has no notion of a
  day, and its entries carry no time.
- An approval lasts at most 24 hours. Only one can be current, and once revoked it cannot be enabled
  again.
- The whole ledger is one JSON row. Every attempt locks and rewrites it several times.
- An attempt whose outcome is not known keeps its reservation and a concurrency slot for good. Two
  such attempts stop every dispatch, the evaluation lanes' too.
- A receipt above its bound suspends the whole allocation, evaluation work included, and the
  customer's database role cannot lift the suspension.
- Its database functions name the one allocation, its cap, its prices and its limits.

The drafting assistant's two daily allowances (commercial settings, ADM-006) count drafts, not money.
They let more drafts be asked for, and say so: spending stays bounded by the approved inference budget.

## Decision

1. **A second budget, apart from the finite allocation.** Customers' drafting gets a standing budget of
   its own, counted per day. The finite allocation, its packages and its ledger stay as they are, for
   evaluation work. Neither budget can spend the other's money, and a halt in one stops nothing in the
   other.
2. **The owner records the amount.** It is a commercial setting, "the drafting assistant's daily
   spending", in US cents a day. The owner records it on the screen where they record prices and the two
   draft allowances, with the same preview, checksum and approval reference, and with their own sign-in
   as the approval's author. Its default is nought, so until the owner records a value the allowance is
   nothing. A value is a whole number from nought to 2,000 (US$20 a day). The database refuses any
   other, as well as the code: a larger one is far more likely a typing error, and this one is money.
   Recording a value is the owner's approval of that AI budget, and nothing else records one. Tests
   record synthetic amounts in their own disposable databases only.
3. **A day is a day in UTC.** The draft allowances already reset at midnight UTC, which is 01:00 in
   Lagos, and this one resets with them.
4. **Each attempt reserves the most it can cost.** Its input is counted as one token for each byte of
   the request as it is sent, plus 4,096 tokens for what the provider adds, and never less than 4,096
   tokens. Every token stands for at least one byte, so a request never has more tokens than bytes. Its
   output is counted at the request's own limit, 8,192 tokens. Both are priced at the managed route's
   recorded prices (750 nano-dollars an input token and 4,500 an output token) with its 10% uplift. A
   request of 6,000 bytes reserves US$0.0489. The largest request the drafting form accepts (20 notes of
   1,000 characters and an instruction of 1,000, each character escaped as far as it can be) reserves
   less than US$0.17. The finite path's reservation, which assumes a request filling the whole
   400,000-token context, is US$0.3706.
5. **The day's spending** is the charges of the attempts settled that day, plus the reservations of
   those not settled. An attempt is admitted only while the day's spending plus its own reservation
   stays within the day's amount.
6. **A ledger of its own, one row per attempt.** Each row names the draft, the attempt (1 or 2), the UTC
   day, the reservation, the charge, the status, the setting it was reserved under and the provider's
   response identifier, which is used once. It names no workspace: the functions check the draft
   against the caller's workspace, so erasing a workspace leaves each day's spending as it was. Only
   database functions write it, as decision 0008's functions write the finite ledger. The customer's
   database role may execute them and has no privilege on the table. The usage screen reads the day's
   totals through a function that returns those totals and nothing else, as
   `valo_customer_ai_reservations` does today. The prices and the uplift are copied into the
   functions. Changing them needs a migration, as it does for decision 0008.
7. **At most two attempts in flight**, across all workspaces. An attempt counts as in flight from its
   reservation until it settles, until its outcome is marked unknown, or for two minutes, whichever
   comes first. The two-minute limit lets a process that stopped mid-call hold no slot for long. Its
   reservation still counts against its day.
8. **An outcome that is not known.** A timeout, an error once the request may have gone out, or an
   unreadable receipt leaves the attempt unknown. It keeps its whole reservation against its day, so
   the day's money stays bounded, but it holds no slot. The next day starts clean.
9. **A receipt above its reservation halts the allowance.** No attempt is admitted again until the
   owner records the amount again, which is a new version of the setting. Evaluation work, the editor
   and everything else go on.
10. **The pauses.** The function that reserves an attempt reads all AI's pause, the drafting assistant's
    own and the workspace's in the same short transaction, just before the call. The transaction that
    saves the answer reads them again, as the drafting service does already. A pause that begins between
    the two keeps the answer out of the draft.
11. **The retry.** A draft may have a second attempt only after its first has settled and the service
    refused its answer (AI-002). The second attempt needs its own reservation.
12. **One way in.** Only the drafting service opens this path. A repository rule enforces this, as
    `inference-bindings` does for the finite path. The request is the one the finite path sends: the
    same model, output limit and answer schema, no tools and no automatic retries. Nothing is held while
    the model is asked.
13. **Development only.** The path refuses outside the development runtime, whatever the setting says.
    Production stays off until a reviewed launch change exists (AGENTS.md section 1).
14. **What a customer sees.** With no amount recorded, nothing changes: a draft request ends as the
    manual fallback. Once the day's allowance is used up, a request ends as the manual fallback and
    says when the allowance resets. The editor, saved documents, the data download, purchases and
    downloads work either way (AI-007). The per-minute limit and the two draft allowances still apply.

## What it costs

- A migration with the ledger's table, and another with its functions and their grants. The scoped
  role's list of functions grows by those functions alone, and its privileges not at all.
- A new commercial setting key, which needs a migration to its check and a change to the API contract.
- A dispatcher path for the customer lane that is not tied to a finite batch, with its own repository
  rule and the raw SQL its functions are called with.
- When the owner records an amount, development requests send their redacted notes to the provider
  within it. Development holds synthetic data only (AGENTS.md section 8). The provider's storage
  setting, the notice's wording (redesign decision 13) and the processor review are separate rows of
  the finishing plan, and this record decides none of them.

## Alternatives considered

- **A new finite allocation each day.** Each day would need its own allocation in decision 0008's
  ledger. Its functions name the one allocation and its limits, every request would still need a frozen
  case, an unknown outcome would hold a slot for good, and a suspension would stop evaluation work.
- **A finite package each day, approved by the owner.** The owner would approve a package every 24
  hours, and each request would still need a frozen case, which a customer's own request never has.
- **Counting drafts, not money.** The draft allowances bound the number of requests, not what they cost.
  An AI budget is money (AGENTS.md section 1), so the allowance is kept in money.

## How it is built

In three slices, each tested on its own, and all switched off until the owner records an amount:

1. **The ledger.** The table, its functions and their grants. A database test covers the amount and
   its default of nought, the day's spending and its reset, the two attempts in flight and their
   two-minute limit, an unknown outcome, settling, a receipt that halts the allowance, the pauses, the
   retry rule, and the customer role's narrow reach.
2. **The path.** The customer lane's standing dispatcher in `modules/ai`, the drafting service's use of
   it, and its repository rule. A database test sends drafts through the service with a stand-in
   transport, through an allowance that runs out, and through a pause.
3. **The owner's setting and what customers read.** The setting on the owner's screen, the usage the
   editor shows, and the words of each refusal.
