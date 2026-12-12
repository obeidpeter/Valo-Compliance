import { useState } from "react";
import type { PublicItem } from "@workspace/api-client-react";
import { downloadAuthenticatedFile } from "../lib/download-file";
import { basePath } from "../lib/env";
import { templateSignInPath } from "../lib/template-return";
import { templateCheckoutPath } from "../lib/template-checkout";
import { PublicLink } from "./public-link";

type PremiumCard = Pick<
  PublicItem,
  "id" | "title" | "slug" | "downloadFormat" | "priceId" | "premiumDownloadPath"
>;

export function PremiumTemplateCardAction({
  item,
  owned,
  checkout,
  className = "px-5 pb-5",
  signedOut = false,
  paused = false,
}: {
  item: PremiumCard;
  owned: ReadonlySet<string>;
  checkout: "test" | "live" | "closed";
  className?: string;
  signedOut?: boolean;
  paused?: boolean;
}) {
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const download = owned.has(item.id) ? item.premiumDownloadPath : undefined;
  const canCheckOut = checkout !== "closed" && !!item.priceId;
  const href =
    download ??
    (item.priceId &&
      (canCheckOut
        ? templateCheckoutPath(item.priceId)
        : "/library/" + encodeURIComponent(item.slug) + "#licence-heading"));
  if (!href) return null;
  return (
    <div className={className}>
      <PublicLink
        href={href}
        className="btn btn-primary btn-sm"
        data-testid={download ? "card-download" : canCheckOut ? "card-checkout" : "card-licence"}
        onClick={
          download
            ? async (event) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
                  return;
                event.preventDefault();
                if (downloading) return;
                setDownloadError(null);
                setDownloading(true);
                try {
                  const ext = item.downloadFormat === "pdf" ? "pdf" : "docx";
                  const outcome = await downloadAuthenticatedFile(
                    basePath + download,
                    `${item.slug || "template"}.${ext}`,
                  );
                  if (!outcome.ok) setDownloadError(outcome.message);
                } finally {
                  setDownloading(false);
                }
              }
            : undefined
        }
      >
        {download
          ? downloading
            ? "Downloading…"
            : item.downloadFormat === "docx"
              ? "Download Word template"
              : item.downloadFormat === "pdf"
                ? "Download PDF template"
                : "Download original template"
          : !canCheckOut
            ? "View price and licence"
            : checkout === "test"
              ? "Open test checkout"
              : "Go to checkout"}
        <span className="sr-only">
          {download ? " " : " for "}
          {item.title}
        </span>
      </PublicLink>
      {!download && paused && (
        <p className="mt-2 w-full text-sm text-muted-foreground">Purchases are paused.</p>
      )}
      {!download && signedOut && (
        <PublicLink
          href={templateSignInPath(item.slug)}
          className="mt-2 block w-full text-sm underline underline-offset-4"
        >
          Already own this edition? Sign in to download<span className="sr-only"> {item.title}</span>
        </PublicLink>
      )}
      {downloadError && (
        <p role="alert" className="mt-2 w-full text-xs text-destructive">
          {downloadError}
        </p>
      )}
    </div>
  );
}
