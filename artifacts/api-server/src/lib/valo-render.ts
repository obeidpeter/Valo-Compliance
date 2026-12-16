import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  Table,
  ImageRun,
  TableRow,
  TableCell,
  Header,
  Footer,
  PageNumber,
  WidthType,
} from "docx";
import { STATIONERY_COLOURS, type Stationery } from "@workspace/valo-core/sales";
import { logoPng } from "./stationery-logo";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { documentInput } from "./valo-validation";
import {
  DRAFT_NOTICE,
  FINISHED_NOTICE,
  GUIDANCE_DRAFT_NOTICE,
  GUIDANCE_NOTICE,
  GUIDE_PART_PREFIX,
  PURCHASE_NOTICE,
  TEMPLATE_NOTICE,
  guidePart,
  letterheadAnswer,
  printedPage,
  usesFormLayout,
  type PrintedBlock,
  type RenderMode,
} from "@workspace/valo-core/printed-page";
import { chromiumLaunchPath } from "../platform/chromium";
import { allows } from "../platform/profile-capabilities";

export {
  DRAFT_NOTICE,
  FINISHED_NOTICE,
  GUIDANCE_DRAFT_NOTICE,
  GUIDANCE_NOTICE,
  GUIDE_PART_PREFIX,
  PURCHASE_NOTICE,
  TEMPLATE_NOTICE,
  type PrintedBlock,
};

/** Names how a document is rendered. A file is made once for a saved version, kind and render
 * version, so the name changes whenever the same saved version would print differently. Version 4:
 * a guided document prints an amount in naira under its question's name, without "kobo". Version 5:
 * a customer's own document says "Saved version", names its fields as the editor does, prints a
 * date with the month as a word, and carries the draft notice below. Version 6: a list prints no blank line, as the
 * editor's preview does (docs/architecture/editor.md). Version 7: a table made from questions, a totals
 * table and a customer's table marked so print their first row as a heading row, repeated at the top of
 * each page, and a Word file keeps two tables in a row apart. */
export const RENDER_VERSION = "manual-draft-8";
export const exportMime = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
} as const;
export function escapeHtml(text: string) {
  return text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );
}
/** The blocks' HTML, as the page and the PDF print them. Every text is escaped. */
/**
 * A table's cell that holds only an amount in naira or another number, of a length a column can
 * hold: it prints whole, on one line, so that no reader takes part of it for all of it (EDT-006).
 * Every other cell may break anywhere, as before, so that no long word overflows the page.
 */
export const printsWhole = (cell: string) => cell.length <= 32 && /^₦?\d[\d,]*(\.\d+)?$/.test(cell);
export function blocksHtml(
  blocks: readonly PrintedBlock[],
  mode: RenderMode = "business_draft",
  branded = false,
) {
  const e = escapeHtml;
  const cells = (row: string[], tag: "td" | "th") =>
    row.map((cell) => `<${tag}${printsWhole(cell) ? ' class="whole"' : ""}>${e(cell)}</${tag}>`).join("");
  return blocks
    .map((block) =>
      block.type === "heading"
        ? `<h${block.level === 3 ? 3 : 2}>${e(block.text)}</h${block.level === 3 ? 3 : 2}>`
        : block.type === "table"
          ? block.headerRows && block.rows.length
            ? `<table><thead><tr>${cells(block.rows[0]!, "th")}</tr></thead><tbody>${block.rows
                .slice(1)
                .map((row) => `<tr>${cells(row, "td")}</tr>`)
                .join("")}</tbody></table>`
            : `<table><tbody>${block.rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("")}</tbody></table>`
          : block.type === "list"
            ? `<ul>${block.text
                .split("\n")
                .map((line) => `<li>${e(line)}</li>`)
                .join("")}</ul>`
            : ((part) =>
                part ? `<p><strong>${e(part.name)}</strong>${e(part.rest)}</p>` : `<p>${e(block.text)}</p>`)(
                letterheadAnswer(block, branded) ?? guidePart(mode, block),
              ),
    )
    .join("");
}
/** The style that keeps a cell whole (`printsWhole`), added only to a document that has one. */
const WHOLE_CELL_STYLE = ".whole{white-space:nowrap}";
/** The styles a form's headings and header rows need, added only to a document that has them. */
const FORM_LAYOUT_STYLE =
  "h2{font-size:14pt;margin:16pt 0 6pt}h3{font-size:12pt;margin:12pt 0 4pt}th{border:1px solid #aaa;padding:7pt;text-align:left;vertical-align:top;background:#f3f0e8}";
function buildControlledHtml(
  content: ReturnType<typeof documentInput.parse>["content"],
  page: ReturnType<typeof printedPage>,
  mode: RenderMode,
) {
  const { notice, title, savedLine, fields, blocks: printed } = page;
  const e = escapeHtml;
  const font = content.formatting.font === "serif" ? "Georgia, serif" : "Arial, sans-serif";
  const brand = page.stationery;
  const colour = brand
    ? "#" + STATIONERY_COLOURS[brand.colour]
    : content.formatting.accent === "forest"
      ? "#214d3b"
      : "#292724";
  const brandHeading = brand?.heading.trim() ?? "";
  const brandAddress = brand?.address.trim() ?? "";
  const brandSignatory = brand?.signatory.trim() ?? "";
  const hasBrandHeader = Boolean(brand && (brand.logoRgb || brandHeading || brandAddress));
  const presentation =
    brand && hasBrandHeader
      ? '<div style="margin-top:18pt;break-inside:avoid;white-space:pre-wrap;text-align:' +
        (brand.layout === "letterhead" ? "center" : "left") +
        ";padding:8pt;color:" +
        (brand.layout === "band"
          ? "white;background:" + colour
          : colour + ";border-bottom:2pt solid " + colour) +
        '">' +
        (brand.logoRgb
          ? '<img width="56" height="56" alt="" src="data:image/png;base64,' +
            logoPng(brand.logoRgb).toString("base64") +
            '">' +
            (brandHeading || brandAddress ? "<br>" : "")
          : "") +
        (brandHeading ? '<strong style="font-size:16pt">' + e(brandHeading) + "</strong>" : "") +
        (brandAddress ? (brandHeading ? "<br>" : "") + e(brandAddress) : "") +
        "</div>"
      : "";
  const signatory =
    brand && brandSignatory
      ? '<p style="margin-top:22pt;border-top:1pt solid ' +
        colour +
        ';padding-top:6pt">Prepared by ' +
        e(brandSignatory) +
        "</p>"
      : "";
  const blocks = blocksHtml(printed, mode, Boolean(brand));
  const layout =
    (usesFormLayout(printed) ? FORM_LAYOUT_STYLE : "") +
    (blocks.includes(' class="whole"') ? WHOLE_CELL_STYLE : "") +
    (brand
      ? `p{margin:4pt 0}h1{margin:12pt 0 6pt}table{margin:10pt 0}td,th{padding:5pt}th{color:${colour}}p strong{color:${colour};font-size:10pt}`
      : "");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; ${brand?.logoRgb ? "img-src data:; " : ""}style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${e(title)}</title><style>
  @page{size:A4;margin:25mm 18mm}body{font:11pt/1.25 ${font};color:#292724;overflow-wrap:anywhere}h1{color:${colour};font-size:23pt}p,li,td{white-space:pre-wrap}table{width:100%;border-collapse:collapse;margin:14pt 0}td{border:1px solid #aaa;padding:7pt;vertical-align:top}tr{break-inside:avoid}.notice{border:1px solid #b6ac94;padding:10pt;color:#675c3b;font-size:9pt}.field{margin:5pt 0}thead{display:table-header-group}${layout}</style></head><body>
  <div class="notice">${e(notice)}</div>${presentation}<h1>${e(title)}</h1><p>${e(savedLine)}</p>
  ${fields.map(({ name, value }) => `<div class="field"><strong>${e(name)}:</strong> ${e(value)}</div>`).join("")}
  ${blocks}${signatory}</body></html>`;
}
export function controlledHtml(raw: unknown, revision: number, mode: RenderMode = "business_draft") {
  const document = documentInput.parse(raw);
  return buildControlledHtml(document.content, printedPage(document, revision, mode), mode);
}
function wordLetterhead(brand: Stationery) {
  const heading = brand.heading.trim();
  const address = brand.address.trim();
  if (!brand.logoRgb && !heading && !address) return null;
  const colour = STATIONERY_COLOURS[brand.colour];
  const colourText = brand.layout === "band" ? "FFFFFF" : colour;
  const runs: (ImageRun | TextRun)[] = [];
  if (brand.logoRgb) {
    runs.push(
      new ImageRun({
        type: "png",
        data: logoPng(brand.logoRgb),
        transformation: { width: 56, height: 56 },
      }),
    );
  }
  if (heading) {
    const lines = xmlSafeText(heading).split("\n");
    lines.forEach((line, i) =>
      runs.push(
        new TextRun({
          text: line,
          bold: true,
          size: 32,
          color: colourText,
          ...(i > 0 || brand.logoRgb ? { break: 1 } : {}),
        }),
      ),
    );
  }
  if (address) {
    const lines = xmlSafeText(address).split("\n");
    lines.forEach((line, i) =>
      runs.push(
        new TextRun({
          text: line,
          color: colourText,
          ...(i > 0 || brand.logoRgb || heading ? { break: 1 } : {}),
        }),
      ),
    );
  }
  return new Paragraph({
    ...(brand.layout === "band"
      ? { shading: { fill: colour } }
      : { border: { bottom: { style: "single", size: 10, color: colour } } }),
    alignment: brand.layout === "letterhead" ? "center" : "left",
    spacing: { before: 240, after: 200 },
    children: runs,
  });
}
export async function renderDocument(
  raw: unknown,
  format: "docx" | "pdf",
  revision: number,
  mode: RenderMode = "business_draft",
): Promise<Buffer> {
  const document = documentInput.parse(raw);
  const { content } = document;
  const page = printedPage(document, revision, mode);
  const { notice, title, savedLine, fields, blocks } = page;
  if (format === "docx") {
    const safeTitle = xmlSafeText(title);
    const safeNotice = xmlSafeText(notice);
    const safeSavedLine = xmlSafeText(savedLine);
    const letterhead = page.stationery ? wordLetterhead(page.stationery) : null;
    const children: (Paragraph | Table)[] = [
      new Paragraph({ text: safeNotice }),
      ...(letterhead ? [letterhead] : []),
      new Paragraph({
        heading: "Title",
        children: [
          new TextRun({
            text: safeTitle,
            color: page.stationery
              ? STATIONERY_COLOURS[page.stationery.colour]
              : content.formatting.accent === "forest"
                ? "214d3b"
                : "292724",
          }),
        ],
      }),
      new Paragraph(safeSavedLine),
      ...fields.map(
        ({ name, value }) =>
          new Paragraph({
            children: [
              new TextRun({ text: `${xmlSafeText(name)}: `, bold: true }),
              new TextRun(xmlSafeText(value)),
            ],
          }),
      ),
    ];
    children.push(...docxBlocks(blocks, mode, Boolean(page.stationery)));
    const docxSignatory = page.stationery?.signatory.trim() ?? "";
    if (page.stationery && docxSignatory)
      children.push(
        new Paragraph({
          spacing: { before: 360 },
          border: { top: { style: "single", size: 6, color: STATIONERY_COLOURS[page.stationery.colour] } },
          children: multilineRuns("Prepared by " + docxSignatory),
        }),
      );
    return Packer.toBuffer(
      new Document({
        creator: "Valo",
        title: safeTitle,
        description: safeNotice,
        styles: {
          default: {
            document: {
              run: { font: content.formatting.font === "serif" ? "Times New Roman" : "Arial", size: 22 },
            },
          },
        },
        sections: [
          {
            properties: {
              page: {
                size: { width: 11906, height: 16838 },
                margin: { top: 1200, bottom: 1200, left: 1020, right: 1020 },
              },
            },
            headers: { default: new Header({ children: [new Paragraph(safeNotice)] }) },
            footers: {
              default: new Footer({
                children: [
                  new Paragraph({
                    children: [new TextRun("Valo · Page "), new TextRun({ children: [PageNumber.CURRENT] })],
                  }),
                ],
              }),
            },
            children,
          },
        ],
      }),
    );
  }
  return renderPdf(buildControlledHtml(content, page, mode), notice);
}
/** The blocks as Word prints them: a heading in Word's own heading style, and a table's header row
 * marked to repeat at the top of each page. Two tables in a row are kept apart by an empty paragraph,
 * as Word itself keeps them: with nothing between them, Word and LibreOffice join them into one table,
 * whose heading row is then the first table's (docs/architecture/editor.md, slice 3). */
function xmlSafeText(value: string) {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value[i]! + value[i + 1]!;
        i++;
      }
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code !== 0xfffe && code !== 0xffff)
    ) {
      out += value[i];
    }
  }
  return out;
}
function multilineRuns(text: string) {
  return xmlSafeText(text)
    .split("\n")
    .map((line, i) => new TextRun({ text: line, break: i ? 1 : 0 }));
}

export function docxBlocks(
  blocks: readonly PrintedBlock[],
  mode: RenderMode = "business_draft",
  branded = false,
) {
  const children: (Paragraph | Table)[] = [];
  for (const block of blocks) {
    if (block.type === "table") {
      if (!block.rows.length) continue;
      if (children.at(-1) instanceof Table) children.push(new Paragraph({}));
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: block.rows.map(
            (row, index) =>
              new TableRow({
                cantSplit: true,
                ...(block.headerRows && index === 0 ? { tableHeader: true } : {}),
                children: (row.length ? row : [""]).map(
                  (text) => new TableCell({ children: [new Paragraph({ children: multilineRuns(text) })] }),
                ),
              }),
          ),
        }),
      );
      continue;
    }
    if (block.type === "heading")
      children.push(
        new Paragraph({
          heading: block.level === 3 ? "Heading3" : "Heading2",
          text: xmlSafeText(block.text),
        }),
      );
    else if (block.type === "list")
      children.push(
        ...xmlSafeText(block.text)
          .split("\n")
          .map((text) => new Paragraph({ text, bullet: { level: 0 } })),
      );
    else {
      const safe = xmlSafeText(block.text);
      const safeBlock = { ...block, text: safe };
      const part = letterheadAnswer(safeBlock, branded) ?? guidePart(mode, safeBlock);
      children.push(
        new Paragraph({
          children: part
            ? [
                new TextRun({ text: part.name, bold: true }),
                ...part.rest.split("\n").map((line, i) => new TextRun({ text: line, break: i ? 1 : 0 })),
              ]
            : safe.split("\n").flatMap((text, i) => [new TextRun({ text, break: i ? 1 : 0 })]),
        }),
      );
    }
  }
  return children;
}
async function closeWithTimeout(close: () => Promise<void>, timeoutMs = 5_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      close(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);
  } catch {
    // Best-effort cleanup; ignore errors from already-closed or disconnected Chromium instances.
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function renderPdf(html: string, notice: string) {
  await acquirePdfSlot();
  let context: BrowserContext | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  // A hung render rejects, closes its context, and evicts any wedged shared browser;
  // racing sharedBrowser/newContext against the timeout guarantees a wedged Chromium IPC
  // can never leak a PDF slot or context.
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      void context?.close().catch(() => {
        // Expected if the browser already closed or disconnected before the render timeout fired.
      });
      void evictRenderer();
      reject(new Error("PDF_RENDER_TIMEOUT"));
    }, RENDER_TIMEOUT_MS);
  });
  const renderTask = (async () => {
    const browser = await sharedBrowser();
    if (timedOut) throw new Error("PDF_RENDER_TIMEOUT");
    const created = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: "block" });
    if (timedOut) {
      await closeWithTimeout(() => created.close());
      throw new Error("PDF_RENDER_TIMEOUT");
    }
    context = created;
    await created.route("**/*", (route) => route.abort("blockedbyclient"));
    const page = await created.newPage();
    await page.setContent(html, { waitUntil: "load", timeout: 15000 });
    return await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:7px;width:100%;text-align:center">${escapeHtml(notice)}</div>`,
      footerTemplate:
        '<div style="font-size:8px;width:100%;text-align:center">Valo · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      margin: { top: "25mm", bottom: "20mm", left: "18mm", right: "18mm" },
    });
  })();
  // Attach a catch handler so a late rejection after timeout never becomes an unhandledRejection.
  renderTask.catch(() => {});
  try {
    return await Promise.race([renderTask, timeout]);
  } finally {
    try {
      clearTimeout(timer);
      if (context) await closeWithTimeout(() => context!.close());
    } finally {
      releasePdfSlot();
    }
  }
}

/*
 * One shared Chromium per process instead of one launch per PDF. Each PDF still gets
 * a fresh, isolated context with JavaScript disabled and all network blocked. At most
 * MAX_PARALLEL_PDF render at once. A crashed or disconnected browser is replaced on
 * the next render, and an idle browser closes itself so short-lived processes exit.
 */
const MAX_PARALLEL_PDF = 5;
const RENDER_TIMEOUT_MS = 45_000;
let browserPromise: Promise<Browser> | undefined;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let renderingSlots = 0;
const statistics = { launches: 0, peakParallel: 0 };
const waitingForSlot: Array<() => void> = [];

function sharedBrowser(): Promise<Browser> {
  if (browserPromise) return browserPromise;
  statistics.launches++;
  const launching = chromium.launch({
    ...chromiumLaunchPath(),
    headless: true,
    timeout: 15000,
  });
  browserPromise = launching;
  launching.then(
    (browser) =>
      browser.on("disconnected", () => {
        if (browserPromise === launching) browserPromise = undefined;
      }),
    () => {
      if (browserPromise === launching) browserPromise = undefined;
    },
  );
  return launching;
}

async function acquirePdfSlot(): Promise<void> {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = undefined;
  }
  if (renderingSlots < MAX_PARALLEL_PDF) {
    renderingSlots++;
    statistics.peakParallel = Math.max(statistics.peakParallel, renderingSlots);
    return;
  }
  // The releasing render hands its slot over directly, so the limit is never exceeded.
  await new Promise<void>((resolve) => waitingForSlot.push(resolve));
}

function releasePdfSlot(): void {
  const next = waitingForSlot.shift();
  if (next) return next();
  renderingSlots--;
  if (renderingSlots === 0) {
    const idleCloseMs = allows("customer-features") && !allows("development-tooling") ? 30_000 : 1_000;
    idleTimer = setTimeout(() => {
      idleTimer = undefined;
      void closeRenderer();
    }, idleCloseMs);
    idleTimer.unref();
  }
}

function forceKillBrowser(browser: Browser) {
  const maybe = browser as unknown as { process?: () => { kill?: (signal?: string) => void } | null };
  try {
    maybe.process?.()?.kill?.("SIGKILL");
  } catch {
    // Process already exited.
  }
}
async function closeSharedBrowser(forceKillOnTimeout: boolean): Promise<void> {
  const pending = browserPromise;
  browserPromise = undefined;
  if (!pending) return;
  let browser: Browser | undefined;
  try {
    browser = await pending;
  } catch {
    return;
  }
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      browser.close().then(() => {
        closed = true;
      }),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 5_000);
        timer.unref();
      }),
    ]);
  } catch {
    // Expected when the browser already exited or failed to launch.
  } finally {
    if (timer) clearTimeout(timer);
    if (!closed && forceKillOnTimeout) forceKillBrowser(browser);
  }
}
function evictRenderer(): Promise<void> {
  return closeSharedBrowser(true);
}

/** Closes the shared browser, for worker shutdown and idle processes. */
export async function closeRenderer(): Promise<void> {
  return closeSharedBrowser(false);
}

/** Browser launches and peak concurrent renders in this process, for tests and diagnostics. */
export function rendererStatistics() {
  return { ...statistics };
}
