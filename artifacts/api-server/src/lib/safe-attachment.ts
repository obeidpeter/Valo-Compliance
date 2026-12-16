/**
 * Validates and formats Content-Disposition attachment headers (OWASP ASVS v5.0.0-5.4.2).
 * Only Valo-controlled ASCII identifiers, digits, dots, hyphens and underscores are allowed;
 * quotes, line breaks, path separators and dot-dot sequences are refused.
 */
const SAFE_ATTACHMENT_FILENAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function safeAttachmentFilename(filename: string): string {
  if (!SAFE_ATTACHMENT_FILENAME.test(filename) || filename.includes("..")) {
    throw new Error(`Unsafe attachment filename: ${JSON.stringify(filename)}`);
  }
  return filename;
}

export function safeAttachmentDisposition(filename: string): string {
  return `attachment; filename="${safeAttachmentFilename(filename)}"`;
}
