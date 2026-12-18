import { useRef, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import {
  cancelCommerceOrder,
  startCommerceCheckout,
  refreshCommerceOrder,
  getDownloadCommerceReceiptUrl,
  requestCommerceRefund,
  type CommerceOrder,
  type LiveRefundPolicy,
  type OwnedCheckoutDownload,
  type WorkspaceMessage,
} from "@workspace/api-client-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { PaymentConcerns } from "@/components/payment-concerns";
import { CustomerDisputeInformation, useDisputeDirty } from "@/components/dispute-workflows";
import { EditableCopyButton } from "@/components/purchase-owned-templates";
import { ClientValidationError, describeError } from "@/lib/describe-error";
import { downloadAuthenticatedFile } from "@/lib/download-file";
import { formatDateTime, formatNaira, formatPercent } from "@/lib/format";
import { koboToNaira } from "@/lib/naira-text";
import { basePath } from "@/lib/env";
import { messageLabel, messageMeaning } from "@/lib/message-words";
import { orderStatusLabel } from "@/lib/order-status-words";
import { safeExternalHref } from "@/lib/safe-href";

/** The test refund policy's version, under which a test order's refund is asked for. */
const TEST_REFUND_POLICY_VERSION = "test-refund-v1";

const REFUND_STATUS_LABELS: Record<string, string> = {
  requested: "Requested — awaiting finance review",
  approved: "Refund approved — awaiting Paystack",
  processing: "Processing with Paystack",
  processed: "Processed by Paystack",
  rejected: "Declined",
  declined: "Declined",
  failed: "Could not be completed",
  needs_reconciliation: "Under finance review",
};

function refundStatusLabel(status: string): string {
  return REFUND_STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

/** A template a bundle's order grants, with its download while the purchase holds it. */
export type BundleFile = {
  contentVersionId: string;
  title: string;
  download: OwnedCheckoutDownload | undefined;
};

/** What became of a message about an order, in the delivery log's own words. */
function MessageState({ label, message }: { label: string; message: WorkspaceMessage | null }) {
  return (
    <>
      {label}:{" "}
      {message
        ? `${messageLabel(message)}. ${messageMeaning(message)}`
        : "none. Valo emailed nothing about it."}
    </>
  );
}

export function OrderCard({
  order,
  download,
  bundleFiles,
  messages,
  test,
  livePolicy,
  paymentsOpen,
  changed,
}: {
  order: CommerceOrder;
  download: OwnedCheckoutDownload | undefined;
  /** For a bundle's order: each template it grants (docs/architecture/commercial-settings.md, slice 4c). */
  bundleFiles?: BundleFile[] | undefined;
  /**
   * The workspace's delivery log (docs/architecture/messages.md, slice 1b), once it has loaded. Without
   * it the card says nothing of this order's messages, rather than that there were none.
   */
  messages?: readonly WorkspaceMessage[] | undefined;
  /** Whether the order was made in Paystack's test mode, as every order is in development and staging. A launched
   * production's orders are live ones, and their card says nothing of a test (docs/architecture/live-payments.md). */
  test: boolean;
  /**
   * The version of Valo's refund policy in effect (docs/architecture/live-payments.md, slice 2c), under which a live
   * order's refund is asked for. Without one, a live order's card says where to go instead.
   */
  livePolicy?: LiveRefundPolicy | null | undefined;
  /**
   * Whether Paystack can be asked about a live order now: only while live payments are on (live payments, slice 3).
   * While they are not, a live order's card offers no payment page and no status check, and says why. A test order's
   * card offers both, and the server says what a test merchant needs.
   */
  paymentsOpen: boolean;
  changed: () => Promise<unknown>;
}) {
  const about = (kind: WorkspaceMessage["kind"], refundReference: string | null) =>
    messages?.find(
      (message) =>
        message.kind === kind && message.orderId === order.id && message.refundReference === refundReference,
    ) ?? null;
  const [busy, setBusy] = useState(false),
    [downloadingUrl, setDownloadingUrl] = useState<string | null>(null),
    [confirmCancel, setConfirmCancel] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState(""),
    [notice, setNotice] = useState<string | null>(null);
  // The version the customer accepted: acceptance is of the version shown, and a new one asks for it again.
  const [amount, setAmount] = useState(""),
    [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const refundKey = useRef<{ fingerprint: string; key: string } | null>(null);
  useDisputeDirty(Boolean(amount.trim() || reason.trim() || busy));
  // The policy a refund is asked for under: the test policy for a test order; for a live order, the version of
  // Valo's refund policy in effect, or none until one is recorded (docs/architecture/live-payments.md, slice 2c).
  const refundTerms = test
    ? { version: TEST_REFUND_POLICY_VERSION, words: order.refundPolicy }
    : (livePolicy ?? null);
  const policyAccepted = refundTerms !== null && acceptedVersion === refundTerms.version;
  // Whether Paystack can be asked about this order now (live payments, slice 3).
  const askable = paymentsOpen;
  function downloadOrderFile(url: string, fallback: string) {
    if (downloadingUrl) return;
    setError(null);
    setNotice(null);
    setDownloadingUrl(url);
    void downloadAuthenticatedFile(url, fallback).then((outcome) => {
      setDownloadingUrl(null);
      if (!outcome.ok) setError(outcome.message);
    });
  }
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await action();
      await changed();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      id={"order-" + order.id}
      className="scroll-mt-24 rounded-md border border-border bg-card p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0">
          <h3 className="font-display break-words text-2xl leading-tight">{order.title}</h3>
          <p className="mt-1 text-sm">{orderStatusLabel(order.status, test)}</p>
        </div>
        <p className="font-mono text-base font-medium tabular-nums">{formatNaira(order.amountKobo)}</p>
      </div>
      <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">Order reference</dt>
          <dd className="break-all font-mono">{order.reference}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Saved</dt>
          <dd>{formatDateTime(order.createdAt)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Last server verification</dt>
          <dd>{order.lastCheckedAt ? formatDateTime(order.lastCheckedAt) : "Not yet verified"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Tax treatment</dt>
          <dd>{order.taxTreatment}</dd>
        </div>
        {order.vat && (
          // The VAT the amount includes, as the order recorded it (docs/architecture/live-payments.md, slice 2b).
          <>
            <div>
              <dt className="text-muted-foreground">
                VAT included at {formatPercent(order.vat.basisPoints)}
              </dt>
              <dd data-testid="order-vat">{formatNaira(order.vat.vatKobo)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Amount without VAT</dt>
              <dd data-testid="order-without-vat">{formatNaira(order.vat.withoutVatKobo)}</dd>
            </div>
          </>
        )}
        <div>
          {/* The access rule this order recorded when it was made, and keeps (ADM-006). */}
          <dt className="text-muted-foreground">Later editions</dt>
          <dd data-testid="order-later-editions">
            {order.carriesToLaterEditions
              ? "Included at no further charge"
              : "Not included: this order covers the edition bought, while it stays released"}
          </dd>
        </div>
      </dl>
      {bundleFiles && (
        <div className="mt-4 text-sm">
          <h3 className="font-medium">Templates in this bundle</h3>
          <ul className="mt-2 space-y-2" aria-label={`Templates in ${order.title}`}>
            {bundleFiles.map((file) => (
              <li key={file.contentVersionId} className="flex flex-wrap items-center justify-between gap-2">
                <span>{file.title}</span>
                {order.status === "verified_success" &&
                  (file.download ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={basePath + file.download.downloadPath}
                        className="btn btn-secondary btn-sm"
                        aria-label={`Download ${file.title}`}
                        data-testid="bundle-template-download"
                        onClick={(e) => {
                          e.preventDefault();
                          downloadOrderFile(
                            basePath + file.download!.downloadPath,
                            file.download!.pdfDownloadPath ? "valo-template.docx" : "valo-template.pdf",
                          );
                        }}
                      >
                        <Download className="h-4 w-4" aria-hidden />{" "}
                        {file.download.pdfDownloadPath ? "Word" : "Download"}
                      </a>
                      {file.download.pdfDownloadPath && (
                        <a
                          href={basePath + file.download.pdfDownloadPath}
                          className="btn btn-ghost btn-sm"
                          aria-label={`Download PDF for ${file.title}`}
                          onClick={(e) => {
                            e.preventDefault();
                            downloadOrderFile(
                              basePath + file.download!.pdfDownloadPath!,
                              "valo-template.pdf",
                            );
                          }}
                        >
                          <Download className="h-4 w-4" aria-hidden /> PDF
                        </a>
                      )}
                      <EditableCopyButton file={file.download} size="sm" />
                    </div>
                  ) : (
                    <span className="text-muted-foreground">No longer available to download</span>
                  ))}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="my-4 text-sm">
        <summary className="cursor-pointer py-2 font-medium">
          Licence at purchase · {order.licenceVersion}
        </summary>
        <p className="whitespace-pre-wrap py-2">{order.licenceText}</p>
        {order.contentVersionId && (
          <p className="text-muted-foreground">
            Content version: <span className="break-all">{order.contentVersionId}</span>
          </p>
        )}
      </details>
      {order.disputeStatus && (
        <>
          <p className="my-3 text-sm" role="status">
            Provider dispute observation: {order.disputeStatus}. This label does not establish a final bank
            outcome or automatically restore held access. Saved drafts and previously downloaded files are not
            deleted.
          </p>
          <CustomerDisputeInformation orderId={order.id} test={test} />
        </>
      )}
      {order.status === "verified_success" && !bundleFiles && !download && (
        <p className="my-3 text-sm text-muted-foreground" data-testid="order-download-unavailable">
          This edition is no longer available to download. Your saved receipt stays here.
        </p>
      )}
      {order.status === "verified_success" && download?.carried && (
        // A purchase carries to the template's new edition (docs/architecture/editions.md).
        <p className="my-3 text-sm text-muted-foreground" data-testid="order-download-carried">
          You bought version {download.carried.boughtVersion}. Version {download.carried.version} is yours at
          no further charge, and the download below is that version.
        </p>
      )}
      {!askable && ["created", "pending"].includes(order.status) && (
        <p className="my-3 text-sm text-muted-foreground" data-testid="order-payments-closed">
          Payments are not open at the moment, so this order cannot be paid, or its payment checked, now. It
          stays in your purchases.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {download && order.status === "verified_success" && (
          <>
            <a
              href={basePath + download.downloadPath}
              className="btn btn-primary"
              aria-busy={downloadingUrl === basePath + download.downloadPath || undefined}
              aria-label={`Download ${download.pdfDownloadPath ? "Word template" : "original template"} for ${order.title}`}
              data-testid="order-template-download"
              onClick={(e) => {
                e.preventDefault();
                downloadOrderFile(basePath + download.downloadPath, "valo-template.docx");
              }}
            >
              {downloadingUrl === basePath + download.downloadPath ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Download className="h-4 w-4" aria-hidden />
              )}{" "}
              {downloadingUrl === basePath + download.downloadPath
                ? "Downloading…"
                : download.pdfDownloadPath
                  ? "Download Word template"
                  : "Download original template"}
            </a>
            {download.pdfDownloadPath && (
              <a
                href={basePath + download.pdfDownloadPath}
                className="btn btn-secondary"
                aria-busy={downloadingUrl === basePath + download.pdfDownloadPath || undefined}
                aria-label={`Download PDF for ${order.title}`}
                data-testid="order-template-download-pdf"
                onClick={(e) => {
                  e.preventDefault();
                  downloadOrderFile(basePath + download.pdfDownloadPath!, "valo-template.pdf");
                }}
              >
                {downloadingUrl === basePath + download.pdfDownloadPath ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Download className="h-4 w-4" aria-hidden />
                )}{" "}
                {downloadingUrl === basePath + download.pdfDownloadPath ? "Downloading…" : "Download PDF"}
              </a>
            )}
            <EditableCopyButton file={download} />
          </>
        )}
        {!download && askable && ["created", "pending"].includes(order.status) && (
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const result = await startCommerceCheckout(order.id, {});
                const safeUrl = safeExternalHref(result.url);
                if (!safeUrl || new URL(safeUrl).hostname !== "checkout.paystack.com") {
                  throw new ClientValidationError(
                    "The payment checkout link could not be verified. Refresh and try again.",
                  );
                }
                window.location.assign(safeUrl);
              })
            }
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {test ? "Continue hosted test checkout" : "Continue to Paystack's checkout"}
          </button>
        )}
        {askable && !["verified_success", "reversed"].includes(order.status) && (
          <button
            className="btn btn-secondary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await refreshCommerceOrder(order.id, {});
                setNotice(
                  "Status checked with Paystack. A browser return URL is never treated as proof of payment.",
                );
              })
            }
          >
            Check payment status
          </button>
        )}
        {order.status === "created" && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            data-testid={"button-cancel-order-" + order.id}
            onClick={() => setConfirmCancel(true)}
          >
            Cancel saved order
          </button>
        )}
        {order.receiptReference && (
          // PAY-009: the receipt as a file, made from the order's record each time it is asked for. Its
          // words are short enough to stay on one line of a 320-pixel screen.
          <a
            href={basePath + getDownloadCommerceReceiptUrl(order.id)}
            className="btn btn-secondary"
            aria-busy={downloadingUrl === basePath + getDownloadCommerceReceiptUrl(order.id) || undefined}
            aria-label={`Download ${test ? "test receipt" : "receipt"} (PDF) for order ${order.reference}`}
            data-testid="order-receipt-download"
            onClick={(e) => {
              e.preventDefault();
              downloadOrderFile(
                basePath + getDownloadCommerceReceiptUrl(order.id),
                `valo-receipt-${order.reference}.pdf`,
              );
            }}
          >
            {downloadingUrl === basePath + getDownloadCommerceReceiptUrl(order.id) ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Download className="h-4 w-4" aria-hidden />
            )}{" "}
            {downloadingUrl === basePath + getDownloadCommerceReceiptUrl(order.id)
              ? "Downloading…"
              : test
                ? "Test receipt (PDF)"
                : "Receipt (PDF)"}
          </a>
        )}
      </div>
      {order.receiptReference && (
        <p className="mt-3 text-sm text-muted-foreground" data-testid="order-receipt-note">
          {test
            ? "This is Valo's receipt for a test purchase. It is not a live payment, a business invoice, a government receipt or an official tax invoice."
            : "This is Valo's receipt for this purchase. It is not a business invoice, a government receipt or an official tax invoice."}
          {messages && (
            <>
              {" "}
              <span data-testid="order-receipt-message">
                <MessageState label="Receipt email" message={about("purchase_receipt", null)} />
              </span>
            </>
          )}
        </p>
      )}
      {!!order.refunds?.length && (
        <section className="mt-6 border-t pt-4" aria-label={`Refund history for ${order.reference}`}>
          <h3 className="font-semibold">Refund history</h3>
          <p className="my-2 text-sm">
            Confirmed processed: {formatNaira(order.refundedKobo)}. A provider-processed refund is not
            confirmation that your bank has credited your account.
          </p>
          <ul className="space-y-3">
            {order.refunds.map((r) => (
              <li key={r.id} className="rounded-xl border p-3 text-sm">
                <p>
                  {r.amountKobo === null ? "Amount not confirmed" : formatNaira(r.amountKobo)} ·{" "}
                  {refundStatusLabel(r.status)}
                </p>
                <p className="break-all text-xs text-muted-foreground">{r.reference}</p>
                <p className="my-1 whitespace-pre-wrap">{r.reason}</p>
                {r.decisionReason && <p>Finance decision: {r.decisionReason}</p>}
                <p>
                  Saved {formatDateTime(r.createdAt)} · Provider checked{" "}
                  {r.checkedAt ? formatDateTime(r.checkedAt) : "not yet"}
                </p>
                {r.failure && (
                  <p role="status">
                    Reconciliation: {r.failure.replaceAll("_", " ").toLowerCase()}. The request has not been
                    treated as a new payment.
                  </p>
                )}
                {messages && r.status === "processed" && (
                  <p className="text-muted-foreground" data-testid="refund-notice-message">
                    <MessageState
                      label="Refund notice email"
                      message={about("refund_processed", r.reference)}
                    />
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {/* A live order's refund waits for Valo's own refund policy (live payments, slice 2): its card says where to go. */}
      {!refundTerms && order.status === "verified_success" && order.refundableKobo > 0 && (
        <p className="mt-6 border-t pt-4 text-sm" data-testid="order-refund-wait">
          {order.refundPolicy}
        </p>
      )}
      {refundTerms && order.status === "verified_success" && order.refundableKobo > 0 && (
        <details className="mt-6 border-t pt-4">
          <summary className="cursor-pointer py-1 text-sm font-medium">Request a refund</summary>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => {
                const cleanedAmount = amount
                  .trim()
                  .replace(/^(?:₦|ngn)\s*/i, "")
                  .replace(/[\s,]+/g, "");
                const match = /^(0|[1-9][0-9]{0,7})(?:\.([0-9]{1,2}))?$/.exec(cleanedAmount);
                if (!match)
                  throw new ClientValidationError(
                    "Enter a positive NGN amount with at most two decimal places.",
                  );
                const kobo = BigInt(match[1]!) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
                if (kobo <= 0n || kobo > BigInt(order.refundableKobo))
                  throw new ClientValidationError(
                    "The amount must fit within the available refundable balance.",
                  );
                // A request is these details under this version: another version is another request.
                const fingerprint = JSON.stringify([reason, String(kobo), refundTerms.version]);
                if (refundKey.current?.fingerprint !== fingerprint)
                  refundKey.current = { fingerprint, key: crypto.randomUUID() };
                try {
                  await requestCommerceRefund(order.id, {
                    reason,
                    amountKobo: Number(kobo),
                    requestKey: refundKey.current!.key,
                    acceptedPolicyVersion: refundTerms.version,
                  });
                } catch (e) {
                  // A request refused because the policy changed is answered by the version now in effect: the card
                  // reads it, and asks for it to be accepted before the next request.
                  await changed().catch(() => {
                    // Preserve the original refund error if refreshing order state also fails.
                  });
                  throw e;
                }
                setReason("");
                setAmount("");
                setAcceptedVersion(null);
                refundKey.current = null;
                setNotice(
                  "Refund request saved for finance review. No refund has been completed and your drafts remain unchanged.",
                );
              });
            }}
          >
            <label className="block text-sm font-medium" htmlFor={`refund-amount-${order.id}`}>
              Refund amount in NGN
            </label>
            <div className="my-2 flex flex-wrap items-center gap-2">
              <input
                id={`refund-amount-${order.id}`}
                inputMode="decimal"
                className="field min-w-0 flex-1"
                maxLength={12}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm shrink-0"
                disabled={busy}
                onClick={() => setAmount(koboToNaira(String(order.refundableKobo)))}
              >
                Fill full amount
              </button>
            </div>
            <p className="mb-3 text-sm text-muted-foreground">
              Available to refund: {formatNaira(order.refundableKobo)}. Pending refund requests reduce this
              amount.
            </p>
            <label className="block text-sm font-medium" htmlFor={`refund-${order.id}`}>
              Reason for refund request
            </label>
            <textarea
              className="field my-2 w-full"
              id={`refund-${order.id}`}
              minLength={10}
              maxLength={1500}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {test ? (
              <p className="my-3 text-sm">{refundTerms.words}</p>
            ) : (
              <>
                <h3 className="mt-3 text-sm font-medium" id={`refund-policy-${order.id}`}>
                  Valo's refund policy, version {refundTerms.version}
                </h3>
                {/* The words may be long: the box scrolls, and takes the keyboard so that it can be scrolled. */}
                <div
                  className="my-2 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm"
                  tabIndex={0}
                  role="region"
                  aria-labelledby={`refund-policy-${order.id}`}
                  data-testid="order-refund-policy"
                >
                  {refundTerms.words}
                </div>
              </>
            )}
            <label className="my-3 flex min-h-11 items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0"
                required
                checked={policyAccepted}
                onChange={(e) => setAcceptedVersion(e.target.checked ? refundTerms.version : null)}
              />
              {test
                ? "I accept this test-only refund policy for this request."
                : `I accept Valo's refund policy, version ${refundTerms.version}, for this request.`}
            </label>
            <button className="btn btn-secondary" disabled={busy || !policyAccepted}>
              Request refund review
            </button>
          </form>
        </details>
      )}
      {busy && (
        <p className="mt-3 text-sm" role="status">
          Checking your request…
        </p>
      )}
      {error && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="mt-3 text-sm" role="status">
          {notice}
        </p>
      )}
      <PaymentConcerns orderId={order.id} orderReference={order.reference} test={test} collapsible />
      <ConfirmDialog
        open={confirmCancel}
        title="Cancel this unpaid saved order?"
        keep="Keep order"
        confirm="Cancel order"
        destructive
        busy={busy}
        onKeep={() => setConfirmCancel(false)}
        onConfirm={() => {
          setConfirmCancel(false);
          void run(async () => {
            await cancelCommerceOrder(order.id, {});
            setNotice("Unpaid saved order cancelled. You can now choose another template or bundle.");
          });
        }}
      >
        This cancels your unpaid order {order.reference}. No payment has been taken, and you can choose
        another template or bundle afterward.
      </ConfirmDialog>
    </article>
  );
}
