import { useState } from "react";
import {
  createPremiumManualTemplateDraft,
  getDownloadPremiumManualTemplatePdfUrl,
  getDownloadPremiumManualTemplateUrl,
  getDownloadReleasedTemplateUrl,
  type ReleasedTemplate,
} from "@workspace/api-client-react";
import { Download, FilePlus2, Loader2 } from "lucide-react";
import { describeError } from "@/lib/describe-error";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { basePath } from "@/lib/env";
import { templateCheckoutPath } from "@/lib/template-checkout";
import { PublicLink } from "./public-link";

type Edition = Pick<ReleasedTemplate, "id" | "offer" | "formats" | "publicationMethod">;

export function PremiumTemplateDetailAction({
  edition,
  owned,
  checkout,
}: {
  edition: Edition;
  owned: boolean;
  checkout: "test" | "live" | "closed";
}) {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  if (!owned) {
    if (edition.offer && checkout === "closed")
      return (
        <a href="#licence-heading" className="btn btn-secondary w-full">
          View price and licence
        </a>
      );
    return edition.offer ? (
      <PublicLink
        href={templateCheckoutPath(edition.offer.id)}
        className="btn btn-primary w-full"
        data-testid="detail-checkout"
      >
        {checkout === "test" ? "Open test checkout" : "Go to checkout"}
      </PublicLink>
    ) : null;
  }
  const isManualDocx = edition.publicationMethod === "manual" && edition.formats.includes("docx");
  async function makeEditableCopy() {
    if (copying) return;
    setDownloadError(null);
    setCopying(true);
    try {
      const doc = await createPremiumManualTemplateDraft(edition.id);
      window.location.assign(`${basePath}/workspace/documents/${encodeURIComponent(doc.id)}`);
    } catch (err) {
      setDownloadError(describeError(err).message);
      setCopying(false);
    }
  }
  return (
    <>
      {edition.formats.map((format) => {
        const href =
          edition.publicationMethod === "manual"
            ? getDownloadPremiumManualTemplateUrl(edition.id)
            : getDownloadReleasedTemplateUrl(edition.id, format);
        return (
          <a
            key={format}
            href={href}
            className="btn btn-primary w-full"
            aria-busy={downloading === format || undefined}
            onClick={(event) => {
              event.preventDefault();
              if (downloading) return;
              setDownloadError(null);
              setDownloading(format);
              void downloadAuthenticatedFile(href, `valo-template.${format}`).then((outcome) => {
                setDownloading(null);
                if (!outcome.ok) setDownloadError(outcome.message);
              });
            }}
            data-testid={"detail-download-" + format}
          >
            {downloading === format ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Download className="h-4 w-4" aria-hidden />
            )}
            {format === "docx" ? "Download Word template" : "Download PDF template"}
          </a>
        );
      })}
      {isManualDocx && (
        <>
          <a
            href={getDownloadPremiumManualTemplatePdfUrl(edition.id)}
            className="btn btn-secondary w-full"
            aria-busy={downloading === "manual-pdf" || undefined}
            onClick={(event) => {
              event.preventDefault();
              if (downloading) return;
              setDownloadError(null);
              setDownloading("manual-pdf");
              void downloadAuthenticatedFile(
                getDownloadPremiumManualTemplatePdfUrl(edition.id),
                "valo-template.pdf",
              ).then((outcome) => {
                setDownloading(null);
                if (!outcome.ok) setDownloadError(outcome.message);
              });
            }}
            data-testid="detail-download-manual-pdf"
          >
            {downloading === "manual-pdf" ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Download className="h-4 w-4" aria-hidden />
            )}
            Download PDF
          </a>
          <button
            type="button"
            className="btn btn-secondary w-full"
            disabled={copying}
            onClick={() => void makeEditableCopy()}
            data-testid="detail-make-editable-copy"
          >
            {copying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <FilePlus2 className="h-4 w-4" aria-hidden />
            )}
            {copying ? "Making copy…" : "Make editable copy"}
          </button>
        </>
      )}
      {downloadError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {downloadError}
        </p>
      )}
    </>
  );
}
