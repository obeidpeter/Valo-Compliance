import type { BusinessDocument } from "@workspace/api-client-react";

/**
 * Lightweight recipient + document reference subtitle without importing guided-spec dictionaries,
 * keeping SiteShell and QuickFinder chunks lean across all workspace routes.
 */
export function lightweightDocumentSubtitle(doc: Pick<BusinessDocument, "content">): string {
  const formValues = doc.content.formAnswers?.values as Record<string, unknown> | undefined;
  const recipient = (
    (typeof formValues?.recipientName === "string" ? formValues.recipientName : "") ||
    doc.content.fields.recipientName ||
    ""
  ).trim();
  const reference = (
    (typeof formValues?.documentNumber === "string" ? formValues.documentNumber : "") ||
    doc.content.fields.documentNumber ||
    ""
  ).trim();
  return [recipient, reference].filter(Boolean).join(" · ");
}
