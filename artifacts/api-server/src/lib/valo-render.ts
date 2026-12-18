import {
  AlignmentType,
  BorderStyle,
  Document,
  Packer,
  Paragraph,
  ShadingType,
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
import { STATIONERY_COLOURS, stationeryDetailsLine, type Stationery } from "@workspace/valo-core/sales";
import { logoPng } from "./stationery-logo";
import { renderAstPdf } from "./pdf-ast-renderer";
import { documentInput } from "./valo-validation";
import {
  DRAFT_NOTICE,
  FINISHED_NOTICE,
  GUIDANCE_DRAFT_NOTICE,
  GUIDANCE_NOTICE,
  GUIDE_PART_PREFIX,
  LIVE_PURCHASE_NOTICE,
  PURCHASE_NOTICE,
  TEMPLATE_NOTICE,
  guidePart,
  letterheadAnswer,
  printedPage,
  usesFormLayout,
  type PrintedBlock,
  type PrintedPage,
  type RenderMode,
} from "@workspace/valo-core/printed-page";

export {
  DRAFT_NOTICE,
  FINISHED_NOTICE,
  GUIDANCE_DRAFT_NOTICE,
  GUIDANCE_NOTICE,
  GUIDE_PART_PREFIX,
  LIVE_PURCHASE_NOTICE,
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
 * each page, and a Word file keeps two tables in a row apart. Version 8: an amount or a number alone in a
 * table's cell stays whole, on one line. Version 9: the renderer draws each PDF itself (PDFKit, with the
 * DejaVu fonts) where Chromium printed the HTML before, so every saved version's PDF prints differently;
 * its HTML and its Word file do not change. Version 10: DOCX and PDF typography parity — styled DOCX
 * headings/tables/notice/footers, negative Naira & percentage right-alignment, right-aligned numeric
 * table headers, accent h2 headings, heading-before-table lookahead, 2-line widow/orphan guards, and
 * muted version subtitles. */
export const RENDER_VERSION = "manual-draft-10";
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
/**
 * A table's cell that holds only an amount in naira or another number, of a length a column can
 * hold: it prints whole, on one line, so that no reader takes part of it for all of it (EDT-006).
 * Every other cell may break anywhere, as before, so that no long word overflows the page.
 */
export const printsWhole = (cell: string) => cell.length <= 32 && /^[-−]?₦?\d[\d,]*(\.\d+)?%?$/.test(cell);
/** The blocks' HTML, which `controlledHtml` gives the tests; no file is printed from it, since the PDF is
 * drawn from the page's description. Every text is escaped. */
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
  const brandAddress = brand
    ? [brand.address.trim(), stationeryDetailsLine(brand)].filter(Boolean).join("\n")
    : "";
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
  const address = [brand.address.trim(), stationeryDetailsLine(brand)].filter(Boolean).join("\n");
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
      ? {
          shading: { type: ShadingType.CLEAR, fill: colour, color: "auto" },
          border: {
            top: { style: BorderStyle.SINGLE, size: 24, space: 10, color: colour },
            bottom: { style: BorderStyle.SINGLE, size: 24, space: 10, color: colour },
            left: { style: BorderStyle.SINGLE, size: 24, space: 12, color: colour },
            right: { style: BorderStyle.SINGLE, size: 24, space: 12, color: colour },
          },
          indent: { left: 120, right: 120 },
        }
      : { border: { bottom: { style: BorderStyle.SINGLE, size: 12, space: 6, color: colour } } }),
    alignment: brand.layout === "letterhead" ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { before: 160, after: 220 },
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
    const bodyFont = content.formatting.font === "serif" ? "Times New Roman" : "Arial";
    const accentHex = page.stationery
      ? STATIONERY_COLOURS[page.stationery.colour]
      : content.formatting.accent === "forest"
        ? "214D3B"
        : "292724";
    const letterhead = page.stationery ? wordLetterhead(page.stationery) : null;
    const noticeBorder = { style: BorderStyle.SINGLE, size: 4, space: 8, color: "B6AC94" } as const;
    const children: (Paragraph | Table)[] = [
      new Paragraph({
        border: { top: noticeBorder, bottom: noticeBorder, left: noticeBorder, right: noticeBorder },
        spacing: { after: 200 },
        children: [new TextRun({ text: safeNotice, size: 17, color: "675C3B" })],
      }),
      ...(letterhead ? [letterhead] : []),
      new Paragraph({
        heading: "Title",
        keepNext: true,
        spacing: { before: 120, after: 60 },
        children: [new TextRun({ text: safeTitle, bold: true, size: 40, color: accentHex })],
      }),
      new Paragraph({
        spacing: { after: 140 },
        children: [new TextRun({ text: safeSavedLine, size: 17, color: "555555" })],
      }),
      ...fields.map(
        ({ name, value }) =>
          new Paragraph({
            spacing: { after: 80 },
            children: [
              new TextRun({
                text: `${xmlSafeText(name)}: `,
                bold: true,
                color: page.stationery ? accentHex : "292724",
              }),
              new TextRun({ text: xmlSafeText(value), color: "292724" }),
            ],
          }),
      ),
    ];
    children.push(...docxBlocks(blocks, mode, Boolean(page.stationery), accentHex));
    const docxSignatory = page.stationery?.signatory.trim() ?? "";
    if (page.stationery && docxSignatory)
      children.push(
        new Paragraph({
          spacing: { before: 360 },
          border: {
            top: {
              style: BorderStyle.SINGLE,
              size: 6,
              space: 8,
              color: STATIONERY_COLOURS[page.stationery.colour],
            },
          },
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
              run: { font: bodyFont, size: 22, color: "292724" },
              paragraph: { spacing: { after: 110, line: 276 } },
            },
            title: {
              run: { font: bodyFont, size: 40, bold: true, color: accentHex },
              paragraph: { spacing: { before: 120, after: 60 }, keepNext: true },
            },
            heading2: {
              run: { font: bodyFont, size: 28, bold: true, color: accentHex },
              paragraph: { spacing: { before: 240, after: 80 }, keepNext: true },
            },
            heading3: {
              run: { font: bodyFont, size: 24, bold: true, color: "292724" },
              paragraph: { spacing: { before: 180, after: 60 }, keepNext: true },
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
            headers: {
              default: new Header({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: safeNotice, size: 14, color: "555555" })],
                  }),
                ],
              }),
            },
            footers: {
              default: new Footer({
                children: [
                  new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [
                      new TextRun({ text: "Valo · Page ", size: 16, color: "555555" }),
                      new TextRun({ children: [PageNumber.CURRENT], size: 16, color: "555555" }),
                      new TextRun({ text: " of ", size: 16, color: "555555" }),
                      new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16, color: "555555" }),
                    ],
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
  return renderPdf(page, content.formatting, mode);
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
function multilineRuns(text: string, opts?: { bold?: boolean; color?: string }) {
  return xmlSafeText(text)
    .split("\n")
    .map(
      (line, i) =>
        new TextRun({
          text: line,
          break: i ? 1 : 0,
          ...(opts?.bold ? { bold: true } : {}),
          ...(opts?.color ? { color: opts.color } : {}),
        }),
    );
}

const DOCX_TABLE_BORDER = { style: BorderStyle.SINGLE, size: 4, color: "AAAAAA" } as const;
const DOCX_CELL_MARGINS = { top: 80, bottom: 80, left: 110, right: 110 } as const;

export function docxBlocks(
  blocks: readonly PrintedBlock[],
  mode: RenderMode = "business_draft",
  branded = false,
  accentHex = "214D3B",
) {
  const children: (Paragraph | Table)[] = [];
  for (const block of blocks) {
    if (block.type === "table") {
      if (!block.rows.length) continue;
      if (children.at(-1) instanceof Table) children.push(new Paragraph({}));
      const numCols = Math.max(1, ...block.rows.map((row) => row.length));
      const startBody = block.headerRows ? 1 : 0;
      const numericCols = Array.from({ length: numCols }, (_, c) => {
        let nonEmpty = 0;
        for (let r = startBody; r < block.rows.length; r++) {
          const val = (block.rows[r]?.[c] ?? "").trim();
          if (!val) continue;
          nonEmpty++;
          if (!printsWhole(val)) return false;
        }
        return nonEmpty > 0;
      });
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: {
            top: DOCX_TABLE_BORDER,
            bottom: DOCX_TABLE_BORDER,
            left: DOCX_TABLE_BORDER,
            right: DOCX_TABLE_BORDER,
            insideHorizontal: DOCX_TABLE_BORDER,
            insideVertical: DOCX_TABLE_BORDER,
          },
          rows: block.rows.map((row, index) => {
            const isHeader = Boolean(block.headerRows && index === 0);
            const cells = row.length ? row : [""];
            return new TableRow({
              cantSplit: true,
              ...(isHeader ? { tableHeader: true } : {}),
              children: cells.map((text, colIdx) => {
                const rightAlign = isHeader ? Boolean(numericCols[colIdx]) : printsWhole(text.trim());
                return new TableCell({
                  margins: DOCX_CELL_MARGINS,
                  ...(isHeader
                    ? { shading: { type: ShadingType.CLEAR, fill: "F3F0E8", color: "auto" } }
                    : {}),
                  children: [
                    new Paragraph({
                      spacing: { before: 0, after: 0 },
                      ...(rightAlign ? { alignment: AlignmentType.RIGHT } : {}),
                      children: multilineRuns(
                        text,
                        isHeader ? { bold: true, color: branded ? accentHex : "292724" } : undefined,
                      ),
                    }),
                  ],
                });
              }),
            });
          }),
        }),
      );
      continue;
    }
    if (block.type === "heading")
      children.push(
        new Paragraph({
          heading: block.level === 3 ? "Heading3" : "Heading2",
          keepNext: true,
          text: xmlSafeText(block.text),
        }),
      );
    else if (block.type === "list")
      children.push(
        ...xmlSafeText(block.text)
          .split("\n")
          .map((text) => new Paragraph({ text, bullet: { level: 0 }, spacing: { after: 60 } })),
      );
    else {
      const safe = xmlSafeText(block.text);
      const safeBlock = { ...block, text: safe };
      const part = letterheadAnswer(safeBlock, branded) ?? guidePart(mode, safeBlock);
      children.push(
        new Paragraph({
          children: part
            ? [
                new TextRun({ text: part.name, bold: true, color: branded ? accentHex : "292724" }),
                ...part.rest.split("\n").map((line, i) => new TextRun({ text: line, break: i ? 1 : 0 })),
              ]
            : safe.split("\n").flatMap((text, i) => [new TextRun({ text, break: i ? 1 : 0 })]),
        }),
      );
    }
  }
  return children;
}
async function renderPdf(
  page: PrintedPage,
  formatting: { font: "sans" | "serif"; accent: "forest" | "charcoal" },
  mode: RenderMode,
) {
  await acquirePdfSlot();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("PDF_RENDER_TIMEOUT"));
    }, RENDER_TIMEOUT_MS);
    timer.unref();
  });
  const renderTask = (async () => {
    // Yield once before CPU-bound PDF stream serialization so concurrent requests stay responsive.
    await new Promise<void>((resolve) => setImmediate(resolve));
    return renderAstPdf(page, formatting, mode);
  })();
  // Attach a catch handler so a late rejection after timeout never becomes an unhandledRejection.
  renderTask.catch(() => {
    // Timeout already rejected the caller; ignore late settlement.
  });
  try {
    return await Promise.race([renderTask, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    releasePdfSlot();
  }
}

/*
 * Bounded pure-Node AST PDF rendering: at most MAX_PARALLEL_PDF documents serialize at once,
 * with zero headless browser processes launched. Each render uses an isolated PDFDocument instance.
 */
const MAX_PARALLEL_PDF = 5;
const RENDER_TIMEOUT_MS = 45_000;
let renderingSlots = 0;
const statistics = { launches: 0, peakParallel: 0 };
const waitingForSlot: Array<() => void> = [];

async function acquirePdfSlot(): Promise<void> {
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
}

/** No-op lifecycle hook retained for worker shutdown and test compatibility (zero browser processes). */
export async function closeRenderer(): Promise<void> {}

/** Browser launches (always 0 with the AST renderer) and peak concurrent renders in this process. */
export function rendererStatistics() {
  return { ...statistics };
}
