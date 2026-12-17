# The drafting assistant's daily allowance (AI-007, AI-001)

[Decision 0021](decisions/0021-standing-daily-drafting-allowance.md) sets out a standing daily allowance for
customers' drafting: a budget of its own, counted per UTC day, whose amount only the owner records, and
which is nothing until they do. This note says what is built of it, slice by slice, and how each slice is
tested. Nothing in it records an amount, and until the owner records one no customer request reaches a
model.

## Slice 1: the ledger (built)

Two migrations, the first made from the Drizzle schema and the second written by hand:

- **`drafting_allowance`** adds the ledger, `valo_drafting_attempts` (`lib/db/src/schema/valo-drafting-allowance.ts`):
  one row for each time a customer's own request asks the model, with the draft, the attempt (1 or 2),
  the UTC day, the input bound, what the attempt reserved and, once its receipt arrives, what it cost,
  its status (`dispatched`, `settled`, `unknown` or `exceeded`), the setting it was reserved under and the
  provider's response identifier, which is used once. Its checks keep a receipt with a finished attempt
  alone, a settled attempt's charge within its reservation and an input bound from 4,096 to 400,000
  tokens. A row names no workspace: its draft is an opaque identifier that the functions check against
  the caller's workspace, so erasing a workspace leaves each day's spending as it was. The processing
  inventory lists the table with the drafting assistant's activity, beside the inference budget's events,
  whose receipts it keeps the same way (PRV-001). Its setting has
  no foreign key, which would let PostgreSQL refuse the settings table's truncation before that table's
  own guard could. The same migration widens the commercial settings' check to take the owner's daily
  spending, `drafting_daily_spend`, as a whole number of US cents from nought to 2,000.
- **`drafting_allowance_functions`** adds its functions. Four may be called by a customer request
  (`WORKSPACE_SCOPE_FUNCTIONS` in `lib/db/scripts/workspace-row-security.mjs`); each runs as its owner
  with a pinned search path, needs the transaction's signed workspace and acts only for a draft of that
  workspace:
  - `valo_drafting_reserve(draft, attempt, input bound)`, just before a call. It refuses unless the draft is
    the caller's, waiting for the assistant's answer and reserved for it; no pause is on (all AI's, the
    drafting assistant's own or the workspace's); an amount is recorded and not halted; a second attempt
    follows a settled first; fewer than two attempts are in flight, each counted for two minutes at most;
    and the day's spending with this attempt's reservation stays within the day's amount. It takes one
    lock for all workspaces, so each reservation reads the day whole, and returns the attempt and its
    reservation.
  - `valo_drafting_settle(attempt, receipt, model, input tokens, output tokens)`. The charge replaces the
    reservation. A charge above the reservation, an output above 8,192 tokens or a model the allocation
    does not price leaves the attempt `exceeded`, which halts the allowance until the owner records it
    again.
  - `valo_drafting_unknown(attempt)`, for an outcome that is not known. The attempt keeps its
    reservation against its day and holds no slot.
  - `valo_drafting_spend_today()`: the day, its amount, what it has spent, the attempts in flight and
    whether the allowance is halted. Nothing about any workspace.

  Three helpers are not granted: `valo_drafting_cost` prices tokens at the managed route's recorded
  prices with its 10% uplift, rounded up (the prices are copied from
  `modules/ai/inference-price-evidence.ts`, and changing them needs a migration); `valo_drafting_setting`
  reads the amount in effect; and `valo_drafting_committed` adds up a day's spending.

## Slice 2: the path (built)

- **The call** is `standingDraftingCompletion` (`modules/ai/standing-drafting.ts`). It takes the request
  the finite path sends and refuses any other before anything is reserved: another model, another
  output limit, a stream, tools, more than one answer or automatic retries
  (`modules/ai/approved-request.ts`, which the finite path uses too). Outside development it refuses.
  It loads the provider's client first, so a provider that cannot load reserves nothing and sends
  nothing. It then asks the ledger to reserve the attempt with the request's input bound (one token
  for each byte of the request as sent, plus 4,096), sends the request once with the attempt's
  timeout and no retries, and gives the ledger the receipt. A refusal to reserve holds the attempt
  with the ledger's own reason; a call that fails or times out, or a receipt without its usage,
  identifier or model, marks the attempt unknown; a receipt the ledger records as exceeding its
  reservation halts the allowance, and its answer is not used. Its prices are the finite allocation's
  own (`tokenCost`), which the ledger's `valo_drafting_cost` copies.
- **The ledger's steps** are the drafting service's: each is a short transaction of the customer's own
  workspace (`workspaceTransaction`) that calls one of the ledger's functions. Nothing is held while the
  model is asked.
- **Which way a draft goes** (`draftingLane` in `modules/ai-lanes/valo-customer-ai.ts`): within an
  operator command's approved finite package, as before; otherwise, for a customer's own request in
  its workspace's database scope, under the standing allowance while the owner has recorded an amount
  and it is not halted; otherwise not at all. Production, and a pause of all AI, of the assistant or
  of the workspace, shut both ways. A request outside its workspace's scope, such as an operator
  command's without a package, never uses the standing allowance.
- **Before the draft is reserved**, the service checks that the day has room for this request's own
  reservation. If it has none, or the allowance is halted, the draft is made from the customer's own
  fields, with words that say so (`dailyAllowanceReachedNotice`, `dailyAllowanceHaltedNotice`), and the
  manual editor stays open. The same words are used when the ledger refuses just before the call. The
  usage the editor reads says the assistant is on only while the day has room for the smallest
  reservation.
- **A second attempt** follows a refused answer, as before, after the service has read the three
  pauses again; the ledger reserves it only once the first has settled.
- **The repository rule `drafting-allowance`** (`scripts/src/valo/architecture/connections.ts`) lets
  only `modules/ai/standing-drafting.ts`, where the call is defined, and the drafting service name it.
  Tests may.

## Slice 3: the owner's setting and what customers read (built)

- **The setting** is `drafting_daily_spend`, "The drafting assistant's daily spending on customers'
  drafts", in US cents a day (`COMMERCIAL_SETTINGS` in `modules/commercial-settings`). Its default is
  nought and its most 2,000, as the database's check. The owner records it on the screen where they
  record prices and the two draft allowances, with the same preview, checksum and approval reference and
  their own sign-in as the approval's author ([commercial settings](commercial-settings.md)). Recording
  it is the owner's approval of that AI budget; nothing else records one. No value is recorded.
- **What the editor shows.** The usage the editor reads carries `allowanceNotice`: when the day's room
  is used up, "Today's AI drafting allowance is used up. The independent manual editor remains
  available, and the assistant can be asked again after midnight UTC (1:00 in Lagos)."; while the
  allowance is halted, "AI drafting is stopped while Valo checks what it has cost. The independent
  manual editor remains available."; otherwise none. The usage panel shows it below whether AI drafting
  and manual drafting are available.
- **A draft refused because two attempts are already with the assistant** says so: "The drafting
  assistant is busy with other drafts just now, so this draft is made from your own fields. The
  independent manual editor remains available, and you can ask the assistant again in a minute."

## Tests

- `lib/db/scripts/phase1-migrations.test.mjs`, in the foundation job's migration chain step, checks each
  migration's upgrade, tracked and untracked:
  - **`drafting_allowance`** keeps every row. The ledger starts empty, checks each row and is out of a
    customer's reach, and the owner's daily spending is refused unless it is a whole number of US cents
    from nought to 2,000.
  - **`drafting_allowance_functions`** keeps every row. Until the owner records an amount, or while it is
    nought, nothing is reserved. At five cents a day one attempt's reservation fits and a second does
    not until the first settles. A second attempt follows a settled first, never one still in flight.
    An unknown outcome keeps its reservation without a slot. Two attempts are in flight at most, and one
    older than two minutes holds no slot. A receipt above its reservation, from an unpriced model or
    with too long an output halts the allowance until the owner records it again. The next UTC day
    starts clean. Each pause refuses an attempt, and another workspace's does not. Only a draft of the
    caller's own workspace, waiting for its answer, reserves an attempt, and only that workspace
    settles or abandons it. Without a signed workspace each function refuses. The customer's role may
    call the four functions and none of the helpers.
- `artifacts/api-server/src/modules/ai/standing-drafting.test.ts`, in the foundation job's finite inference
  step, with stand-ins for the provider's client and the ledger: a standing attempt is priced as the finite
  allocation prices it and as the ledger's function does, with the figures decision 0021 gives; its input
  bound is the request's bytes as sent plus 4,096, up to the whole context; it reserves just before the
  call, sends once with the attempt's timeout and no retries, and settles the receipt; a request the
  allocation does not price, or a runtime that is not development, is refused before anything is
  reserved; each of the ledger's refusals holds the attempt with its own reason, and any other failure to
  reserve holds it too; a timeout or a failed call marks the attempt unknown and reports the call's own
  error; a receipt without its usage, identifier or model, or one the ledger cannot settle, marks it
  unknown; and a receipt the ledger records as exceeding its reservation halts it.
- `artifacts/api-server/src/modules/ai/standing-drafting-unloaded.test.ts`, in the same step: a provider that
  cannot load reserves nothing and sends nothing.
- `artifacts/api-server/src/modules/ai-lanes/valo-customer-ai.test.ts`: no character costs more than seven
  bytes as a request is sent, so the largest request the drafting form can send reserves less than US$0.17,
  and each of the 60 frozen cases about US$0.045.
- `artifacts/api-server/src/modules/ai-lanes/drafting-allowance.integration.test.ts`, in the PostgreSQL
  job's customer controls step, through the drafting service's own path with a stand-in for the provider's
  client and synthetic amounts in its own database: until an amount is recorded, no request reaches the
  model; with room for one attempt a draft reaches it once, with its own input bound, the attempt's
  timeout and no retries, and its receipt settles it; once the day's room is used up the next draft is
  made from the customer's fields with the allowance's words, and the manual editor saves it; an answer
  the service refuses brings a second attempt, reserved after the first settles; a timeout or a failed
  call leaves the attempt unknown, keeping its reservation and no slot; a pause that begins during the
  first attempt stops the second; a receipt from a model the allocation does not price halts the
  allowance until the owner records it again; no customer connection is inside a transaction while the
  model is asked; and the amount is closed again at the end.
- `scripts/src/valo/architecture-check.test.ts`: only the drafting service asks the model under the
  standing allowance.
- Slice 3: `modules/commercial-settings/settings.test.ts` lists the daily spending with its default of
  nought and its most of 2,000, and takes a value only as whole US cents up to it; the staff library's
  database test lists it on the owner's screen; the standing path's database test records its synthetic
  amounts through the function the owner's route calls, finds the usage's reason when the day's room is
  used up and while the allowance is halted, and none otherwise, and holds two drafts from two
  workspaces with the assistant so that a third makes no call and says the assistant is busy, before
  both finish; and `artifacts/valo/src/components/ai-draft-shared.test.tsx` shows the reason in the usage
  panel, and nothing when there is none.
