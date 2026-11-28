# The acceptance pack

The finishing plan's row: "The ten user-test packs as scripted journeys where a script can run them;
the evidence for each gate gathered by a command; the registers refreshed" (UAT-01 to UAT-10).

## What it is

A command, `pnpm --filter @workspace/scripts valo:acceptance-pack [file]`
(`scripts/src/valo/acceptance-pack.ts`). For each of the specification's ten user-test packs it
gives:

- the pack's words as the specification has them: what it covers and the evidence it requires;
- the requirements its reference names: families ("WEB, DOC, EDT"), ranges ("PAY-001–009") or both
  ("ADM + EDP-001–012"). A token that names no requirement is refused;
- the tests the evidence register cites for those requirements, with their results in the run it
  reads (`VALO_EVIDENCE_RESULTS_DIR`), or as not run without one;
- each part of the required evidence, placed as a script in CI gives it today, as a script could but
  none does yet, or as only the owner or another person can give it. For a part a script gives, the
  requirements whose cited tests give it, or, where only some of those tests do, those tests by name,
  each cited for one of the requirements; and those tests' results. The parts, joined, are the
  specification's words exactly, so no part of a pack's evidence is left out.

It accepts nothing. A pack is accepted only on all of its evidence and the owner's approval. A
citation never accepts a requirement (decision 0010), and a pack whose every scripted part passes
still waits for the rest. The placing of each part is a reading for the owner to check.

CI's evidence job runs it after the readiness report, keeps `acceptance-pack.json` as the
`acceptance-pack` artifact, and adds a table of the parts to the run's summary.

## Where each pack stands

| Pack | A script gives it today | Not yet scripted | The owner | A person |
| --- | --- | --- | --- | --- |
| UAT-01 Free journey | the recorded journey, on a phone and a desktop; correct output and stored revision | | | |
| UAT-02 Paid journey | | | sandbox tests (the test key); the live purchase and refund | |
| UAT-03 Guided editing | the golden sample comparison; Word/PDF opening; revision conflicts | | | reading the kept samples as correct |
| UAT-04 AI drafting | | | the 60-case rubric (the customer AI path's allowance and a budget) | |
| UAT-05 Requirements | the 80-scenario suite and its results | | | |
| UAT-06 Isolation | the negative test matrix | | | |
| UAT-07 Content governance | no critical false release; immutable evidence and disclosure | | | the 60 editorial cases, judged by the independent reviewer |
| UAT-08 Operations | the restore drill; the load report | | the reconciliation result (the test merchant) | the on-call drill |
| UAT-09 Privacy | the data-lifecycle test | | the processor checklist | |
| UAT-10 Enquiry and reminders | support ticket, preference and retry records | | the delivered test email (an email provider) | |

## The slices

| # | Slice | Packs |
| --- | --- | --- |
| 1 | **The command and its report in CI** (built). Unit tests: every part of each pack's evidence is placed in the specification's words; a reference names families, ranges or both, and nothing else; each part a script gives names requirements with cited tests; a run's results are counted part by part, and no pack is accepted. | UAT-01 to UAT-10 |
| 2 | **The recorded journey** (built, below): the free journey in a browser, on a phone and on a desktop, kept as recordings with its output and stored revision. | UAT-01 |
| 3 | **Golden samples** (built, below): each guided template's page compared with kept samples, and its files with that page. | UAT-03 |
| 4 | **The restore drill** (built, below), with the finishing plan's backup row: capture, archive, loss, fetch, unpack and rebuild end to end, in an isolated cluster, checking the recovery point and time. | UAT-08 |

## The recorded free journey

UAT-01's journey, "visitor finds a free template, saves a draft and exports it", made by a test in CI's
database job (`artifacts/api-server/src/scripts/free-journey.integration.test.ts`) on an emulated
phone and on a desktop-sized screen, against the real API and the job's database. Each part is
recorded as a video:

1. **Finds the invoice.** A visitor who is not signed in opens the home page as the compiled web
   server renders it (decision 0011), finds the invoice among its everyday tasks, and follows "Send
   an invoice" to the sign-up page. The server's reads and the browser's reach the real API.
2. **Signs up.** The sign-up page hands the identity provider where the new account starts: the page
   where a document starts, with the invoice first; the sign-in form keeps the choice too.
3. **Saves and downloads.** Signed in there, the visitor starts the invoice, answers its questions,
   sees the draft saved, makes its finished PDF and Word files, downloads both, and finds them in the
   business library with the saved version and what they were made from.

Then the test reads what was made. Correct output: each file holds the answers and the totals worked
out from them, and no draft notice. Stored revision: the saved version is the document's current
revision, whose hash is its own content's and which holds the answers; each file's export was made
from that revision and its content, and the downloaded bytes are the file stored for it. The library
names what the files were made from: Valo's own invoice questions, or, had a form been released when
the invoice started, that release. The journey first showed it saying "Not made from a template",
which was put right (docs/architecture/library-entries.md, section 5).

CI keeps the six recordings, the four files and `journey.json` (what each screen's journey made, and
from what) as the run's `uat-01-free-journey` artifact, for a person to watch the journey and open
what it made.

What is stood in for, and nothing else: the identity provider, whose sign-up form and session are its
own and cannot load in a test (the sign-up page is drawn with the app's stand-in for it, which shows
where the form would send the new account, and the server is told which synthetic account asks), and
the queue's worker (each file is made by the function the worker calls). The phone and the desktop
are the browser's emulations of them. Whether a recording of a script on emulated screens is the
recording UAT-01 asks for, or the owner wants one made by a person on real devices with the real
sign-up, is the owner's to judge; the pack places this one as a script's and accepts nothing.

The readiness report and the status page list each pack as blocked; this command adds the evidence
beside them, and nothing changes a pack's status.

## The golden samples

UAT-03's "golden sample comparison": for each of the twelve guided templates, four samples whose
pages are kept as text in `artifacts/api-server/src/test-support/golden-samples/`, each the text
"Copy text" copies from the page its Word file and PDF print. The answers are synthetic
(`../golden-samples.ts` beside them):

1. **Its questions answered at length.** Names as long as a name may be (160 characters), every
   other answer given, written answers in full over two paragraphs, each table as long as it may be
   (up to 40 rows), amounts in the millions of naira, and each choice the one that asks the most.
   Printed as a finished file.
2. **Only what its questions require.** Every optional answer left out, each table as short as it
   may be, and each choice the one that asks the least. Printed as a finished file.
3. **An incomplete draft.** Those answers with the first required one left out as well. Printed as a
   draft, which is all a document missing a required answer can be (EDT-005).
4. **Its v2 form** with every question answered, printed as a finished file.

A test in CI's foundation job (`artifacts/api-server/src/lib/golden-samples.test.ts`) prints each
sample's page and compares it with its kept text, line for line, and reads its Word file and PDF and
compares their words with that page, as the editor's file checks do (docs/architecture/editor.md).
Each long table runs over several pages of the PDF, and each amount or number alone in a table's cell
prints whole, on one line of it. A second test checks the kept texts against the answers that made
them: each long written answer whole, the longest name, every row of each table,
amounts in naira, nothing printed for an answer left out, neither the question nor an invented
answer, and the incomplete draft under the draft notice. CI keeps each sample's page, Word file and
PDF as the run's `uat-03-golden-samples` artifact.

A change to what a template prints fails the comparison until the samples are written again,
`pnpm --filter @workspace/api-server run golden-samples:write`, and the difference is read before it
is committed. The command never runs in CI. The samples were printed by the code: the tests show
that the files print them and that they hold their answers, not that each is right. Reading them as
correct is a person's part of the pack, and no person has done it yet.

**What the samples found.** The first PDFs printed the long invoice's amounts broken over two lines
of a narrow column, "₦1,234,568.8" above "9", where a reader could take the first line for the
amount. Every cell may break anywhere, so that no long word overflows the page, and the long
descriptions took the width. The checks that a file prints its page word for word leave out spaces and
line breaks, so they had not seen it. A cell that holds only an amount in naira or another number, of
up to 32 characters, now prints whole on one line, and its column gives it the room; every other cell
breaks as before. The render version is raised to 8, and the printed HTML of the five question forms
with such a cell changes; that of the other seven does not (EDT-006).

What the samples show that a reader should judge: an incomplete draft leaves the missing answer out.
It says, as every draft does, that it is an incomplete draft, but not which answer is missing; the
editor lists that under "Still needed" before the file is made (EDT-005).

## The restore drill

UAT-08's "restore drill", and the check NFR-005 asks for: "Restore into isolated environment, verify
data/permissions". A test in CI's foundation job
(`artifacts/api-server/src/modules/recovery/restore-drill.test.ts`) runs the recovery scripts end to
end, on synthetic records:

1. **The source.** A PostgreSQL 16 cluster of its own, with every migration applied, holds three
   synthetic workspaces, each with a document and an exported Word file made through the API's own
   services. The files' bytes are in portable private files, as the API's tests keep them.
2. **The backup.** The recovery capture (`scripts/ops/recovery_capture.mjs snapshot`) takes its
   read-only snapshot, its dump and its copies of the files, and the archive
   (`recovery_archive.py backup-and-verify`) encrypts the bundle into a local restic repository,
   reads it back and writes its receipt. The plaintext bundle is then removed, as a backup cycle
   removes it.
3. **The loss.** A fourth document and file are made after the capture. Then the source is lost
   whole: its database, its cluster and its files.
4. **The recovery,** from the repository, the receipt and the signing key alone.
   `recovery_archive.py fetch` reads the archive the receipt names back out of the repository and
   checks its hash. `recovery_restore.py` unpacks it under an operator's name and reason, which the
   operator's journal keeps. `recovery_rebuild.mjs` rebuilds it in a second, isolated cluster.
5. **The checks.** The rebuild authenticates the capture's controls and makes each of the source's
   roles again, never able to log in and never a superuser, with their memberships. It restores the
   dump in one transaction and compares the restored database with what the capture recorded: the
   schema, constraints, indexes, triggers, functions, grants, row-level security, roles and
   memberships, and every table's row count and digest. It writes each captured file to a new folder
   and checks it against its hash and the restored database's record of it. The drill then reads the
   restored records itself. Each record made before the capture is there with its file, and the one
   made after it is not. No restored role can log in, even once given a password. The audit history
   still refuses to be emptied, and the workspace scope's row-level security is in place.
6. **The targets.** The loss window, from the capture's cutoff to the failure, must be within
   NFR-005's hour. The recovery, from the failure to the checked rebuild, must be within its four
   hours. The report gives both, with each phase's time, and CI keeps it as the run's
   `uat-08-restore-drill` artifact.

What was added for it:

- **A synthetic source for the capture.** It reads the portable private files, for a loopback
  database whose every workspace and membership belongs to a synthetic restore-drill identity, and
  never while the native store is configured. Its bundle is marked synthetic, which the archive keeps
  only in a local repository, never in B2. The development capture is unchanged.
- **Two more things the capture records,** which a restore needs: the row-level security policies,
  in the schema the rebuild compares, and which role is granted to which, which a dump does not hold.
- **The archive's `fetch` command,** which reads an archive back out of its repository by its
  receipt, into a new private file.
- **The rebuild,** `recovery_rebuild.mjs`. It takes synthetic bundles only. A development or
  production bundle holds real records, and restoring one is a reviewed procedure of its own: the
  hand restore of 15 November checked the same things (docs/valo/phase2-scheduled-recovery.md).

What it does not show:

- **Production's recovery point and time.** The drill measures one backup of a small synthetic
  database on one host. Backups an hour apart keep the loss window within the hour only while every
  backup succeeds. The reference timer's random delay of up to two minutes can stretch the window to
  62 minutes, and one failed backup to two hours. Production's recovery point and time need the
  provider's point-in-time recovery or more frequent backups, and the owner's agreement
  (docs/valo/phase2-scheduled-recovery.md, "Remaining launch gates", item 5).
- **The provider's backups,** the archive's transport to B2, and a restore by the person on call on
  another host.
- **Replays after the restore.** The replay of newer privacy controls is shown by the retention drill
  and the isolated recovery. The replay of payment reconciliation needs the owner's Paystack test
  merchant, as UAT-08's "reconciliation result" does.
