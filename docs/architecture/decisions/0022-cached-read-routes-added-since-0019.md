# 0022 — Eight more read routes reuse a passed sign-in check

Date: 2026-12-16. Status: **accepted**, as the record of changes already made. The product owner
cached the last six paths in pull request 383, merged on 16 December 2026. The two edition routes
were cached on 25 November 2026, in editions slices 1 and 3, which the owner merged, without a record
of their own. On 16 December 2026 the owner asked for what had gone stale to be put right ("Go ahead,
rectify all that needs rectifying"). This record is that correction and decides nothing new.

## Context

Decision [0019](0019-reuse-sign-in-check-on-four-read-routes.md) let four read routes reuse a passing
sign-in check for at most 60 seconds, as the everyday routes of decision
[0003](0003-session-verification.md) do. Eight more paths have since joined the same list, and 0019's
implementation section still names four routes and a test title that has changed since.

## Decision

These paths also reuse a passing check, for their reads (GET and HEAD) only.

Added on 25 November 2026, with the editions ([editions.md](../editions.md)):

- `/workspace/document-editions`: where the template edition behind each of the workspace's
  documents stands, for those whose edition was replaced or withdrawn.
- `/workspace/edition-notices`: the workspace's notices that a template edition it bought or used was
  replaced or withdrawn. Marking one read (`/workspace/edition-notices/:id/read`) checks live.

Added on 16 December 2026, in pull request 383:

- `/workspace/rule-notices`: the workspace's notices that a requirements-check rule version it saved
  a result under, or made a task from, was replaced or withdrawn
  ([rule-changes.md](../rule-changes.md)). Marking one read checks live.
- `/workspace/sales` and `/workspace/sales/summary`: the business's sales book and its summary.
  Saving to the book, a POST to `/workspace/sales`, checks live.
- `/workspace/form-templates` and `/workspace/documents/:id/form`: the guided forms on offer, and a
  document's form. Starting a document from a form (`/workspace/form-documents`) checks live.
- `/workspace/messages`: the workspace's delivery log, which holds no message text and no address
  ([messages.md](../messages.md), part 1).

A write to any of these paths checks live. With 0019's four, twelve paths reuse a check for their
reads.

The rest of decisions 0003 and 0019 stands. Payments and purchases (including the owned-editions
labels and receipts), file downloads, privacy, the account page and AI drafts check live, as do staff
actions. A cached result belongs to one session, lasts at most 60 seconds and is kept only when it
passed. A refusal on any route removes it, and workspace membership is read from the database on
every request.

## Consequences

- A revoked session can keep reading these lists for up to about a minute, as it already can for
  documents and tasks. The sales book holds the business's contacts, its sales and the payments it
  recorded, so for that minute they stay readable too.
- Three of these reads carry facts about what the workspace bought. The form templates say which
  premium forms it holds, the edition notices whether it holds an edition and whether its purchase
  carries to the replacement, and the delivery log names each receipt's order and each refund
  notice's refund. Decision 0019 kept the purchases screen's own reads live, the owned-editions labels
  and receipts among them, and they still are. Decision 0003 keeps live checks for money, file
  release, privacy and staff work, which these reads are not, so they are read as ordinary pages are.
  Taking any of them back to a live check costs speed, never safety.
- These reads keep working through a sign-in provider outage, for sessions checked within the last
  minute.
- Money, file release, privacy and staff operations keep immediate revocation.

## Implementation

The paths are in `CACHED_READ_ROUTES` in `artifacts/api-server/src/platform/session-verification.ts`.
The test "every cached read route reuses a passing check for its reads only, and payments, downloads,
privacy, the account page and AI drafts stay live" in `session-verification.test.ts` checks each of
the twelve paths, that a write to each checks live, and the routes kept live.

This record adds to the route list in decision 0003's implementation section, as 0019 did. It
supersedes the route count and the test title in 0019's implementation section, and nothing else in
0003 or 0019.
