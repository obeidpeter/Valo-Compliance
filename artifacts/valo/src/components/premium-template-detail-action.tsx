import { useState } from "react";
import {
  getDownloadPremiumManualTemplateUrl,
  getDownloadReleasedTemplateUrl,
  type ReleasedTemplate,
} from "@workspace/api-client-react";
import { Download } from "lucide-react";
import { downloadAuthenticatedFile } from "@/lib/download-file";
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
            <Download className="h-4 w-4" aria-hidden />
            {format === "docx" ? "Download Word template" : "Download PDF template"}
          </a>
        );
      })}
      {downloadError && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {downloadError}
        </p>
      )}
    </>
  );
}
