import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { strFromU8, unzipSync } from "fflate";
import { printedPage, printedPageWords, type PrintedDocument } from "@workspace/valo-core/printed-page";
import { renderDocument } from "../lib/valo-render";

/** A text's letters in order, without spaces or colons, which the files lay out differently. */
export const letters = (text: string) => text.replace(/[\s:]/g, "");
/** The text of a Word file's document part, in order. */
export const wordText = (xml: string) =>
  xml
    .replace(/<w:br\/>|<\/w:p>|<w:tab\/>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** That a document's Word file and PDF each print its page, word for word. */
export async function assertFilesPrintPage(
  name: string,
  document: PrintedDocument,
  mode: "business_draft" | "business_finished",
  directory: string,
) {
  const page = printedPage(document, 7, mode);
  const expected = letters(printedPageWords(page).join(" "));
  const wordFile = await renderDocument(document, "docx", 7, mode);
  const docx = unzipSync(wordFile);
  assert.equal(
    letters(wordText(strFromU8(docx["word/document.xml"]!))),
    expected,
    `the Word file of ${name}, ${mode}`,
  );
  const path = join(directory, "page.pdf");
  const pdf = await renderDocument(document, "pdf", 7, mode);
  await writeFile(path, pdf);
  const text = (await promisify(execFile)("pdftotext", ["-raw", path, "-"], { maxBuffer: 1 << 24 })).stdout;
  // Each page's furniture is left out: the notice above it and its number below, a list's bullet
  // marks, which the PDF draws as text, and a table's heading row where it repeats at the top of
  // a page the table runs onto (slice 2). The page's words hold that row once.
  const notice = letters(page.notice);
  const furniture = (each: string) => letters(each.replace(/Valo · \d+ \/ \d+/g, " ").replace(/•/g, " "));
  const headings = page.blocks.flatMap((block) =>
    block.type === "table" && block.headerRows === 1 ? [letters(block.rows[0]!.join(" "))] : [],
  );
  const pages = text.split("\f").filter((each) => each.trim());
  let read = "";
  for (const each of pages) {
    const rest = furniture(each).split(notice).join("");
    // Only the heading row of the table the page goes on with, the last one begun.
    const going = headings
      .filter((heading) => read.includes(heading))
      .sort((x, y) => read.lastIndexOf(y) - read.lastIndexOf(x))[0];
    read += going && rest.startsWith(going) ? rest.slice(going.length) : rest;
  }
  assert.equal(read, expected.split(notice).join(""), `the PDF of ${name}, ${mode}`);
  // The notice is on every page as well as above the title.
  assert.equal(
    furniture(text).split(notice).length - 1,
    pages.length + 1,
    `the PDF's notices, ${name}, ${mode}`,
  );
  /** The files it checked, how many pages the PDF has, and the PDF's text as `pdftotext -raw` reads it. */
  return { docx: wordFile, pdf, pages: pages.length, text };
}
