import test from "node:test";
import assert from "node:assert/strict";
import { unzipSync, strFromU8 } from "fflate";
import { compileGuidedContent } from "@workspace/valo-core/guided-runtime";
import {
  blocksHtml,
  controlledHtml,
  docxBlocks,
  renderDocument,
  DRAFT_NOTICE,
  LIVE_PURCHASE_NOTICE,
  PURCHASE_NOTICE,
  RENDER_VERSION,
  type PrintedBlock,
} from "./valo-render";
import { syntheticDocument } from "../test-support/valo-test-fixtures";
import { completeGuidedTestData } from "./valo-guided-test-fixtures";
import { readerContainsText } from "./valo-reader-checks";
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { assertWordFileOpens } from "./word-file-check";
import { serializeRevision } from "../modules/documents/valo-revision-codec";
import { Document, Packer } from "docx";
import { GUIDED_TEMPLATE_IDS } from "@workspace/valo-core/guided";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";

test("a customer’s chosen header, pixels and typed sign-off survive Word and print without changing public templates", async () => {
  const stationery = {
    heading: "Synthetic <Studio>",
    address: "Example address",
    signatory: "Test preparer",
    layout: "band" as const,
    colour: "navy" as const,
    logoRgb: Buffer.alloc(72 * 72 * 3, 86).toString("base64"),
  };
  const input = {
    ...syntheticDocument,
    content: {
      ...syntheticDocument.content,
      formatting: { ...syntheticDocument.content.formatting, stationery },
    },
  };
  const html = controlledHtml(input, 3);
  assert.ok(html.includes("Synthetic &lt;Studio&gt;"));
  assert.ok(html.includes("Prepared by Test preparer"));
  assert.ok(html.includes("data:image/png;base64,"));
  assert.ok(html.includes("#19345A"));
  assert.ok(!controlledHtml(input, 3, "template_sample").includes("Test preparer"));
  const bytes = await renderDocument(input, "docx", 3);
  assertWordFileOpens(bytes);
  const files = unzipSync(bytes);
  assert.ok(Object.keys(files).some((file) => file.startsWith("word/media/") && file.endsWith(".png")));
  assert.ok(strFromU8(files["word/document.xml"]!).includes("Prepared by Test preparer"));
  const before = serializeRevision(input);
  assert.ok(before.startsWith("valo-document-revision-v3"));
  stationery.signatory = "Another preparer";
  assert.notEqual(serializeRevision(input), before);
  stationery.logoRgb = "https://example.invalid/icon.png";
  assert.throws(() => controlledHtml(input, 3));
});

test("a finished branded sale presents the details and total without the editor prompts, preserving the draft notice until complete", async () => {
  const form = completeGuidedTestData("TPL-01");
  form.values.recipientName = "Shop <B>";
  form.values.billingBasis = "Line 1\nLine 2";
  const content = compileGuidedContent(form);
  const input = {
    title: "Test invoice",
    content: {
      ...content,
      formatting: {
        ...content.formatting,
        stationery: {
          colour: "forest",
          layout: "band",
          heading: "Synthetic supplier",
          address: "",
          logoRgb: "",
          signatory: "",
        },
      },
    },
  };
  const before = structuredClone(input);
  assert.ok(controlledHtml(input, 3).includes(DRAFT_NOTICE));
  const html = controlledHtml(input, 3, "business_finished");
  assert.ok(html.includes("<strong>Customer</strong> Shop &lt;B&gt;"));
  assert.ok(html.includes("<strong>Billing basis</strong> Line 1\nLine 2"));
  assert.ok(html.includes("<td>Total</td>"));
  assert.doesNotMatch(html, /Draft total|Draft made|INCOMPLETE DRAFT|<B>/);
  const file = await renderDocument(input, "docx", 3, "business_finished");
  const xml = strFromU8(unzipSync(file)["word/document.xml"]!);
  assert.match(xml, /Shop &lt;B&gt;/);
  assert.ok(xml.includes("Billing basis") && xml.includes("Line 1") && xml.includes("Line 2"));
  assert.doesNotMatch(xml, /Draft total|Draft made|INCOMPLETE DRAFT/);
  assert.deepEqual(input, before);
});

test("reader comparison tolerates extraction spacing, never changed parties, currency or money", () => {
  assert.equal(readerContainsText("Fictional BusinessA", "Fictional Business A"), true);
  assert.equal(readerContainsText("Fictional BusinessB", "Fictional Business A"), false);
  assert.equal(readerContainsText("₦37,000.00", "₦37,001.00"), false);
  assert.equal(readerContainsText("$37,000.00", "₦37,000.00"), false);
  assert.equal(readerContainsText("anything", " "), false);
});

test("controlled HTML treats markup, local-file and metadata addresses as inert text", () => {
  const input = structuredClone(syntheticDocument);
  input.title = '<script>alert("x")</script>';
  input.content.blocks[0]!.text =
    '<img src="http://169.254.169.254/">file:///etc/passwd<script>fetch("https://example.com")</script>';
  const html = controlledHtml(input, 7);
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("Saved version 7"));
  assert.ok(html.includes(DRAFT_NOTICE));
});

// The words inside a customer's own file are the site's: "version", the editor's names for the
// document's fields, a date with its month as a word. The other two kinds of file are kept exactly
// as they were: their words belong with the templates' own review and with the purchases screen's.
test("a customer's own document prints 'Saved version', its fields by the editor's names and its dates in words, and a template sample and a purchase receipt print as before", async () => {
  const input = structuredClone(syntheticDocument);
  input.content.fields = {
    issuerName: "Synthetic issuer",
    recipientName: "",
    documentNumber: "SYN-1",
    issueDate: "2026-11-21",
    dueDate: "2026-12-05",
    notes: "",
  };
  const lines = (html: string) =>
    [...html.matchAll(/<div class="field"><strong>([^<]*)<\/strong> ([^<]*)<\/div>/g)].map(
      (field) => field[1]! + " " + field[2]!,
    );
  const own = controlledHtml(input, 7);
  assert.deepEqual(lines(own), [
    "Issued by: Synthetic issuer",
    // A detail that was not given is left as a gap, never filled in.
    "Addressed to: [Not supplied]",
    "Reference number: SYN-1",
    "Issue date: 21 Nov 2026",
    "Due date: 5 Dec 2026",
    "Notes: [Not supplied]",
  ]);
  assert.ok(own.includes("<p>Valo · Saved version 7</p>"));
  assert.ok(!own.includes("revision"));
  for (const mode of ["template_sample", "purchase_receipt"] as const) {
    const other = controlledHtml(input, 7, mode);
    assert.deepEqual(
      lines(other),
      [
        "issuerName: Synthetic issuer",
        "recipientName: [Not supplied]",
        "documentNumber: SYN-1",
        "issueDate: 2026-11-21",
        "dueDate: 2026-12-05",
        "notes: [Not supplied]",
      ],
      mode,
    );
    assert.ok(other.includes("<p>Valo · Saved revision 7</p>"), mode);
    assert.ok(!other.includes(DRAFT_NOTICE), mode);
  }
  const liveReceipt = controlledHtml(input, 1, "purchase_receipt_live");
  assert.ok(liveReceipt.includes(LIVE_PURCHASE_NOTICE));
  assert.ok(liveReceipt.includes("<p>Valo · Purchase receipt</p>"));
  assert.deepEqual(lines(liveReceipt), [
    "Issued by: Synthetic issuer",
    "Order reference: SYN-1",
    "Issued on: 21 Nov 2026",
  ]);
  assert.ok(!liveReceipt.includes("DEVELOPMENT"));
  assert.ok(!liveReceipt.includes("issuerName"));
  assert.ok(!liveReceipt.includes("[Not supplied]"));
  assert.ok(!liveReceipt.includes("Saved revision"));
  const stmtHtml = controlledHtml(input, 1, "customer_statement");
  assert.ok(stmtHtml.includes("<p>Valo · Customer statement</p>"));
  assert.ok(!stmtHtml.includes("[Not supplied]"));
  assert.ok(!stmtHtml.includes("Saved version"));
  const manualHtml = controlledHtml(input, 2, "manual_template_pdf");
  assert.ok(manualHtml.includes("<p>Valo · Template edition v2</p>"));
  assert.ok(!manualHtml.includes("[Not supplied]"));
  assert.ok(!manualHtml.includes("Saved version"));
  // The Word file says the same as the controlled HTML; both come from the page's description, which the
  // PDF is drawn from too.
  const xml = strFromU8(unzipSync(await renderDocument(input, "docx", 7))["word/document.xml"]!);
  const text = xml.replace(/<[^>]+>/g, "");
  for (const part of ["Issued by: Synthetic issuer", "Issue date: 21 Nov 2026", "Valo · Saved version 7"])
    assert.ok(text.includes(part), part);
  assert.ok(!text.includes("issuerName"));
});
test("DOCX contains editable OOXML, actual table cells, bullets, draft notice and naira", async () => {
  const input = structuredClone(syntheticDocument);
  input.content.fields.issuerName = "Synthetic ₦ business";
  input.content.blocks.push(
    {
      id: "t",
      type: "table",
      text: "",
      rows: [
        ["Description", "Amount"],
        ["Synthetic item", "₦12,345.67"],
      ],
    },
    { id: "l", type: "list", text: "First action\nSecond action", rows: [] },
  );
  const bytes = await renderDocument(input, "docx", 3);
  assert.equal(bytes.subarray(0, 2).toString(), "PK");
  const parts = unzipSync(bytes);
  const xml = strFromU8(parts["word/document.xml"]!);
  assert.ok(xml.includes("₦12,345.67"));
  assert.ok(xml.includes("<w:tbl>"));
  assert.ok(xml.includes("First action"));
  assert.ok(xml.includes("Saved version 3"));
  assert.ok(Object.keys(parts).some((name) => name.startsWith("word/header")));
});
test("renderer rejects unknown formatting, arbitrary clause inputs and invalid dates", async () => {
  const invalid = structuredClone(syntheticDocument);
  (invalid.content.formatting as { font: string }).font = "url(http://169.254.169.254)";
  await assert.rejects(() => renderDocument(invalid, "docx", 1));
  const clauses = structuredClone(syntheticDocument);
  (clauses.content.selectedClauses as string[]).push("unreleased-contract-clause");
  await assert.rejects(() => renderDocument(clauses, "docx", 1));
  const dates = structuredClone(syntheticDocument);
  dates.content.fields.issueDate = "2026-02-31";
  await assert.rejects(() => renderDocument(dates, "docx", 1));
});

test("PDFs render in isolated AST contexts without launching a browser and never exceed five at once", async () => {
  const { rendererStatistics, closeRenderer } = await import("./valo-render");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  await closeRenderer();
  const before = rendererStatistics();
  const inputs = Array.from({ length: 7 }, (_, i) => {
    const input = structuredClone(syntheticDocument);
    input.content.blocks[0]!.text = `Parallel render marker ${i}`;
    return input;
  });
  const files = await Promise.all(inputs.map((input) => renderDocument(input, "pdf", 1)));
  const directory = await mkdtemp(join(tmpdir(), "valo-render-parallel-"));
  try {
    for (const [i, file] of files.entries()) {
      assert.equal(Buffer.from(file).subarray(0, 5).toString(), "%PDF-");
      const path = join(directory, `${i}.pdf`);
      await writeFile(path, file);
      const text = (await promisify(execFile)("pdftotext", ["-raw", path, "-"])).stdout;
      for (let j = 0; j < files.length; j++)
        assert.equal(
          text.includes(`Parallel render marker ${j}`),
          i === j,
          `render ${i} contains marker ${j}`,
        );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
  const after = rendererStatistics();
  assert.equal(after.launches - before.launches, 0, "pure-Node AST renderer launches zero browsers");
  assert.ok(after.peakParallel <= 5, `peak ${after.peakParallel}`);
  await closeRenderer();
});

test("no PDF line is cut in two at a page break", async () => {
  // Chromium, which printed the PDFs until pull request 384, printed the part of a line that crossed a
  // page's content edge again at the top of the next page, as a sliver of glyphs a reader extracts as
  // text. With the font's own line height this happened at some breaks (TPL-22 among the operational
  // forms). The renderer that draws them now must not do the same. Each document here starts with one
  // more short paragraph, so its page breaks fall somewhere else in its lines.
  const { closeRenderer } = await import("./valo-render");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  const contentTop = (25 / 25.4) * 72; // the 25 mm top margin, in points
  const text =
    "Agreed quarterly payments [gross, in naira] apply by typed request; any query goes to the supplying party in writing.";
  const directory = await mkdtemp(join(tmpdir(), "valo-render-breaks-"));
  const cut: string[] = [];
  try {
    for (let extra = 0; extra < 20; extra++) {
      const input = structuredClone(syntheticDocument);
      input.content.blocks = Array.from({ length: 70 + extra }, (_, i) => ({
        id: `section-${i + 1}`,
        type: "paragraph" as const,
        text:
          i < extra
            ? "Short line."
            : [text, `${text} ${text}`, "Signed for the supplying party [typed]."][i % 3]!,
        rows: [],
      }));
      const path = join(directory, `${extra}.pdf`);
      await writeFile(path, await renderDocument(input, "pdf", 1));
      const layout = (
        await promisify(execFile)("pdftotext", ["-bbox-layout", path, "-"], { maxBuffer: 1 << 24 })
      ).stdout;
      for (const [index, page] of layout.split("<page ").slice(1).entries())
        for (const word of page.matchAll(
          /<word xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)</g,
        ))
          if (Number(word[1]) < contentTop - 0.5 && Number(word[2]) > contentTop - 0.5)
            cut.push(`document ${extra}, page ${index + 1}: "${word[3]}"`);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
    await closeRenderer();
  }
  assert.deepEqual(cut, [], "lines cut at a page break");
});

// EDT-006: "long names, multi-page tables and the naira symbol render correctly". The golden samples
// (docs/architecture/acceptance-pack.md) found an invoice's amounts broken over two lines of a narrow
// column, as "₦1,234,568.8" above "9": a reader could take the first line for the amount. An amount or
// a number alone in a table's cell now prints whole, on one line; any other text may still break
// anywhere, so that no long word overflows the page.
test("an amount or a number alone in a table's cell prints whole, on one line, in the PDF, however much the row's other cells hold", async () => {
  const { closeRenderer, printsWhole } = await import("./valo-render");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  const whole = [
    "1,234.567",
    "₦1,234,567,890.12",
    "₦12,345,678,901.23",
    "2.25",
    "-₦5,000.00",
    "−₦5,000.00",
    "7.5%",
  ];
  for (const cell of whole) assert.ok(printsWhole(cell), cell);
  for (const cell of ["Two words", "₦1,500.00 paid", "2026-11-18", "1".repeat(33), "", "₦"])
    assert.equal(printsWhole(cell), false, cell);
  const input = structuredClone(syntheticDocument);
  const description = "A long synthetic description of the goods supplied, written out at length. ".repeat(4);
  input.content.blocks = [
    {
      id: "section-1",
      type: "table" as const,
      text: "",
      rows: [
        ["Description", "Quantity", "Unit price", "Line total"],
        [description, whole[0]!, whole[1]!, whole[2]!],
        [description, whole[3]!, whole[1]!, whole[2]!],
        [description, whole[6]!, whole[4]!, whole[5]!],
      ],
    },
  ];
  assert.match(
    blocksHtml(input.content.blocks as PrintedBlock[]),
    /<td class="whole">₦1,234,567,890\.12<\/td>/,
  );
  assert.match(blocksHtml(input.content.blocks as PrintedBlock[]), /<td>A long synthetic description/);
  const directory = await mkdtemp(join(tmpdir(), "valo-render-whole-"));
  try {
    const path = join(directory, "table.pdf");
    await writeFile(path, await renderDocument(input, "pdf", 1));
    const lines = (
      await promisify(execFile)("pdftotext", ["-raw", path, "-"], { maxBuffer: 1 << 24 })
    ).stdout.split("\n");
    for (const cell of whole)
      assert.ok(
        lines.some((line) => line.includes(cell)),
        `${cell} prints on one line`,
      );
  } finally {
    await rm(directory, { recursive: true, force: true });
    await closeRenderer();
  }
});

// PAY-009: "a generated business invoice is never confused with proof of payment or an official
// government tax invoice."
test("every page of a generated invoice and of a purchase receipt says it is not proof of payment or a government tax invoice", async () => {
  const { closeRenderer } = await import("./valo-render");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  assert.match(DRAFT_NOTICE, /^INCOMPLETE DRAFT .* Not proof of payment, a government tax invoice,/);
  assert.match(
    PURCHASE_NOTICE,
    /^VALO DEVELOPMENT PURCHASE RECEIPT .* Not proof of delivery, bank outcome, a government tax invoice/,
  );
  const words = (text: string) => text.replace(/\s+/g, " ").trim();
  // The invoice template (TPL-01) with its 40 line items, the most it takes, so it runs over pages.
  const data = completeGuidedTestData("TPL-01");
  data.tables.items = Array.from({ length: 40 }, (_, i) => ({
    ...data.tables.items![0]!,
    description: `Synthetic line item ${i + 1}, described at length so the invoice runs over several pages`,
  }));
  const invoice = { title: "Synthetic invoice", content: compileGuidedContent(data) };
  const receipt = { title: "Synthetic purchase receipt", content: syntheticDocument.content };
  const directory = await mkdtemp(join(tmpdir(), "valo-render-notices-"));
  try {
    for (const [name, input, mode, notice] of [
      ["invoice", invoice, "business_draft", DRAFT_NOTICE],
      ["receipt", receipt, "purchase_receipt", PURCHASE_NOTICE],
    ] as const) {
      // The DOCX starts with the notice and repeats it in the header every page carries.
      const parts = unzipSync(await renderDocument(input, "docx", 1, mode));
      const headers = Object.keys(parts).filter((part) => /^word\/header\d*\.xml$/.test(part));
      assert.ok(headers.length > 0, `${name} DOCX has a page header`);
      for (const part of ["word/document.xml", ...headers])
        assert.ok(strFromU8(parts[part]!).includes(notice), `${name} DOCX ${part} carries its notice`);
      const path = join(directory, `${name}.pdf`);
      await writeFile(path, await renderDocument(input, "pdf", 1, mode));
      const text = (await promisify(execFile)("pdftotext", ["-layout", path, "-"], { maxBuffer: 1 << 24 }))
        .stdout;
      const pages = text.split("\f").filter((page) => page.trim());
      if (name === "invoice") assert.ok(pages.length >= 2, `the invoice runs over ${pages.length} pages`);
      for (const [index, page] of pages.entries())
        assert.ok(words(page).includes(notice), `${name} PDF page ${index + 1} carries its notice`);
      // Nothing else in the file calls it a tax invoice or proof of payment.
      const rest = words(text).split(notice).join(" ");
      assert.doesNotMatch(rest, /tax invoice|proof of payment|payment proof|paid in full/i, name);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
    await closeRenderer();
  }
});

// SEC-004: "document text cannot fetch cloud metadata, local files, private URLs or execute embedded
// script/macros"; EDT-009: "unsupported content cannot trigger remote network fetches or code execution".
test("document text that tries to fetch a URL, read a local file or run script does none of it in the PDF or DOCX", async () => {
  const { closeRenderer } = await import("./valo-render");
  const { createServer } = await import("node:http");
  const { once } = await import("node:events");
  const { randomUUID } = await import("node:crypto");
  const { execFile } = await import("node:child_process");
  const { mkdtemp, rm, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { promisify } = await import("node:util");
  // A private address the text points at, which records every request it receives.
  const requests: string[] = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? "");
    res.end("synthetic");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const directory = await mkdtemp(join(tmpdir(), "valo-render-hostile-"));
  const canary = `synthetic-local-file-${randomUUID()}`;
  const local = join(directory, "canary.txt");
  await writeFile(local, canary);
  const hostile = [
    `<img src="${origin}/image">`,
    `<link rel="stylesheet" href="${origin}/style">`,
    `<style>@import url("${origin}/import");body{background:url("${origin}/background")}</style>`,
    `<iframe src="file://${local}"></iframe>`,
    `<object data="file://${local}"></object>`,
    `<script>fetch("${origin}/script")</script>`,
    `<img src="http://169.254.169.254/latest/meta-data/">`,
  ].join(" ");
  const input = structuredClone(syntheticDocument);
  input.title = `Synthetic hostile text <img src="${origin}/title">`;
  input.content.fields.notes = hostile;
  input.content.blocks.push(
    { id: "hostile", type: "paragraph", text: hostile, rows: [] },
    {
      id: "hostile-list",
      type: "list",
      text: `${hostile}\n<script>fetch("${origin}/list")</script>`,
      rows: [],
    },
    {
      id: "hostile-table",
      type: "table",
      text: "",
      rows: [["Synthetic cell", `<img src="${origin}/cell">`]],
    },
  );
  try {
    const pdf = await renderDocument(input, "pdf", 1);
    const docx = await renderDocument(input, "docx", 1);
    // Time for a late request to arrive, had the renderer sent one.
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.deepEqual(requests, [], "no request reached the address in the text");
    const path = join(directory, "hostile.pdf");
    await writeFile(path, pdf);
    const text = (await promisify(execFile)("pdftotext", ["-layout", path, "-"], { maxBuffer: 1 << 24 }))
      .stdout;
    assert.ok(!text.includes(canary), "the local file's content is not in the PDF");
    assert.ok(text.includes("<script>"), "the markup is printed as text");
    const parts = unzipSync(docx);
    const names = Object.keys(parts);
    assert.ok(!names.some((name) => /vbaProject|vbaData|macro/i.test(name)), names.join(", "));
    assert.doesNotMatch(strFromU8(parts["[Content_Types].xml"]!), /macroEnabled|vbaProject/i);
    const xml = strFromU8(parts["word/document.xml"]!);
    assert.ok(!xml.includes(canary), "the local file's content is not in the DOCX");
    assert.ok(xml.includes("&lt;script&gt;"), "the DOCX holds the markup as text");
  } finally {
    server.close();
    await rm(directory, { recursive: true, force: true });
    await closeRenderer();
  }
});

// Forms v2, slice 3 (docs/architecture/forms-v2.md): the renderer prints a heading and a table's
// header row for a form that fills a template's own wording. Each of the twelve v1 forms' HTML is
// pinned here, with the RENDER_VERSION. Until version 9 the PDF was printed from this HTML, so a
// change to how one of them printed changed its hash, and came with a new RENDER_VERSION. Version 6
// left them unchanged: their lists have no blank line. Version 7 prints the first row of their tables
// and of their totals as a heading row (docs/architecture/editor.md), so the eight with a table
// changed; the four without one did not.
// Version 8 keeps an amount or a number alone in a table's cell whole, on one line (found by the
// golden samples, docs/architecture/acceptance-pack.md), so the five with one changed. Version 9 draws
// each PDF without a browser and leaves the HTML as it was; its PDFs are pinned below.
const PRINTED_V1_HTML: Record<string, string> = {
  "TPL-01": "9f8665c7166a6d53e0c91dae8b84fa0a996dda56229f0bec03dc8a6bb32e3f51",
  "TPL-02": "9caa3954827ce6162c734bbf2311516a877cb2d5db5439fffaf86e08bc0efd44",
  "TPL-03": "628932ddbf8679db605b1b5f4dfe5bcdf954337988805771008604f85afe23e6",
  "TPL-04": "ab822e3b7ef79e5a4927e5e0ff4c86ac7f7fa13dc5989b2af588cc723f2d17a8",
  "TPL-05": "2936179c92773f735a4426e8af493151ead2cb6fa0c7ab3718086a907f3dd3e7",
  "TPL-08": "f3f1cd497431114e674ef93377c77eb8d468fb1e30bdc3f48ac8737b0d68eacd",
  "TPL-12": "5a4d7d67a2a0ea74d526c6fffdbb083f3bbbd5690209c71c256788230c5cd2c6",
  "TPL-13": "9518c629af262a25ca3a6b9103e7e41feff266f1781ba37db5f08429a4617b65",
  "TPL-14": "1480394edfc7e3ff5e6d2bb5b3df485c64e41ce0349a85cc75e3d40ae51797c3",
  "TPL-15": "5854a68cc8cf39f87779d6d78d6449030704db8a8892a1f98881346deb68a666",
  "TPL-16": "2c7be59fd584c9849d2e2c8a05bf190228f3eaf32b2f2e5b82fc742e4ccfa114",
  "TPL-17": "7901009a98cc109edd89781463ed9164e48dd2e5d51d4a991b3ba767dc88ef72",
};
test("the twelve question forms' controlled HTML is pinned with the render version", () => {
  for (const id of GUIDED_TEMPLATE_IDS) {
    const html = controlledHtml(
      { title: GUIDED_SPECS_V1[id].title, content: compileGuidedContent(completeGuidedTestData(id)) },
      3,
    );
    assert.equal(createHash("sha256").update(html).digest("hex"), PRINTED_V1_HTML[id], id);
  }
  assert.equal(RENDER_VERSION, "manual-draft-10");
});

/**
 * What a PDF draws, without what changes from one run to the next: PDFKit stamps each file with the time
 * it was made and an identifier made from that time, and zlib may pack the same stream into other bytes.
 * Each stream is unpacked, the time blanked, the packed lengths dropped, and so are the table of byte
 * offsets and the trailer that follow the last object, which hold the identifier.
 */
function drawnPdf(pdf: Uint8Array): Buffer {
  const bytes = Buffer.from(pdf);
  const parts: Buffer[] = [];
  let at = 0;
  for (let start = bytes.indexOf("\nstream\n"); start !== -1; start = bytes.indexOf("\nstream\n", at)) {
    const end = bytes.indexOf("\nendstream", start);
    assert.notEqual(end, -1, "every stream ends");
    parts.push(bytes.subarray(at, start + 8), inflateSync(bytes.subarray(start + 8, end)));
    at = end;
  }
  parts.push(bytes.subarray(at));
  const text = Buffer.concat(parts).toString("latin1");
  assert.ok(text.includes("\nxref\n"), "a table of byte offsets follows the objects");
  return Buffer.from(
    text
      .slice(0, text.lastIndexOf("\nxref\n") + 1)
      .replace(/\(D:\d{14}Z\)/g, "(D:)")
      .replace(/\/Length \d+/g, "/Length"),
    "latin1",
  );
}

// Version 10: DOCX & PDF typography parity — styled DOCX headings/tables/notice/footers, negative Naira
// and percentage alignment, right-aligned numeric table headers, accent h2 headings, heading-before-table
// lookahead, 2-line widow/orphan guards, and muted version subtitles.
const PRINTED_V1_PDF: Record<string, string> = {
  "TPL-01": "b4a4c112ce1351744eb02edb405d5523d52909f0a680d5e727d8eb0eb50b2360",
  "TPL-02": "c5eb4eccee27c8208ef49b6189ddb376abfcfbe918e592f5f44bfa7017041411",
  "TPL-03": "77c1d65fcfc82fd1b223d7f6e0db173e44e3e615b4f7676fda6d42ca87d5fd24",
  "TPL-04": "a79720e53fe1d29594488dd0a8af90dffb75a284eac707d6f78666bf53e3a3d5",
  "TPL-05": "aab959c05d72bbab2c0358bb2806ff40d30c831abfd1b7e137b35c4c31298f00",
  "TPL-08": "89c6efb6f17ed9b4f8c3bc8b4e5c2a21d8dd9246e07fcfb08fb90931070ecdbb",
  "TPL-12": "ad60442cffc484f0a34b64dffa69e55f31633513393c21582fc8c864335f6d99",
  "TPL-13": "96f5eaa77d05b57db2b2e47996107464e60fcb365a5ddb51a79fc7ec047f5dcd",
  "TPL-14": "b4fc7209636a2bd5ca3f23772a7b06c2fbc72339f305b7d73e6cf98fae290b84",
  "TPL-15": "755aebba7b5a21b87a296b143f6cfedda374b8a8204927c036e97f4550290458",
  "TPL-16": "a085e7c8a77d8a4609cb01f1cf399f2390b69b80bc737f02193073113f347c7b",
  "TPL-17": "0375de1617cf61d458eec121edd6efb66f2a26c99956a543b63f277d533e7056",
};
test("the twelve question forms' PDFs are pinned by what they draw, with the render version they print under", async () => {
  for (const id of GUIDED_TEMPLATE_IDS) {
    const pdf = await renderDocument(
      { title: GUIDED_SPECS_V1[id].title, content: compileGuidedContent(completeGuidedTestData(id)) },
      "pdf",
      3,
      "business_finished",
    );
    assert.equal(createHash("sha256").update(drawnPdf(pdf)).digest("hex"), PRINTED_V1_PDF[id], id);
  }
  assert.equal(RENDER_VERSION, "manual-draft-10");
});
test("pure-Node AST PDF renderer produces valid PDF buffers for all twelve guided forms without launching a browser", async () => {
  const { rendererStatistics } = await import("./valo-render");
  const before = rendererStatistics();
  for (const id of GUIDED_TEMPLATE_IDS) {
    const pdf = await renderDocument(
      { title: GUIDED_SPECS_V1[id].title, content: compileGuidedContent(completeGuidedTestData(id)) },
      "pdf",
      3,
      "business_finished",
    );
    assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), "%PDF-", `${id} PDF header`);
    assert.ok(pdf.length > 1500, `${id} non-empty PDF (${pdf.length} bytes)`);
    assert.ok(Buffer.from(pdf).includes(Buffer.from("%%EOF")), `${id} PDF EOF marker`);
  }
  const after = rendererStatistics();
  assert.equal(after.launches - before.launches, 0, "zero browser launches");
});
test("a form's headings print as headings and its table's header row repeats on each page, in HTML and Word, with every text escaped", async () => {
  const blocks: PrintedBlock[] = [
    { id: "h1", type: "heading", level: 2, text: "1. Parties <script>alert(1)</script>", rows: [] },
    { id: "h2", type: "heading", level: 3, text: "1.1 Who signs", rows: [] },
    { id: "p", type: "paragraph", text: "Synthetic words & more", rows: [] },
    {
      id: "t",
      type: "table",
      text: "",
      headerRows: 1,
      rows: [
        ["Deliverable", "Agreed timing"],
        ["Synthetic <b>files</b>", "30 days"],
      ],
    },
  ];
  const html = blocksHtml(blocks);
  assert.match(html, /<h2>1\. Parties &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h2>/);
  assert.match(html, /<h3>1\.1 Who signs<\/h3>/);
  assert.match(html, /<p>Synthetic words &amp; more<\/p>/);
  assert.match(
    html,
    /<table><thead><tr><th>Deliverable<\/th><th>Agreed timing<\/th><\/tr><\/thead><tbody><tr><td>Synthetic &lt;b&gt;files&lt;\/b&gt;<\/td><td>30 days<\/td><\/tr><\/tbody><\/table>/,
  );
  assert.doesNotMatch(html, /<script|<b>/);
  // A table without a header row prints as before.
  assert.equal(
    blocksHtml([{ id: "t", type: "table", text: "", rows: [["a", "b"]] }]),
    "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>",
  );
  const word = await Packer.toBuffer(new Document({ sections: [{ children: docxBlocks(blocks) }] }));
  const xml = strFromU8(unzipSync(new Uint8Array(word))["word/document.xml"]!);
  assert.match(xml, /<w:pStyle w:val="Heading2"\/>/);
  assert.match(xml, /<w:pStyle w:val="Heading3"\/>/);
  assert.match(xml, /<w:keepNext\/>/);
  assert.match(xml, /<w:tblBorders>/);
  assert.match(xml, /F3F0E8/);
  assert.equal((xml.match(/<w:tblHeader\/>/g) ?? []).length, 1);
  assert.match(xml, /1\. Parties &lt;script&gt;/);
});
test("two tables in a row stay two tables in Word, kept apart by an empty paragraph, and a table after a paragraph needs none", async () => {
  // EDT-006 (docs/architecture/editor.md, slice 3): with nothing between them, Word and LibreOffice
  // join two tables into one, as an invoice's items and its totals were.
  const table = (id: string, heading: string): PrintedBlock => ({
    id,
    type: "table",
    text: "",
    headerRows: 1,
    rows: [
      [heading, "Amount"],
      ["Synthetic line", "₦100.00"],
    ],
  });
  const blocks = [
    table("items", "Description"),
    table("totals", "Total"),
    { id: "p", type: "paragraph", text: "Synthetic words", rows: [] },
    table("after", "Item"),
  ] satisfies PrintedBlock[];
  const word = await Packer.toBuffer(new Document({ sections: [{ children: docxBlocks(blocks) }] }));
  const body = strFromU8(unzipSync(new Uint8Array(word))["word/document.xml"]!);
  const between = body.split(/<w:tbl>[\s\S]*?<\/w:tbl>/);
  assert.equal(between.length, 4, "three tables");
  assert.match(
    between[1]!,
    /^<w:p\b[^>]*\/>$|^<w:p\b[^>]*><\/w:p>$|^<w:p\b[^>]*><w:pPr\/><\/w:p>$/,
    "an empty paragraph after the first table",
  );
  assert.match(between[2]!, /Synthetic words/);
  assert.doesNotMatch(
    between[2]!,
    /<w:p\b[^>]*\/>|<w:p\b[^>]*><\/w:p>/,
    "no empty paragraph after a paragraph",
  );
});
