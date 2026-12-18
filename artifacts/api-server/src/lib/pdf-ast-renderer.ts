import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import PDFDocument from "pdfkit";
import { STATIONERY_COLOURS, stationeryDetailsLine } from "@workspace/valo-core/sales";
import {
  guidePart,
  letterheadAnswer,
  type PrintedBlock,
  type PrintedPage,
  type RenderMode,
} from "@workspace/valo-core/printed-page";
import { logoPng } from "./stationery-logo";

const require = createRequire(import.meta.url);

type FontFamily = "sans" | "serif";
type FontWeight = "regular" | "bold";

const fontBuffers: Record<FontFamily, Record<FontWeight, Buffer>> | null = null;
let loadedFonts: Record<FontFamily, Record<FontWeight, Buffer>> | null = fontBuffers;

function fonts(): Record<FontFamily, Record<FontWeight, Buffer>> {
  if (loadedFonts) return loadedFonts;
  loadedFonts = {
    sans: {
      regular: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans.ttf")),
      bold: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf")),
    },
    serif: {
      regular: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSerif.ttf")),
      bold: readFileSync(require.resolve("dejavu-fonts-ttf/ttf/DejaVuSerif-Bold.ttf")),
    },
  };
  return loadedFonts;
}

const PAGE_W = 595.28; // A4 width in points
const PAGE_H = 841.89; // A4 height in points
const MARGIN_X = 51.02; // 18 mm
const CONTENT_W = PAGE_W - MARGIN_X * 2;
// 25 mm is 70.866 pt; starting body content at 72 pt guarantees no body glyph ever crosses contentTop.
const CONTENT_TOP = 72;
const CONTENT_BOTTOM = PAGE_H - 58; // 20 mm bottom margin reserve
const MAX_PAGE_BODY_H = CONTENT_BOTTOM - CONTENT_TOP;

const TEXT_COLOR = "#292724";
const NOTICE_TEXT_COLOR = "#675c3b";
const NOTICE_BORDER_COLOR = "#b6ac94";
const TABLE_BORDER_COLOR = "#aaaaaa";
const TABLE_HEADER_BG = "#f3f0e8";
const FURNITURE_COLOR = "#555555";

type PdfDoc = InstanceType<typeof PDFDocument>;
type StyledSegment = { text: string; bold: boolean; color: string };
type WrappedLine = StyledSegment[];

const printsWholeCell = (cell: string) => cell.length <= 32 && /^[-−]?₦?\d[\d,]*(\.\d+)?%?$/.test(cell);

function pdfSafeText(text: string): string {
  // Replace tabs with spaces and strip non-printable control characters other than newline.
  return (
    text
      .replace(/\r\n?/g, "\n")
      .replace(/\t/g, " ")
      // oxlint-disable-next-line eslint/no-control-regex -- strips disallowed PDF control bytes
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "")
  );
}

function fontName(bold: boolean): "body-regular" | "body-bold" {
  return bold ? "body-bold" : "body-regular";
}

function measureWidth(doc: PdfDoc, text: string, bold: boolean, size: number): number {
  doc.font(fontName(bold)).fontSize(size);
  return doc.widthOfString(text);
}

const graphemeSegmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** Breaks a single long token that exceeds `maxWidth` into grapheme chunks that fit cleanly. */
function breakLongToken(doc: PdfDoc, token: string, bold: boolean, size: number, maxWidth: number): string[] {
  const chars = Array.from(graphemeSegmenter.segment(token), (item) => item.segment);
  if (!chars.length) return [""];
  const out: string[] = [];
  let current = "";
  for (const ch of chars) {
    const next = current + ch;
    if (current && measureWidth(doc, next, bold, size) > maxWidth) {
      out.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Deterministically wraps plain text into lines that never exceed `maxWidth`, preserving explicit newlines. */
function wrapPlainText(doc: PdfDoc, text: string, bold: boolean, size: number, maxWidth: number): string[] {
  const safeMax = Math.max(12, maxWidth);
  const paragraphs = pdfSafeText(text).split("\n");
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    const tokens = paragraph.split(/(\s+)/).filter((part) => part.length > 0);
    let current = "";
    for (const token of tokens) {
      const isSpace = /^\s+$/.test(token);
      if (isSpace) {
        if (!current) continue;
        if (measureWidth(doc, current + token, bold, size) <= safeMax) {
          current += token;
        } else {
          lines.push(current.trimEnd());
          current = "";
        }
        continue;
      }
      const candidate = current ? current + token : token;
      if (measureWidth(doc, candidate, bold, size) <= safeMax) {
        current = candidate;
        continue;
      }
      if (current.trimEnd()) {
        lines.push(current.trimEnd());
        current = "";
      }
      if (measureWidth(doc, token, bold, size) <= safeMax) {
        current = token;
      } else {
        const chunks = breakLongToken(doc, token, bold, size, safeMax);
        lines.push(...chunks.slice(0, -1));
        current = chunks.at(-1) ?? "";
      }
    }
    if (current || !tokens.length) lines.push(current.trimEnd());
  }
  return lines.length ? lines : [""];
}

/** Wraps styled inline runs (e.g. bold label + regular body text) across lines with exact widths. */
function wrapStyledRuns(
  doc: PdfDoc,
  runs: readonly StyledSegment[],
  size: number,
  maxWidth: number,
): WrappedLine[] {
  const safeMax = Math.max(12, maxWidth);
  const lines: WrappedLine[] = [];
  let current: WrappedLine = [];
  let lineWidth = 0;

  const flushLine = () => {
    lines.push(current);
    current = [];
    lineWidth = 0;
  };
  const pushSegment = (text: string, bold: boolean, color: string, width: number) => {
    const prev = current.at(-1);
    if (prev && prev.bold === bold && prev.color === color) prev.text += text;
    else current.push({ text, bold, color });
    lineWidth += width;
  };

  for (const run of runs) {
    const parts = pdfSafeText(run.text).split("\n");
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) flushLine();
      const tokens = part.split(/(\s+)/).filter((t) => t.length > 0);
      for (const token of tokens) {
        const isSpace = /^\s+$/.test(token);
        const w = measureWidth(doc, token, run.bold, size);
        if (isSpace) {
          if (!current.length) continue;
          if (lineWidth + w <= safeMax) pushSegment(token, run.bold, run.color, w);
          else flushLine();
          continue;
        }
        if (lineWidth + w <= safeMax) {
          pushSegment(token, run.bold, run.color, w);
          continue;
        }
        if (current.length) flushLine();
        if (w <= safeMax) {
          pushSegment(token, run.bold, run.color, w);
        } else {
          const chunks = breakLongToken(doc, token, run.bold, size, safeMax);
          chunks.forEach((chunk, chunkIndex) => {
            const cw = measureWidth(doc, chunk, run.bold, size);
            if (chunkIndex > 0) flushLine();
            pushSegment(chunk, run.bold, run.color, cw);
          });
        }
      }
    });
  }
  if (current.length || !lines.length) lines.push(current);
  return lines;
}

function drawStyledLine(doc: PdfDoc, line: WrappedLine, x: number, y: number, size: number) {
  let cursorX = x;
  for (const seg of line) {
    if (!seg.text) continue;
    doc.font(fontName(seg.bold)).fontSize(size).fillColor(seg.color);
    doc.text(seg.text, cursorX, y, { lineBreak: false });
    cursorX += doc.widthOfString(seg.text);
  }
}

type TableLayout = {
  fontSize: number;
  lineHeight: number;
  padX: number;
  padY: number;
  colWidths: number[];
  numericCols: boolean[];
  wrappedRows: string[][][];
  rowHeights: number[];
};

function computeTableLayout(doc: PdfDoc, block: PrintedBlock, branded: boolean): TableLayout {
  const numCols = Math.max(1, ...block.rows.map((row) => row.length));
  const normalized = block.rows.map((row) => Array.from({ length: numCols }, (_, c) => row[c] ?? ""));
  const padX = branded ? 5 : 6;
  const padY = branded ? 5 : 6;
  const headerBold = (rowIndex: number) => Boolean(block.headerRows && rowIndex === 0);

  let fontSize = 9.5;
  let wholeMinWidths: number[] = [];
  for (const candidateSize of [9.5, 9.0, 8.5, 8.0, 7.5, 7.0, 6.5]) {
    fontSize = candidateSize;
    wholeMinWidths = Array.from({ length: numCols }, (_, c) => {
      let maxW = 0;
      for (let r = 0; r < normalized.length; r++) {
        const cell = normalized[r]![c]!;
        if (printsWholeCell(cell)) {
          const w = measureWidth(doc, cell, headerBold(r), fontSize) + padX * 2 + 3;
          if (w > maxW) maxW = w;
        }
      }
      return maxW;
    });
    const required = wholeMinWidths.reduce((sum, w) => sum + (w > 0 ? w : 30), 0);
    if (required <= CONTENT_W) break;
  }

  const naturalWidths = Array.from({ length: numCols }, (_, c) => {
    let maxW = 30;
    for (let r = 0; r < normalized.length; r++) {
      const cell = normalized[r]![c]!;
      const longestLine = cell
        .split("\n")
        .reduce((best, line) => Math.max(best, measureWidth(doc, line, headerBold(r), fontSize)), 0);
      maxW = Math.max(maxW, longestLine + padX * 2 + 3);
    }
    return maxW;
  });

  const minWidths = wholeMinWidths.map((whole, c) =>
    whole > 0 ? whole : Math.min(Math.max(30, naturalWidths[c]!), Math.max(36, CONTENT_W / numCols)),
  );
  const minTotal = minWidths.reduce((a, b) => a + b, 0);
  let colWidths: number[];
  if (minTotal >= CONTENT_W) {
    const scale = CONTENT_W / minTotal;
    colWidths = minWidths.map((w) => w * scale);
  } else {
    const extra = CONTENT_W - minTotal;
    const weights = naturalWidths.map((nat, c) =>
      wholeMinWidths[c]! > 0
        ? Math.max(0, Math.min(nat, wholeMinWidths[c]! + 24) - minWidths[c]!)
        : Math.max(16, Math.min(nat, CONTENT_W * 0.7) - minWidths[c]!),
    );
    const weightTotal = weights.reduce((a, b) => a + b, 0) || numCols;
    colWidths = minWidths.map((min, c) => min + extra * ((weights[c] || 0) / weightTotal));
  }

  const lineHeight = fontSize * 1.3;
  const startBody = block.headerRows ? 1 : 0;
  const numericCols = Array.from({ length: numCols }, (_, c) => {
    let nonEmpty = 0;
    for (let r = startBody; r < normalized.length; r++) {
      const val = normalized[r]![c]!.trim();
      if (!val) continue;
      nonEmpty++;
      if (!printsWholeCell(val)) return false;
    }
    return nonEmpty > 0;
  });
  const wrappedRows = normalized.map((row, r) =>
    row.map((cell, c) => {
      const availW = colWidths[c]! - padX * 2;
      if (printsWholeCell(cell) && measureWidth(doc, cell, headerBold(r), fontSize) <= availW + 1) {
        return [cell];
      }
      return wrapPlainText(doc, cell, headerBold(r), fontSize, availW);
    }),
  );
  const rowHeights = wrappedRows.map((row) => {
    const maxLines = Math.max(1, ...row.map((lines) => lines.length));
    return maxLines * lineHeight + padY * 2;
  });
  return { fontSize, lineHeight, padX, padY, colWidths, numericCols, wrappedRows, rowHeights };
}

/**
 * Renders a compiled Valo `PrintedPage` AST directly to an A4 PDF buffer in pure Node using PDFKit
 * and bundled Unicode DejaVu TrueType fonts (supporting `₦` and Latin punctuation cleanly).
 * Never parses HTML, executes scripts, or makes network/file requests from document content.
 */
export async function renderAstPdf(
  page: PrintedPage,
  formatting: { font: "sans" | "serif"; accent: "forest" | "charcoal" },
  mode: RenderMode,
): Promise<Buffer> {
  const loaded = fonts();
  const family = loaded[formatting.font];
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: 0, bottom: 0, left: 0, right: 0 },
    autoFirstPage: true,
    bufferPages: true,
    compress: true,
    info: {
      Title: page.title,
      Creator: "Valo",
    },
  });
  doc.registerFont("body-regular", family.regular);
  doc.registerFont("body-bold", family.bold);

  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer | Uint8Array) => chunks.push(Buffer.from(chunk)));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  const brand = page.stationery;
  const branded = Boolean(brand);
  const accentColor = brand
    ? `#${STATIONERY_COLOURS[brand.colour]}`
    : formatting.accent === "forest"
      ? "#214d3b"
      : TEXT_COLOR;

  const headerSize = 6.5;
  const headerLineH = headerSize * 1.25;
  const headerLines = wrapPlainText(doc, page.notice, false, headerSize, CONTENT_W);

  const drawRunningHeader = () => {
    doc.save();
    doc.font(fontName(false)).fontSize(headerSize).fillColor(FURNITURE_COLOR);
    headerLines.forEach((line, lineIdx) => {
      if (!line) return;
      const lx = MARGIN_X + Math.max(0, (CONTENT_W - doc.widthOfString(line)) / 2);
      doc.text(line, lx, 18 + lineIdx * headerLineH, { lineBreak: false });
    });
    doc.restore();
  };

  drawRunningHeader();
  let y = CONTENT_TOP;

  const nextPage = () => {
    doc.addPage({ size: "A4", margins: { top: 0, bottom: 0, left: 0, right: 0 } });
    drawRunningHeader();
    y = CONTENT_TOP;
  };

  const ensureSpace = (height: number) => {
    if (y > CONTENT_TOP && y + height > CONTENT_BOTTOM) nextPage();
  };

  // 1. Page-1 body notice box (repeats in running header on every page below).
  {
    const noticeFontSize = 8.5;
    const noticeLineH = noticeFontSize * 1.3;
    const noticePad = 8;
    const lines = wrapPlainText(doc, page.notice, false, noticeFontSize, CONTENT_W - noticePad * 2);
    const boxH = lines.length * noticeLineH + noticePad * 2;
    doc.save();
    doc.lineWidth(0.75).strokeColor(NOTICE_BORDER_COLOR).rect(MARGIN_X, y, CONTENT_W, boxH).stroke();
    doc.font(fontName(false)).fontSize(noticeFontSize).fillColor(NOTICE_TEXT_COLOR);
    lines.forEach((line, index) => {
      doc.text(line, MARGIN_X + noticePad, y + noticePad + index * noticeLineH, { lineBreak: false });
    });
    doc.restore();
    y += boxH + 12;
  }

  // 2. Branded stationery letterhead / band (if configured).
  if (brand) {
    const heading = brand.heading.trim();
    const address = [brand.address.trim(), stationeryDetailsLine(brand)].filter(Boolean).join("\n");
    if (brand.logoRgb || heading || address) {
      const pad = 10;
      const logoSize = 44;
      const headingSize = 15;
      const headingLineH = headingSize * 1.25;
      const addressSize = 10;
      const addressLineH = addressSize * 1.28;
      const innerW = CONTENT_W - pad * 2;
      const headingLines = heading ? wrapPlainText(doc, heading, true, headingSize, innerW) : [];
      const addressLines = address ? wrapPlainText(doc, address, false, addressSize, innerW) : [];
      const logoBytes = brand.logoRgb ? logoPng(brand.logoRgb) : null;
      let boxH = pad * 2;
      if (logoBytes) boxH += logoSize + (headingLines.length || addressLines.length ? 6 : 0);
      if (headingLines.length) boxH += headingLines.length * headingLineH;
      if (addressLines.length) boxH += (headingLines.length ? 3 : 0) + addressLines.length * addressLineH;
      ensureSpace(boxH);
      const isBand = brand.layout === "band";
      const isCentered = brand.layout === "letterhead";
      const fg = isBand ? "#ffffff" : accentColor;

      doc.save();
      if (isBand) {
        doc.fillColor(accentColor).rect(MARGIN_X, y, CONTENT_W, boxH).fill();
      } else {
        doc
          .lineWidth(1.8)
          .strokeColor(accentColor)
          .moveTo(MARGIN_X, y + boxH)
          .lineTo(MARGIN_X + CONTENT_W, y + boxH)
          .stroke();
      }
      let innerY = y + pad;
      if (logoBytes) {
        const logoX = isCentered ? MARGIN_X + (CONTENT_W - logoSize) / 2 : MARGIN_X + pad;
        doc.image(logoBytes, logoX, innerY, { width: logoSize, height: logoSize });
        innerY += logoSize + (headingLines.length || addressLines.length ? 6 : 0);
      }
      if (headingLines.length) {
        doc.font(fontName(true)).fontSize(headingSize).fillColor(fg);
        for (const line of headingLines) {
          const lx = isCentered
            ? MARGIN_X + pad + Math.max(0, (innerW - doc.widthOfString(line)) / 2)
            : MARGIN_X + pad;
          doc.text(line, lx, innerY, { lineBreak: false });
          innerY += headingLineH;
        }
      }
      if (addressLines.length) {
        if (headingLines.length) innerY += 3;
        doc.font(fontName(false)).fontSize(addressSize).fillColor(fg);
        for (const line of addressLines) {
          const lx = isCentered
            ? MARGIN_X + pad + Math.max(0, (innerW - doc.widthOfString(line)) / 2)
            : MARGIN_X + pad;
          doc.text(line, lx, innerY, { lineBreak: false });
          innerY += addressLineH;
        }
      }
      doc.restore();
      y += boxH + 12;
    }
  }

  // 3. Document title & saved line.
  {
    const titleSize = 20;
    const titleLineH = titleSize * 1.24;
    const titleLines = wrapPlainText(doc, page.title, true, titleSize, CONTENT_W);
    ensureSpace(titleLines.length * titleLineH + 22);
    doc.font(fontName(true)).fontSize(titleSize).fillColor(accentColor);
    for (const line of titleLines) {
      if (y + titleLineH > CONTENT_BOTTOM) nextPage();
      doc.font(fontName(true)).fontSize(titleSize).fillColor(accentColor);
      doc.text(line, MARGIN_X, y, { lineBreak: false });
      y += titleLineH;
    }
    y += 5;

    const savedSize = 8.5;
    const savedLineH = savedSize * 1.35;
    const savedLines = wrapPlainText(doc, page.savedLine, false, savedSize, CONTENT_W);
    doc.font(fontName(false)).fontSize(savedSize).fillColor(FURNITURE_COLOR);
    for (const line of savedLines) {
      if (y + savedLineH > CONTENT_BOTTOM) nextPage();
      doc.font(fontName(false)).fontSize(savedSize).fillColor(FURNITURE_COLOR);
      doc.text(line, MARGIN_X, y, { lineBreak: false });
      y += savedLineH;
    }
    y += 10;
  }

  // 4. Document fields.
  const bodySize = 10.5;
  const bodyLineH = bodySize * 1.3;
  for (const field of page.fields) {
    const lines = wrapStyledRuns(
      doc,
      [
        { text: `${field.name}: `, bold: true, color: branded ? accentColor : TEXT_COLOR },
        { text: field.value, bold: false, color: TEXT_COLOR },
      ],
      bodySize,
      CONTENT_W,
    );
    for (const line of lines) {
      if (y + bodyLineH > CONTENT_BOTTOM) nextPage();
      drawStyledLine(doc, line, MARGIN_X, y, bodySize);
      y += bodyLineH;
    }
    y += 4;
  }
  if (page.fields.length) y += 4;

  // 5. Blocks.
  const drawTableRow = (layout: TableLayout, cells: string[][], rowH: number, isHeader: boolean) => {
    doc.save();
    if (isHeader) {
      doc.fillColor(TABLE_HEADER_BG).rect(MARGIN_X, y, CONTENT_W, rowH).fill();
    }
    let x = MARGIN_X;
    for (let c = 0; c < layout.colWidths.length; c++) {
      const colW = layout.colWidths[c]!;
      const cellLines = cells[c] ?? [""];
      doc.lineWidth(0.5).strokeColor(TABLE_BORDER_COLOR).rect(x, y, colW, rowH).stroke();
      const textColor = isHeader && branded ? accentColor : TEXT_COLOR;
      doc.font(fontName(isHeader)).fontSize(layout.fontSize).fillColor(textColor);
      const single = cellLines.length === 1 ? cellLines[0]! : "";
      const rightAlign = isHeader ? Boolean(layout.numericCols[c]) : printsWholeCell(single);
      cellLines.forEach((line, lineIdx) => {
        if (!line) return;
        const ly = y + layout.padY + lineIdx * layout.lineHeight;
        const lx = rightAlign
          ? Math.max(x + layout.padX, x + colW - layout.padX - doc.widthOfString(line))
          : x + layout.padX;
        doc.text(line, lx, ly, { lineBreak: false });
      });
      x += colW;
    }
    doc.restore();
    y += rowH;
  };

  for (let bIdx = 0; bIdx < page.blocks.length; bIdx++) {
    const block = page.blocks[bIdx]!;
    if (block.type === "heading") {
      const hSize = block.level === 3 ? 11.5 : 13.5;
      const hLineH = hSize * 1.28;
      const hColor = block.level === 3 ? TEXT_COLOR : accentColor;
      const lines = wrapPlainText(doc, block.text, true, hSize, CONTENT_W);
      const spaceBefore = block.level === 3 ? 10 : 14;
      const nextBlock = page.blocks[bIdx + 1];
      let keepWithNextH = bodyLineH * 2;
      if (nextBlock?.type === "table" && nextBlock.rows.length > 0) {
        const nextLayout = computeTableLayout(doc, nextBlock, branded);
        const firstH = nextLayout.rowHeights[0] ?? 24;
        const secondH =
          nextBlock.headerRows && nextLayout.rowHeights.length >= 2 ? nextLayout.rowHeights[1]! : 0;
        keepWithNextH = Math.min(
          MAX_PAGE_BODY_H * 0.45,
          6 + firstH + Math.min(secondH, nextLayout.lineHeight * 2 + nextLayout.padY * 2),
        );
      }
      const needed = spaceBefore + lines.length * hLineH + 4 + keepWithNextH;
      if (y > CONTENT_TOP && y + needed > CONTENT_BOTTOM) nextPage();
      else if (y > CONTENT_TOP) y += spaceBefore;
      for (const line of lines) {
        if (y + hLineH > CONTENT_BOTTOM) nextPage();
        doc.font(fontName(true)).fontSize(hSize).fillColor(hColor);
        doc.text(line, MARGIN_X, y, { lineBreak: false });
        y += hLineH;
      }
      y += 4;
      continue;
    }

    if (block.type === "list") {
      const items = block.text.split("\n");
      const bulletIndent = 14;
      for (const item of items) {
        const wrapped = wrapPlainText(doc, item, false, bodySize, CONTENT_W - bulletIndent);
        wrapped.forEach((line, idx) => {
          if (y + bodyLineH > CONTENT_BOTTOM) nextPage();
          doc.font(fontName(false)).fontSize(bodySize).fillColor(TEXT_COLOR);
          if (idx === 0) doc.text("•", MARGIN_X + 3, y, { lineBreak: false });
          doc.text(line, MARGIN_X + bulletIndent, y, { lineBreak: false });
          y += bodyLineH;
        });
        y += 2;
      }
      y += 5;
      continue;
    }

    if (block.type === "table") {
      if (!block.rows.length) continue;
      const layout = computeTableLayout(doc, block, branded);
      const hasHeader = Boolean(block.headerRows && layout.wrappedRows.length > 0);
      if (y > CONTENT_TOP) y += 6;

      // Avoid stranding a table heading row alone at the bottom of a page.
      const headerRepeatH = hasHeader ? layout.rowHeights[0]! : 0;
      const maxAtomicRowH = Math.max(layout.lineHeight + layout.padY * 2, MAX_PAGE_BODY_H - headerRepeatH);
      if (hasHeader && layout.rowHeights.length >= 2) {
        const firstBodyH =
          layout.rowHeights[1]! <= maxAtomicRowH
            ? layout.rowHeights[1]!
            : layout.lineHeight + layout.padY * 2;
        const pairH = headerRepeatH + firstBodyH;
        if (y > CONTENT_TOP && y + pairH > CONTENT_BOTTOM) {
          nextPage();
        }
      }

      for (let r = 0; r < layout.wrappedRows.length; r++) {
        const isHeader = hasHeader && r === 0;
        const cells = layout.wrappedRows[r]!;
        const rowH = layout.rowHeights[r]!;

        if (rowH <= maxAtomicRowH) {
          if (y > CONTENT_TOP && y + rowH > CONTENT_BOTTOM) {
            nextPage();
            if (hasHeader && r > 0) {
              drawTableRow(layout, layout.wrappedRows[0]!, layout.rowHeights[0]!, true);
            }
          }
          drawTableRow(layout, cells, rowH, isHeader);
        } else {
          // Oversized single row taller than one full page: slice line-by-line cleanly across pages.
          const totalLines = Math.max(1, ...cells.map((c) => c.length));
          let offset = 0;
          while (offset < totalLines) {
            const availH = CONTENT_BOTTOM - y;
            const maxLinesHere = Math.floor((availH - layout.padY * 2) / layout.lineHeight);
            if (maxLinesHere < 1) {
              nextPage();
              if (hasHeader && r > 0) {
                drawTableRow(layout, layout.wrappedRows[0]!, layout.rowHeights[0]!, true);
              }
              continue;
            }
            const take = Math.min(totalLines - offset, maxLinesHere);
            const slice = cells.map((c) => c.slice(offset, offset + take));
            const sliceH = take * layout.lineHeight + layout.padY * 2;
            drawTableRow(layout, slice, sliceH, isHeader && offset === 0);
            offset += take;
            if (offset < totalLines) {
              nextPage();
              if (hasHeader && r > 0) {
                drawTableRow(layout, layout.wrappedRows[0]!, layout.rowHeights[0]!, true);
              }
            }
          }
        }
      }
      y += 8;
      continue;
    }

    // Paragraph block (supports branded letterhead labels and named guide parts).
    const part = letterheadAnswer(block, branded) ?? guidePart(mode, block);
    const runs: StyledSegment[] = part
      ? [
          { text: part.name, bold: true, color: branded ? accentColor : TEXT_COLOR },
          { text: part.rest, bold: false, color: TEXT_COLOR },
        ]
      : [{ text: block.text, bold: false, color: TEXT_COLOR }];
    const lines = wrapStyledRuns(doc, runs, bodySize, CONTENT_W);
    // 2-line orphan guard: do not start a multi-line paragraph with only one line fitting on the page.
    if (lines.length >= 2 && y > CONTENT_TOP && y + bodyLineH * 2 > CONTENT_BOTTOM) {
      nextPage();
    }
    for (let li = 0; li < lines.length; li++) {
      // 2-line widow guard: do not strand the final single line of a 4+ line paragraph onto a new page alone.
      if (
        lines.length >= 4 &&
        li === lines.length - 2 &&
        y > CONTENT_TOP &&
        y + bodyLineH <= CONTENT_BOTTOM &&
        y + bodyLineH * 2 > CONTENT_BOTTOM
      ) {
        nextPage();
      }
      if (y + bodyLineH > CONTENT_BOTTOM) nextPage();
      drawStyledLine(doc, lines[li]!, MARGIN_X, y, bodySize);
      y += bodyLineH;
    }
    y += branded ? 5 : 7;
  }

  // 6. Signatory footer block.
  const signatory = brand?.signatory.trim() ?? "";
  if (brand && signatory) {
    const sigLines = wrapPlainText(doc, "Prepared by " + signatory, false, bodySize, CONTENT_W);
    const sigH = 14 + sigLines.length * bodyLineH;
    ensureSpace(sigH);
    y += 10;
    doc
      .save()
      .lineWidth(0.8)
      .strokeColor(accentColor)
      .moveTo(MARGIN_X, y)
      .lineTo(MARGIN_X + CONTENT_W, y)
      .stroke()
      .restore();
    y += 6;
    for (const line of sigLines) {
      if (y + bodyLineH > CONTENT_BOTTOM) nextPage();
      doc.font(fontName(false)).fontSize(bodySize).fillColor(TEXT_COLOR);
      doc.text(line, MARGIN_X, y, { lineBreak: false });
      y += bodyLineH;
    }
  }

  // 7. Running footer (Valo · page / total) on every page (running header was emitted at top of each page).
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const footerSize = 8;

  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(range.start + i);
    doc.save();
    const footerText = `Valo · ${i + 1} / ${totalPages}`;
    doc.font(fontName(false)).fontSize(footerSize).fillColor(FURNITURE_COLOR);
    const fx = MARGIN_X + Math.max(0, (CONTENT_W - doc.widthOfString(footerText)) / 2);
    doc.text(footerText, fx, PAGE_H - 34, { lineBreak: false });
    doc.restore();
  }

  doc.end();
  return finished;
}
