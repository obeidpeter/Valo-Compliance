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

Nothing calls the ledger yet. The drafting service still asks a model only within an owner-approved
finite package.

## Slice 2: the path (to build)

The customer lane's standing dispatcher in `modules/ai`, which reserves just before each call, asks the
managed transport with nothing held, and settles the attempt or marks it unknown. The drafting service
uses it when no finite package is open, and a repository rule lets only the drafting service open it.

## Slice 3: the owner's setting and what customers read (to build)

The setting on the owner's screen with the two draft allowances, the usage the editor shows, and the
words of each refusal.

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
