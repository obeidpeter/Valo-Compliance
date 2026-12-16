import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAuditHistoryQueryKey,
  getGetFinanceRefundsQueryKey,
  getGetStaffOperationsQueryKey,
  previewOwnerRefundPolicy,
  recordOwnerRefundPolicy,
  useListOwnerRefundPolicy,
  type OwnerRefundPolicyPreview,
  type OwnerRefundPolicyTerms,
} from "@workspace/api-client-react";
import { formatCount, formatDateTime, lagosClockTime } from "@/lib/format";
import { describeError } from "@/lib/describe-error";
import { ErrorState } from "./states";

const field = "field mt-1";
/** A box of a policy's words, which may be long: it scrolls, and takes the keyboard so that it can be scrolled. */
const wordsBox = "mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap rounded-lg border p-3 text-sm";

/** Whether a label could name a version: 2 to 63 small letters, digits, dots or hyphens, never the test policy's. */
export const refundPolicyLabelReady = (label: string) =>
  /^[a-z0-9][a-z0-9.-]{1,62}$/.test(label) && !label.startsWith("test-") && label !== "legacy-unconfirmed";

/** Whether the words are 20 to 20,000 characters long, counted as the server counts them. */
export const refundPolicyWordsReady = (words: string) => {
  const length = Array.from(words.trim()).length;
  return length >= 20 && length <= 20_000;
};

/**
 * Valo's refund policy on the owner's screen (docs/architecture/live-payments.md, slice 2c; PAY-008): the versions
 * recorded, each with its words, their checksum and where its approval is written, and a form for the next. The
 * words are the owner's to write. As for prices, the screen shows the exact terms and their checksum before
 * anything is recorded, and records only those terms.
 */
export function OwnerRefundPolicy() {
  const qc = useQueryClient();
  const result = useListOwnerRefundPolicy({ query: { retry: false } });
  const id = useId();
  const [version, setVersion] = useState("");
  const [words, setWords] = useState("");
  const [startsNow, setStartsNow] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [reference, setReference] = useState("");
  const [preview, setPreview] = useState<OwnerRefundPolicyPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Recording confirms only the terms previewed, so any change to them asks for a new preview.
  const edit =
    <T,>(set: (next: T) => void) =>
    (next: T) => {
      set(next);
      setPreview(null);
      setNotice("");
    };
  const terms = (): OwnerRefundPolicyTerms => ({
    version: version.trim(),
    words: words.trim(),
    from: startsNow ? "now" : lagosClockTime(startsAt),
  });
  async function act(run: () => Promise<void>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await run();
    } catch (e) {
      setError(describeError(e).message);
    } finally {
      setBusy(false);
    }
  }
  const review = () =>
    act(async () => {
      setPreview(await previewOwnerRefundPolicy(terms()));
    });
  const record = (shown: OwnerRefundPolicyPreview) =>
    act(async () => {
      // Exactly the terms previewed, which the checksum confirms.
      const saved = await recordOwnerRefundPolicy({
        ...shown.terms,
        reference: reference.trim(),
        confirm: shown.checksum,
      });
      setPreview(null);
      await result.refetch();
      void qc.invalidateQueries({ queryKey: getGetFinanceRefundsQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetAuditHistoryQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetStaffOperationsQueryKey() });
      setNotice(
        `Version ${saved.version} recorded, from ${formatDateTime(saved.from)}.` +
          (saved.closed.length
            ? ` ${saved.closed.map((closed) => `Version ${closed.version}`).join(" and ")} closes then.`
            : ""),
      );
    });
  const ready = refundPolicyLabelReady(version.trim()) && refundPolicyWordsReady(words);
  return (
    <section className="surface mt-8 p-5 sm:p-7" aria-labelledby="owner-refund-policy-heading">
      <h2 className="font-display text-2xl" id="owner-refund-policy-heading">
        Valo's refund policy
      </h2>
      <p className="mt-2 text-sm">
        Only you decide the words of Valo's refund policy. Once live payments are on, a customer asks for a
        refund under the version in effect, and finance approves one only under a version recorded here. A
        version starts when you say, closes the open version at that moment, and never changes afterwards.
        While you have recorded none, a live order's card says to contact support instead. A test order's
        refund is asked for under the test policy, which this does not change.
      </p>
      {result.isError ? (
        <ErrorState error={result.error} onRetry={() => result.refetch()} />
      ) : result.isPending ? (
        <p className="mt-4">Loading the refund policy…</p>
      ) : (
        <>
          {result.data.versions.length ? (
            <ul className="mt-4 space-y-3" aria-label="The versions of the refund policy, the newest first">
              {result.data.versions.map((recorded) => (
                <li key={recorded.policyId} className="rounded-lg border p-3 text-sm">
                  <p className="font-semibold">Version {recorded.version}</p>
                  <p className="mt-1">
                    From {formatDateTime(recorded.from)}
                    {recorded.to ? ` to ${formatDateTime(recorded.to)}` : ""}
                  </p>
                  <p className="mt-1">Approval: {recorded.approvalReference}</p>
                  <details className="mt-2">
                    <summary className="cursor-pointer">Read its words</summary>
                    <div
                      className={wordsBox}
                      tabIndex={0}
                      role="region"
                      aria-label={`The words of version ${recorded.version}`}
                    >
                      {recorded.words}
                    </div>
                    <p className="mt-1 break-all font-mono text-xs">SHA-256 {recorded.wordsSha256}</p>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm">You have recorded no version of the refund policy.</p>
          )}
          <h3 className="mt-6 font-display text-xl">Record a version</h3>
          <div className="mt-3 space-y-3">
            <div>
              <label className="block text-sm font-medium" htmlFor={id + "-version"}>
                Its label, such as refunds-2026-12
              </label>
              <input
                id={id + "-version"}
                className={field}
                value={version}
                maxLength={63}
                autoComplete="off"
                onChange={(e) => edit(setVersion)(e.target.value)}
                disabled={busy}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                2 to 63 small letters, digits, dots or hyphens. A label is used once, and never starts with
                test-.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium" htmlFor={id + "-words"}>
                The policy's words, as you approve them
              </label>
              <textarea
                id={id + "-words"}
                className={field}
                rows={10}
                value={words}
                onChange={(e) => edit(setWords)(e.target.value)}
                disabled={busy}
              />
              <p className="mt-1 text-xs text-muted-foreground">
                {formatCount(Array.from(words.trim()).length)} of 20 to 20,000 characters.
              </p>
            </div>
            <fieldset className="text-sm">
              <legend className="font-medium">When it starts</legend>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2">
                <input
                  type="radio"
                  className="h-4 w-4 shrink-0"
                  name="owner-refund-policy-start"
                  checked={startsNow}
                  onChange={() => edit(setStartsNow)(true)}
                  disabled={busy}
                />
                Now
              </label>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2">
                <input
                  type="radio"
                  className="h-4 w-4 shrink-0"
                  name="owner-refund-policy-start"
                  checked={!startsNow}
                  onChange={() => edit(setStartsNow)(false)}
                  disabled={busy}
                />
                At a time on the Lagos clock
              </label>
              {!startsNow && (
                <div className="mt-2">
                  <label className="block font-medium" htmlFor={id + "-start"}>
                    Start time, Lagos
                  </label>
                  <input
                    id={id + "-start"}
                    className={field}
                    type="datetime-local"
                    value={startsAt}
                    onChange={(e) => edit(setStartsAt)(e.target.value)}
                    disabled={busy}
                  />
                </div>
              )}
            </fieldset>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || !ready || (!startsNow && !lagosClockTime(startsAt))}
              onClick={() => void review()}
            >
              Preview the exact version
            </button>
          </div>
          {preview && (
            <div className="mt-5 space-y-3 rounded-lg border p-4" data-testid="owner-refund-policy-preview">
              <h4 className="font-semibold">The version you are recording</h4>
              <dl className="grid gap-2 text-sm">
                <div>
                  <dt className="font-semibold">Label</dt>
                  <dd>{preview.terms.version}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Starts</dt>
                  <dd>
                    {preview.terms.from === "now" ? "When you record it" : formatDateTime(preview.terms.from)}
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">Words</dt>
                  <dd>
                    <div
                      className={wordsBox}
                      tabIndex={0}
                      role="region"
                      aria-label="The words you are recording"
                    >
                      {preview.terms.words}
                    </div>
                  </dd>
                </div>
                <div>
                  <dt className="font-semibold">SHA-256 of the words</dt>
                  <dd className="break-all font-mono">{preview.wordsSha256}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Checksum of these terms</dt>
                  <dd className="break-all font-mono">{preview.checksum}</dd>
                </div>
              </dl>
              <div>
                <label className="block text-sm font-medium" htmlFor={id + "-reference"}>
                  Where your approval is written, such as a decision's reference
                </label>
                <input
                  id={id + "-reference"}
                  className={field}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  disabled={busy}
                />
              </div>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || reference.trim().length < 3}
                onClick={() => void record(preview)}
              >
                Record this version
              </button>
            </div>
          )}
        </>
      )}
      <p role="status" aria-live="polite" className={notice ? "mt-4 text-sm" : "sr-only"}>
        {notice}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
