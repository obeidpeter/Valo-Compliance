import { useState } from "react";
import { FinancePaymentConcerns } from "@/components/payment-concerns";
import { FinancePaymentChecks } from "@/components/payment-checks";
import { FinancePaymentEvents } from "@/components/payment-events";
import { FinanceDisputeCard, FinanceDisputeLink, DisputeFormsBoundary } from "@/components/dispute-workflows";
import {
  useGetFinanceRefunds,
  decideFinanceRefund,
  reconcileFinanceRefund,
  type LiveRefundPolicy,
  type RefundRecord,
} from "@workspace/api-client-react";
import { ErrorState, Skel } from "@/components/states";
import { describeError } from "@/lib/describe-error";
import { formatDateTime, formatNaira } from "@/lib/format";
import { launchedSite } from "@/lib/launch";
import { siteOrdersInTestMode } from "@/lib/order-status-words";
function RefundCard({ row, refresh }: { row: RefundRecord; refresh: () => Promise<unknown> }) {
  const [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null),
    [notice, setNotice] = useState("");
  async function run(action: () => Promise<unknown>, successMessage: string) {
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await action();
      setReason("");
      await refresh();
      setNotice(successMessage);
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="rounded-xl border bg-card p-4">
      <h3 className="break-all font-semibold">{row.reference}</h3>
      <p className="my-2 text-sm">
        {row.amountKobo === null ? "Legacy amount unconfirmed" : formatNaira(row.amountKobo)} ·{" "}
        {row.status.replaceAll("_", " ")}
      </p>
      <p className="whitespace-pre-wrap text-sm">{row.reason}</p>
      <p className="my-2 text-xs text-muted-foreground">
        Revision {row.version} · Attempts {row.attempts}/5 · Checked{" "}
        {row.checkedAt ? formatDateTime(row.checkedAt) : "not yet"}
      </p>
      {/* The policy the customer accepted, which an approval is made under (docs/architecture/live-payments.md, slice 2c). */}
      <p className="my-2 text-xs text-muted-foreground">Asked for under policy version {row.policyVersion}</p>
      {row.decisionReason && <p className="my-2 text-sm">Decision reason: {row.decisionReason}</p>}
      {row.failure && (
        <p className="my-2 text-sm" role="status">
          {row.failure.replaceAll("_", " ")}. Funds remain reserved unless verified failed or rejected.
        </p>
      )}
      {row.status === "needs_attention" && (
        <p className="my-2 text-sm">
          The provider needs secure customer account handling. Use the authorised Paystack merchant workflow;
          do not put bank details or identity documents in these notes. No bank credit is assumed.
        </p>
      )}
      {row.status === "requested" && (
        <form onSubmit={(e) => e.preventDefault()}>
          <label className="block text-sm font-medium" htmlFor={`decision-${row.id}`}>
            Reason shared with the customer
          </label>
          <textarea
            id={`decision-${row.id}`}
            className="field my-2 w-full"
            required
            minLength={10}
            maxLength={1500}
            aria-describedby={`decision-hint-${row.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <p id={`decision-hint-${row.id}`} className="mb-3 text-xs text-muted-foreground">
            At least 10 characters ({reason.trim().length}/10 min).
          </p>
          <div className="flex flex-wrap gap-2">
            {(["approve", "reject"] as const).map((decision) => (
              <button
                type="button"
                key={decision}
                className="btn btn-secondary"
                disabled={busy || reason.trim().length < 10}
                onClick={() =>
                  void run(
                    () => decideFinanceRefund(row.id, { decision, reason, expectedVersion: row.version }),
                    decision === "approve" ? "Refund authorization recorded." : "Refund request rejected.",
                  )
                }
              >
                {decision === "approve"
                  ? siteOrdersInTestMode(launchedSite())
                    ? "Authorize test refund"
                    : "Authorize refund"
                  : "Reject request"}
              </button>
            ))}
          </div>
        </form>
      )}
      {!["requested", "rejected"].includes(row.status) && (
        <button
          type="button"
          className="btn btn-secondary mt-3"
          disabled={busy}
          onClick={() =>
            void run(() => reconcileFinanceRefund(row.id, {}), "Refund status re-checked with provider.")
          }
        >
          Reconcile original refund reference
        </button>
      )}
      <p className={busy || notice ? "mt-2 text-sm" : "sr-only"} role="status" aria-live="polite">
        {busy ? "Saving or checking…" : notice}
      </p>
      {error && (
        <p className="mt-2 text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}
/**
 * The policy refunds are asked for under, as finance reads it (docs/architecture/live-payments.md, slice 2c): the test
 * policy where test payments are taken; in a launched production, the version of Valo's refund policy in effect, or
 * that none is yet.
 */
export function FinanceRefundTerms({
  test,
  testPolicy,
  live,
}: {
  test: boolean;
  testPolicy: string | undefined;
  live: LiveRefundPolicy | null;
}) {
  return (
    <>
      {test ? (
        <p className="my-3 text-sm">{testPolicy}</p>
      ) : live ? (
        <>
          <h3 className="mt-3 text-sm font-semibold" id="finance-refund-policy-heading">
            Valo's refund policy in effect: version {live.version}
          </h3>
          <div
            className="my-2 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm"
            tabIndex={0}
            role="region"
            aria-labelledby="finance-refund-policy-heading"
            data-testid="finance-refund-policy"
          >
            {live.words}
          </div>
          <p className="mb-4 text-sm text-muted-foreground">
            A live refund is approved only under a version of Valo's refund policy that the owner recorded.
          </p>
        </>
      ) : (
        <p className="my-3 text-sm" data-testid="finance-refund-policy-none">
          No version of Valo's refund policy is in effect, so customers cannot ask for a live refund here yet.
        </p>
      )}
      <p className="mb-4 text-sm text-muted-foreground">
        Every decision requires an active finance role and fresh managed MFA. Authorization is not completion.
        No customer draft bodies are shown.
      </p>
      {test && (
        <p className="mb-4 text-sm text-muted-foreground">
          This development queue can include controlled scenario fixtures. Those records are not evidence of
          Paystack execution or real bank credits.
        </p>
      )}
    </>
  );
}
export function FinanceRefunds() {
  return (
    <DisputeFormsBoundary>
      <FinanceRefundsContent />
    </DisputeFormsBoundary>
  );
}
function FinanceRefundsContent() {
  const q = useGetFinanceRefunds({
    query: {
      refetchInterval: (query) => (query.state.status === "error" ? false : 30000),
      refetchOnWindowFocus: true,
    },
  });
  // Where test payments are taken, refunds are asked for under the test policy; a launched production's under the
  // version of Valo's refund policy in effect (docs/architecture/live-payments.md, slice 2c).
  const test = siteOrdersInTestMode(launchedSite());
  const live = q.data?.liveRefundPolicy ?? null;
  const [linkedId, setLinkedId] = useState<string | null>(null);
  if (q.isLoading) return <Skel className="mt-6 h-40" />;
  if (q.isError && (!q.data || [401, 403].includes(describeError(q.error).status ?? 0)))
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  return (
    <section className="mt-6" aria-labelledby="finance-refunds-heading">
      <h2 id="finance-refunds-heading" className="font-display text-2xl">
        Refund decisions and reconciliation
      </h2>
      <FinanceRefundTerms test={test} testPolicy={q.data?.policy} live={live} />
      {!q.data?.refunds.length ? (
        <p className="my-4 text-sm">No refund requests.</p>
      ) : (
        <div className="space-y-4">
          {q.data.refunds.map((row) => (
            <RefundCard key={row.id} row={row} refresh={() => q.refetch()} />
          ))}
        </div>
      )}
      <FinancePaymentConcerns />
      <FinancePaymentChecks />
      <FinancePaymentEvents />
      <h3 className="my-4 font-semibold">Provider dispute observations</h3>
      <FinanceDisputeLink
        onLinked={async (id) => {
          setLinkedId(id);
          await q.refetch();
        }}
      />
      {!q.data?.disputes.length ? (
        <p className="text-sm">
          No verified dispute observations. This is not a guarantee that no bank dispute exists.
        </p>
      ) : (
        <div className="space-y-3">
          {q.data.disputes.map((d) =>
            typeof d.id === "string" ? <FinanceDisputeCard key={d.id} id={d.id} /> : null,
          )}
        </div>
      )}
      {linkedId && !q.data?.disputes.some((d) => d.id === linkedId) && <FinanceDisputeCard id={linkedId} />}
    </section>
  );
}
