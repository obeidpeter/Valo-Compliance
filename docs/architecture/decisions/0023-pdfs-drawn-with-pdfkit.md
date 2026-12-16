# 0023 — PDFs are drawn in Node with PDFKit, not printed by Chromium

Date: 2026-12-16. Status: **accepted**, in two parts. The first records a change already made: the
product owner made it in pull request 384 ("pure-Node AST PDF renderer and inline Autoscale PDFs"),
merged on 16 December 2026, without a record of its own. The second puts right what that change left,
as the owner asked the same day ("Go ahead, rectify all that needs rectifying"). It is made by the
pull request that adds this record, and holds from that pull request's merge. Neither part decides
anything beyond the change and its consequences.

## Context

The engineering baseline (VALO-TRD-001 v1.1, section 15, kept verbatim in
`docs/registers/engineering-context.json`) names the documents' technology in its row "Documents":
"Canonical JSON → docx library and controlled HTML → Playwright/Chromium PDF." Its reason: "One
content revision, two tested formats; no arbitrary uploaded HTML." `replit.md` keeps that choice
"unless the owner approves a documented alternative".

Until pull request 384 the export renderer built controlled HTML from the document's saved revision,
in which every text was escaped, and printed it in one shared Chromium, with scripts off and every
request the page made refused, five PDFs at most at once. The API printed purchase receipts on it
wherever it ran, and the operator's commands printed their samples, but only the worker printed
document exports' PDFs. So a release whose worker is paused (`VALO_WORKER_TOPOLOGY=replit-autoscale-web`)
exported documents only as Word files.

## Decision

Made in pull request 384:

- **The PDF is drawn in Node** (`artifacts/api-server/src/lib/pdf-ast-renderer.ts`) by PDFKit 0.21.0,
  from the page's description (`PrintedPage`), the same one the Word file is made from, with the
  DejaVu Sans and Serif fonts of the `dejavu-fonts-ttf` package 2.37.3, which draw the naira sign.
  No browser runs and no HTML is read.
- **Five at most at once**, as before (`MAX_PARALLEL_PDF` in `lib/valo-render.ts`).
- **Where the worker is paused, the API makes a PDF itself**, as it already made a Word file.

Made with this record, to put right what pull request 384 left:

- **The render version changes** to `manual-draft-9`, since every saved version's PDF prints
  differently. An export is reused only under its own version, so no PDF Chromium printed is handed
  out as the current one.
- **What each of the twelve question forms' PDFs draws is pinned** in `valo-render.test.ts`, with the
  render version. Before, only their HTML was.
- **An export the API was making itself when its process ended fails at once** where the worker is
  paused, for a PDF as for a Word file, so its retry is offered. Pull request 384 left three recovery
  checks naming only the Word file, and such a PDF stayed "being made".
- **The host check's `browser` part runs where the worker is paused too**, since the API makes PDFs
  there, and **the container check draws a PDF** with the image's own PDFKit and fonts.

## Consequences

- The baseline's reasons still hold: one content revision gives both formats, both are tested, and the
  PDF takes no uploaded HTML, since it reads none at all. The technology in its row is what this
  record replaces, for the PDF only; the Word file is unchanged.
- The PDF no longer rests on Chromium's sandbox, its scripts being off and its requests being refused:
  it reads no markup and makes no request. The repository rule `raw-html` now reviews no place.
- Every PDF looks different from before: its fonts, lines and page breaks are PDFKit's and DejaVu's.
- The controlled HTML is still built, for the tests only (`controlledHtml`); no file is printed from
  it. The evidence that cites its tests says so.
- Chromium stays in the API image, for reading an official source's page served as HTML and for the
  browser tests. The host check's `browser` part checks the renderer, which since pull request 384
  needs no browser, and names the Chromium the host would launch.

## Implementation

`lib/pdf-ast-renderer.ts` draws the PDF; `lib/valo-render.ts` holds `RENDER_VERSION` and the limit of
five; `modules/exports/valo-exports.ts` and `valo-export-recovery.ts` make and recover the inline
exports; `build.mjs` leaves `pdfkit` and `dejavu-fonts-ttf` outside the bundle, and the API's
`package.json` lists them. The specification and the engineering register keep their words: they are
the contract, and this record is the documented alternative to the technology that row names.
