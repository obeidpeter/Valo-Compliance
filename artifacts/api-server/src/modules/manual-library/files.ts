import { execFile } from "node:child_process";
import { mkdtemp, writeFile, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Unzip, UnzipInflate, UnzipPassThrough, zipSync, strFromU8, strToU8 } from "fflate";
import { parseXml } from "../../lib/word-file-check";
import { ValoProblem } from "../../platform/valo-problem";

export const fileLimit = 2 * 1024 * 1024;
export type EditorialFile = { format: "docx" | "pdf"; bytes: Buffer };
const run = promisify(execFile);
const invalid = (message: string) => new ValoProblem(422, message);
const xmlEscape = (value: string) =>
  value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const textEntities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
function readEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
    if (entity in textEntities) return textEntities[entity]!;
    const point = entity.startsWith("#x") ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    if (!Number.isInteger(point) || point < 1 || point > 0x10ffff)
      throw invalid("The Word document contains invalid text.");
    return String.fromCodePoint(point);
  });
}
/** Generate a self-contained Word template. Fixed ZIP timestamps make retries byte-identical. */
export function wordFromText(title: string, body: string): EditorialFile {
  const paragraphs = [title, ...body.split("\n")]
    .map((line) => '<w:p><w:r><w:t xml:space="preserve">' + xmlEscape(line) + "</w:t></w:r></w:p>")
    .join("");
  const zip = zipSync(
    {
      "[Content_Types].xml": strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      "word/document.xml": strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
          paragraphs +
          "<w:sectPr/></w:body></w:document>",
      ),
    },
    { mtime: new Date(2000, 0, 1), level: 6 },
  );
  return { format: "docx", bytes: Buffer.from(zip) };
}
const DANGEROUS_WORD_FIELD = /\b(?:DDEAUTO|DDE|INCLUDETEXT|INCLUDEPICTURE|IMPORT|AUTOTEXT)\b/i;

function hasUnsafeExternalRelationship(relsXml: string): boolean {
  const root = parseXml(relsXml);
  if (typeof root === "string") return true;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop()!;
    const localName = node.name.includes(":") ? node.name.slice(node.name.indexOf(":") + 1) : node.name;
    if (localName === "Relationship") {
      const targetMode = (node.attributes.get("TargetMode") ?? "").trim().toLowerCase();
      if (targetMode === "external") {
        const type = (node.attributes.get("Type") ?? "").trim();
        const target = (node.attributes.get("Target") ?? "").trim();
        const isHyperlink = type.endsWith("/hyperlink");
        const safeTarget = /^https:\/\/[^\s]+$/i.test(target) || /^mailto:[^\s]+$/i.test(target);
        if (!isHyperlink || !safeTarget) return true;
      }
    }
    for (const child of node.children) stack.push(child);
  }
  return false;
}

function hasDangerousWordMarkup(xml: string): boolean {
  if (/macroEnabled|<!DOCTYPE|<!ENTITY|<[A-Za-z0-9_.-]*:?attachedTemplate\b/i.test(xml)) return true;
  // Concatenate split <*:instrText> runs across <*:fldChar begin..separate/end> spans so payloads split
  // across Word runs cannot evade detection.
  const fieldStack: string[] = [];
  const tokenPattern =
    /<[A-Za-z0-9_.-]*:?fldChar\b[^>]*\b(?:[A-Za-z0-9_.-]+:)?fldCharType\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*\/?>|<[A-Za-z0-9_.-]*:?instrText(?:\s[^>]*)?>([\s\S]*?)<\/[A-Za-z0-9_.-]*:?instrText>/gi;
  for (const match of xml.matchAll(tokenPattern)) {
    const fldType = (match[1] ?? match[2])?.toLowerCase();
    if (fldType === "begin") {
      fieldStack.push("");
    } else if (fldType === "separate" || fldType === "end") {
      const completed = fieldStack.pop();
      if (completed !== undefined && DANGEROUS_WORD_FIELD.test(completed)) return true;
    } else if (match[3] !== undefined) {
      const text = readEntities(match[3]);
      if (DANGEROUS_WORD_FIELD.test(text)) return true;
      if (fieldStack.length > 0) fieldStack[fieldStack.length - 1] += text;
    }
  }
  for (const open of fieldStack) {
    if (DANGEROUS_WORD_FIELD.test(open)) return true;
  }
  for (const match of xml.matchAll(
    /<[A-Za-z0-9_.-]*:?fldSimple\b[^>]*\b(?:[A-Za-z0-9_.-]+:)?instr\s*=\s*(?:"([^"]*)"|'([^']*)')/gi,
  )) {
    if (DANGEROUS_WORD_FIELD.test(readEntities(match[1] ?? match[2] ?? ""))) return true;
  }
  return false;
}

export function wordText(bytes: Buffer): string {
  const MAX_EXPANDED_BYTES = 12 * 1024 * 1024;
  let declaredExpanded = 0;
  let actualExpanded = 0;
  const names = new Set<string>();
  const entries = new Map<string, Uint8Array>();
  const streamState: { error: Error | null } = { error: null };
  try {
    const unzip = new Unzip((file) => {
      if (streamState.error) return;
      const lower = file.name.toLowerCase();
      declaredExpanded += file.originalSize ?? 0;
      if (
        declaredExpanded > MAX_EXPANDED_BYTES ||
        names.size >= 300 ||
        names.has(file.name) ||
        file.name.split("/").includes("..") ||
        file.name.includes("\\") ||
        file.name.startsWith("/") ||
        /vbaProject|activeX\/|embeddings\/|\.(exe|js|vbs|bin)$/i.test(file.name)
      ) {
        streamState.error = invalid("Upload a standard Word document without macros or embedded programs.");
        return;
      }
      names.add(file.name);
      const shouldInspect = lower.endsWith(".xml") || lower.endsWith(".rels");
      const chunks: Uint8Array[] = [];
      let fileBytes = 0;
      file.ondata = (err, data, final) => {
        if (streamState.error) return;
        if (err) {
          streamState.error = err instanceof Error ? err : new Error(String(err));
          return;
        }
        if (data.length) {
          fileBytes += data.length;
          actualExpanded += data.length;
          if (actualExpanded > MAX_EXPANDED_BYTES) {
            streamState.error = invalid(
              "Upload a standard Word document without macros or embedded programs.",
            );
            return;
          }
          if (shouldInspect) chunks.push(data);
        }
        if (final) {
          if (typeof file.originalSize === "number" && fileBytes !== file.originalSize) {
            streamState.error = invalid(
              "Upload a standard Word document without macros or embedded programs.",
            );
            return;
          }
          if (shouldInspect) {
            const combined = new Uint8Array(fileBytes);
            let offset = 0;
            for (const chunk of chunks) {
              combined.set(chunk, offset);
              offset += chunk.length;
            }
            entries.set(file.name, combined);
          }
        }
      };
      file.start();
    });
    unzip.register(UnzipPassThrough);
    unzip.register(UnzipInflate);
    unzip.push(bytes, true);
    if (streamState.error) throw streamState.error;
    if (names.size === 0)
      throw invalid("Valo could not read this Word document. Upload a .docx file or paste its text.");
    const xml = strFromU8(entries.get("word/document.xml") ?? new Uint8Array());
    const types = strFromU8(entries.get("[Content_Types].xml") ?? new Uint8Array());
    if (!/<w:document\b/.test(xml) || !/wordprocessingml\.document\.main\+xml/.test(types)) {
      throw invalid("Upload a self-contained .docx document.");
    }
    for (const [key, value] of entries) {
      const lower = key.toLowerCase();
      const text = strFromU8(value);
      if (lower.endsWith(".rels")) {
        if (/<!DOCTYPE|<!ENTITY/i.test(text) || hasUnsafeExternalRelationship(text)) {
          throw invalid("Upload a self-contained .docx document.");
        }
      } else if (lower.endsWith(".xml")) {
        if (hasDangerousWordMarkup(text)) {
          throw invalid("Upload a self-contained .docx document.");
        }
      }
    }
    return Array.from(xml.matchAll(/<w:p(?:\s[^>]*)?>([\s\S]*?)<\/w:p>/g), (paragraph) =>
      Array.from(
        paragraph[1]!.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br)\b[^>]*\/>/g),
        (part) => (part[1] === undefined ? " " : readEntities(part[1])),
      ).join(""),
    ).join("\n");
  } catch (error) {
    if (error instanceof ValoProblem) throw error;
    throw invalid("Valo could not read this Word document. Upload a .docx file or paste its text.");
  }
}
async function pdfText(bytes: Buffer): Promise<string> {
  if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) throw invalid("Upload a valid PDF document.");
  const decodedPdf = bytes
    .toString("latin1")
    .replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  if (/\/(?:Launch|GoToR|SubmitForm|XFA)\b/i.test(decodedPdf))
    throw invalid("Upload a PDF with up to 100 pages, without encryption, scripts or embedded files.");
  const directory = await mkdtemp(join(tmpdir(), "valo-manual-pdf-"));
  const file = join(directory, "upload.pdf");
  try {
    await writeFile(file, bytes, { mode: 0o600 });
    const options = { timeout: 8000, maxBuffer: 512 * 1024, windowsHide: true, encoding: "utf8" as const };
    const info = (await run("pdfinfo", [file], options)).stdout;
    const pages = Number(/^Pages:\s+(\d+)/m.exec(info)?.[1]);
    if (
      !pages ||
      pages > 100 ||
      /^Encrypted:\s+yes/im.test(info) ||
      /^JavaScript:\s+yes/im.test(info) ||
      !/^0 embedded files\b/i.test((await run("pdfdetach", ["-list", file], options)).stdout.trim())
    )
      throw invalid("Upload a PDF with up to 100 pages, without encryption, scripts or embedded files.");
    return (await run("pdftotext", ["-layout", "-enc", "UTF-8", file, "-"], options)).stdout.replaceAll(
      "\f",
      "\n",
    );
  } catch (error) {
    if (error instanceof ValoProblem) throw error;
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      throw new ValoProblem(503, "PDF reading is unavailable. Paste the text or upload a Word document.");
    throw invalid("Valo could not read this PDF. Upload a readable PDF or paste its text.");
  } finally {
    try {
      await unlink(file);
    } finally {
      await rmdir(directory);
    }
  }
}
export async function readEditorialUpload(format: EditorialFile["format"], base64: string) {
  if (base64.length > Math.ceil(fileLimit / 3) * 4)
    throw new ValoProblem(413, "Files must be 2 MB or smaller.");
  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.length > fileLimit || bytes.toString("base64") !== base64)
    throw invalid("Choose a valid file of up to 2 MB.");
  return { file: { format, bytes }, text: format === "docx" ? wordText(bytes) : await pdfText(bytes) };
}
