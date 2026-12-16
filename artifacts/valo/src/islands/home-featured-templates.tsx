"use client";

import { useState } from "react";
import { FileText, LockKeyhole } from "lucide-react";
import type { BuildStatus, PublicItem } from "@workspace/api-client-react";
import { PublicLink as Link } from "@/components/public-link";
import { PremiumTemplateCardAction } from "@/components/premium-template-card-action";
import { useIdentity } from "@/islands/identity-store";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { basePath } from "@/lib/env";
import { formatNaira } from "@/lib/format";
import { templateMode } from "@/lib/library-filters";
import { templateDownloadSignInPath } from "@/lib/template-download";
import { useOwnedTemplateEditions } from "@/lib/use-owned-template-editions";
import styles from "@/public-screens/home-sections.module.css";

export type FeaturedTemplate = {
  item: PublicItem;
  preview?: string | undefined;
  licenceVersion?: string | undefined;
  industryLabel?: string | null | undefined;
};

export function FeaturedTemplateCards({
  items,
  initialStatus,
}: {
  items: FeaturedTemplate[];
  initialStatus?: BuildStatus | undefined;
}) {
  const identity = useIdentity();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const owned = useOwnedTemplateEditions(
    identity,
    items.some(({ item }) => item.access === "premium"),
    initialStatus,
  );
  const checkout =
    owned.checking || owned.failed || identity.status === "unknown" ? "closed" : owned.checkout;
  return (
    <>
      {owned.checking && <p role="status">Checking your template access…</p>}
      {owned.failed && (
        <p role="alert">
          Your access could not be checked.{" "}
          <button className="btn btn-ghost btn-sm" type="button" onClick={owned.retry}>
            Retry access check
          </button>
        </p>
      )}
      {owned.statusFailed && (
        <p role="alert">
          Purchase availability could not be checked.{" "}
          <button type="button" className="btn btn-secondary btn-sm" onClick={owned.retryStatus}>
            Retry
          </button>
        </p>
      )}
      <ul className={styles.templateGrid}>
        {items.map(({ item, preview, licenceVersion, industryLabel }) => {
          const detail = "/library/" + encodeURIComponent(item.slug);
          return (
            <li
              key={item.id}
              className={styles.template}
              data-testid={"home-template-" + item.templateNumber}
            >
              <div className={styles.templateBody}>
                <div className={styles.cardTop}>
                  {item.category && <span className={styles.category}>{item.category}</span>}
                  {item.access && (
                    <span className={item.access === "premium" ? styles.premiumBadge : styles.freeBadge}>
                      {item.access === "premium" ? (
                        <>
                          <LockKeyhole aria-hidden="true" /> Premium
                        </>
                      ) : (
                        "Free"
                      )}
                    </span>
                  )}
                </div>
                <h3>
                  <Link href={detail}>{item.title}</Link>
                </h3>
                <p>{item.summary}</p>
                {preview && <blockquote className={styles.excerpt}>{preview}</blockquote>}
              </div>
              <div className={styles.cardFoot}>
                <div className={styles.metadata}>
                  {industryLabel && <span>{industryLabel}</span>}
                  {item.access && <span>{templateMode(item)}</span>}
                  {item.downloadFormat && (
                    <span>
                      <FileText aria-hidden="true" /> {item.downloadFormat.toUpperCase()}
                    </span>
                  )}
                </div>
                {item.access === "premium" && item.amountKobo !== undefined && (
                  <p className={styles.amount}>
                    {formatNaira(item.amountKobo)} <small>one-time</small>
                    {licenceVersion && (
                      <Link href={detail + "#licence-heading"}>Licence {licenceVersion}</Link>
                    )}
                  </p>
                )}
                {item.access === "premium" && (
                  <PremiumTemplateCardAction
                    item={item}
                    signedOut={identity.status === "signed-out"}
                    paused={
                      owned.statusReady && !owned.failed && !owned.checking && owned.checkout === "closed"
                    }
                    owned={owned.editions}
                    checkout={checkout}
                    className="flex flex-wrap"
                  />
                )}
                {item.access === "free" && item.freeDownloadPath && (
                  <Link
                    href={
                      identity.status === "signed-in"
                        ? item.freeDownloadPath
                        : templateDownloadSignInPath(item.id, item.slug)
                    }
                    className="btn btn-primary btn-sm"
                    data-testid="home-free-download"
                    onClick={
                      identity.status === "signed-in"
                        ? async (event) => {
                            if (
                              event.metaKey ||
                              event.ctrlKey ||
                              event.shiftKey ||
                              event.altKey ||
                              event.button !== 0
                            )
                              return;
                            event.preventDefault();
                            if (downloadingId === item.id) return;
                            setDownloadError(null);
                            setDownloadingId(item.id);
                            try {
                              const ext = item.downloadFormat === "pdf" ? "pdf" : "docx";
                              const outcome = await downloadAuthenticatedFile(
                                basePath + item.freeDownloadPath!,
                                `${item.slug || "template"}.${ext}`,
                              );
                              if (!outcome.ok) setDownloadError(outcome.message);
                            } finally {
                              setDownloadingId(null);
                            }
                          }
                        : undefined
                    }
                  >
                    {identity.status === "signed-in"
                      ? downloadingId === item.id
                        ? "Downloading…"
                        : "Download"
                      : "Sign in to download"}
                    {downloadingId !== item.id &&
                      item.downloadFormat &&
                      (item.downloadFormat === "docx" ? " Word" : " PDF")}
                    <span className="sr-only"> {item.title}</span>
                  </Link>
                )}
                {(!item.access ||
                  (item.access === "free" && !item.freeDownloadPath) ||
                  (item.access === "premium" && !item.priceId && !owned.editions.has(item.id))) && (
                  <Link href={detail} className={styles.textLink}>
                    View template <span className="sr-only">{item.title}</span>
                  </Link>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {downloadError && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {downloadError}
        </p>
      )}
    </>
  );
}
