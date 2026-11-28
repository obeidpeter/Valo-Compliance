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
- `modules/ai-lanes/inference-customer-runtime.test.ts`: the evaluation lane reads `customer_ai` and the
  workspace's own switch, and refuses while either is off.
- `components/source-safety-controls.test.tsx`, in the foundation job: the four cards in order, what
  each pause stops, and buttons that each name their service, no two alike.
