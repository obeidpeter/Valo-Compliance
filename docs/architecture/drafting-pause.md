# The drafting assistant's own pause (AI-009, ADM-007)

AI-009 asks for "a feature kill switch". ADM-007 asks that "authorised staff … disable an unsafe
guide/rule/template, AI generation or checkout independently", and that "the reason, actor and customer
impact are recorded". This note describes the pause that stops the drafting assistant alone.

## Why it was needed

The system area's safety pauses had one switch for all AI, `all_ai`. Its pause stopped the drafting
assistant, and it also stopped the AI review of content, because every managed AI call passes the same
gate (`withSafetyDispatch("ai")` in `managedCompletion`). A problem with customers' drafts could only be
stopped by stopping editorial review as well.

The database already had a switch for the drafting assistant alone, `customer_ai`, and both of the
assistant's lanes read it before a call:

- the customer's request, in `enabled()` in `modules/ai-lanes/valo-customer-ai.ts`, together with
  `all_ai` and the workspace's own switch;
- the evaluation lane, in `assertCustomerEvaluationActor` in `modules/ai-lanes/inference-customer-runtime.ts`,
  together with the workspace's own switch (its call then passes the all-AI gate as well).

Staff had no way to set it. It could only be changed in the database.

## What is built

- The API contract's `pause_service` and `resume_service` take a fourth service, `drafting`
  (`lib/api-spec/src/editorial.yaml`). Its pause sets `customer_ai`. All AI's pause still sets `all_ai`.
- `actOnSourceControls` (`modules/sources/valo-source-controls.ts`) handles it like the other three:
  only in the system area, only with a recent multi-factor check, with a reason of at least 20
  characters and a request key. The record names the actor, the reason, the switch it set as its target,
  and what the pause does to customers. It refuses "new drafts from the drafting assistant; the editor
  stays open to write by hand". It leaves "AI review of content, free guidance, saved documents and
  accepted drafts, purchases and downloads" as they were.
- The system area's list of switches includes `customer_ai`, and the staff screen
  (`components/source-safety-controls.tsx`) shows four cards: all AI, the drafting assistant, new
  checkout and sending messages. Each card says what its pause stops. Each button names its service, for
  example "Pause the drafting assistant" or "Remove the pause on all AI". Before, every button read
  "Pause service" or "Remove safety pause".

## What customers see

While the pause is on, the assistant is off in every workspace. The usage the editor reads says it is
off, and a draft request ends as the manual fallback with the notice "AI is disabled. The independent
manual editor remains available." No provider is asked. The editor, saved documents, the data download,
purchases and downloads work as before. When the pause is removed, the next request asks the assistant
again.

## A pause that begins during a draft

AGENTS.md asks that pauses be checked just before each call, and checked again in the transaction that
saves the call's result. A draft reads the three pauses (all AI's, the drafting assistant's own and the
workspace's own switch) when it is reserved. The assistant is then asked outside any transaction, up to
twice: a second time when its first answer is refused. Before this change nothing read the assistant's
pause or the workspace's again once the draft was reserved. A pause that began while the draft was with
the assistant did not stop the second attempt, and the answer was saved as the draft. All AI's pause was
read again only by the gate inside each managed call.

Now both lanes, which save their drafts through the drafting service, read the three pauses twice more:

- Before the second attempt, `organizeCustomerDraft` (`modules/ai-lanes/valo-customer-ai-model.ts`) asks
  the drafting service whether a pause has begun. The service reads the three switches in a short
  transaction of its own, and nothing is held while the assistant is asked. If one is on, there is no
  second attempt.
- The transaction that saves the answer reads them again. If one is on, or the second attempt was
  stopped, nothing from the assistant is used. The draft is the manual fallback made from the fields the
  customer supplied. Its failure code is `AI_PAUSED`, and it carries the notice "AI was paused while this
  draft was being prepared, so nothing from AI is used in it. Supplied fields remain editable; no
  successful AI completion is claimed." The attempts made are still recorded.

The two operator commands that ask the assistant with an adapter of their own,
`scripts/finite-customer-evaluation.ts` and `scripts/customer-source-suite.ts`, pass the service's check
on to it. No test runs those two commands.

## What it does not change

- All AI's pause still stops everything, the drafting assistant included.
- A workspace's own switch (`customer_ai_workspace:<id>`) works as before. It can pause one workspace,
  and it can never override a global pause. This slice gives staff no control for it.
- A pause grants nothing. The assistant still needs an approved finite allocation of AI work and the
  development runtime. Production keeps it off whatever the switch says.

## Tests

- `modules/ai-lanes/drafting-pause.integration.test.ts`, in the postgres job: content staff are refused
  the pause, and the refusal records nothing. After a system staff member's pause, the assistant is off in
  two workspaces while their allowances still have room. A complete draft request ends as the manual
  fallback without asking a stand-in for the assistant. A manual edit saves and appears in the data
  download. The all-AI gate and checkout's gate still admit work, and the free catalogue and resources
  read as before. The record and the switch hold the actor, the reason and the customer impact, and the
  staff list shows the pause apart from all AI's. After the pause is removed, the assistant is on again
  in both workspaces and the next request asks the stand-in.
- `modules/ai-lanes/drafting-pause-during-draft.integration.test.ts`, in the postgres job: each draft goes
  through the drafting service's own path to a stand-in for the managed call. For each of the three
  pauses, a pause that begins while the stand-in prepares a usable answer leaves the draft the manual
  fallback made from the supplied fields. Its plan is discarded, its failure code is `AI_PAUSED`, its
  limitations include the notice and its one attempt is recorded. A pause that begins during a first
  attempt whose answer is refused stops the second. Without a pause the same stand-ins make the draft, and
  a refused first answer brings a second attempt.
- `modules/ai-lanes/valo-customer-ai.test.ts`, in the foundation job: the pause check is asked once,
  after the first attempt and just before the second. When it says a pause has begun, no second attempt
  is made and the result's failure code is `AI_PAUSED`.
- `modules/ai-lanes/inference-customer-runtime.test.ts`: the evaluation lane reads `customer_ai` and the
  workspace's own switch, and refuses while either is off.
- `components/source-safety-controls.test.tsx`, in the foundation job: the four cards in order, what
  each pause stops, and buttons that each name their service, no two alike.
