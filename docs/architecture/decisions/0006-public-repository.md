# 0006 — The repository is public

Date: 2026-11-16. Status: accepted (owner decision).

## Context

The brief asked for a private repository, and earlier work held uploads whenever
GitHub reported public visibility. On 16 November 2026 the repository was found
public, and the owner confirmed that this is intended.

## Decision

The repository stays public. Pushes are not held because of visibility.

## Consequences

- Every commit is published. Secrets, credentials, real customer data and
  private business details must never be committed; CI secret scanning stays
  mandatory.
- Earlier "must remain private" statements in historical documents are superseded.

## December 2026

On 1 December 2026 the owner made the repository private, to protect the premium template
sources. On 2 December 2026 GitHub reported it public again, and the owner confirmed the same day
that it stays public. This decision stands as written.

## 14 December 2026

The owner confirmed that future paid content belongs outside the public repository.
The eight historical candidate files, including the 28 premium drafts, are already
public. Access checks on downloads do not make previous copies private. Treat new
editions as new private files. Keep the existing history intact.

### Publishing a new premium edition

1. Write the Word or PDF master and any fill-in wording in your private authoring
   storage outside every Git checkout and Replit project. Keep a private backup.
2. In Valo, open Staff → Content → New item → Premium template. For a revision,
   open the existing premium entry. Upload the private file and enter the optional
   fill-in text only in its designated field. The title, short description, and
   listing details are public. Keep paid wording out of them.
3. Save privately. Preview the exact revision and check the price, licence and
   access before offering it. A switch across the premium boundary clears the
   selected file and wording after confirmation. Choose a fresh file if needed.
4. Test with synthetic accounts. Check the public listing, denial for a non-owner
   and download access for an owner of that edition. Keep checkout closed on staging.

Use only public metadata and synthetic examples in code, tests, issues, reviews,
screenshots and logs. Never paste paid text into a GitHub editor or a pull request.

### Checking a clone before sharing

Run `python3 -B scripts/ops/template_guard.py index` to check staged blobs.
To enable the checks for every commit and push in this clone, inspect
`.githooks/pre-commit` and `.githooks/pre-push`, then run
`git config --local core.hooksPath .githooks` in a clean clone with no existing
hooks. If hooks are already configured, integrate both commands into those hooks.
Set `VALO_GUARD_PYTHON` to the Python 3 interpreter if needed. Use a named remote
with its tracking refs fetched. The push check looks at each outgoing commit,
including files removed by a later commit. Neither check uploads files.

The checks flag document formats, template headings, private draft payloads,
changes to archived masters, and files marked with `VALO_PRIVATE_TEMPLATE` at
the beginning of a line. They cannot identify arbitrary unmarked prose. Local
hooks are opt-in on each clone. CI checks the committed tree after upload, when
public exposure may already have occurred. If a check stops a commit, unstage
the file, keep the original privately and review the outgoing history before
pushing. If anything has already reached GitHub, treat it as public.
