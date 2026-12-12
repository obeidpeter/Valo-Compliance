import assert from "node:assert/strict";
import test from "node:test";
import { safeAttachmentDisposition, safeAttachmentFilename } from "./safe-attachment";

test("download attachment filenames accept Valo identifiers and reject quotes, newlines and path traversal (SEC-004)", () => {
  for (const safe of [
    "valo-workspace-data.json",
    "valo-business-draft-r3.pdf",
    "manual-123e4567-e89b-12d3-a456-426614174000-v2.docx",
    "valo-privacy-123e4567-e89b-12d3-a456-426614174000.json",
    "invoice_v1.pdf",
  ]) {
    assert.equal(safeAttachmentFilename(safe), safe);
    assert.equal(safeAttachmentDisposition(safe), `attachment; filename="${safe}"`);
  }
  for (const unsafe of [
    "",
    ".hidden",
    "-leading-dash.pdf",
    "../secret.pdf",
    "sub/file.pdf",
    "sub\\file.pdf",
    'quote"injected.pdf',
    "line\nbreak.pdf",
    "cr\rbreak.pdf",
    "space file.pdf",
    "semicolon;evil.pdf",
    "a".repeat(129) + ".pdf",
  ]) {
    assert.throws(
      () => safeAttachmentDisposition(unsafe),
      /Unsafe attachment filename/,
      JSON.stringify(unsafe),
    );
  }
});
