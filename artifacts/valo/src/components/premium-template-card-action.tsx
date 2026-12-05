import type { PublicItem } from "@workspace/api-client-react";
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
}: {
  item: PremiumCard;
  owned: ReadonlySet<string>;
  checkout: "test" | "live" | "closed";
  className?: string;
}) {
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
      >
        {download
          ? item.downloadFormat === "docx"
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
    </div>
  );
}
