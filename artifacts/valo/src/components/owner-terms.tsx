import { useState, type ReactNode } from "react";
import { formatDateTime } from "@/lib/format";
import { describeError } from "@/lib/describe-error";

const field = "field mt-1";

/**
 * What the owner's four terms screens share (owner-prices.tsx, owner-bundles.tsx and owner-settings.tsx,
 * docs/architecture/commercial-settings.md; owner-refund-policy.tsx, docs/architecture/live-payments.md,
 * slice 2c): when the terms start, where the owner's approval is written, the preview, and what the last
 * request did. `edit` wraps a setter of the terms, so that any change to them discards the preview and the
 * last notice. `act` runs one request, keeps `busy` set until it ends and shows its error; the screens
 * disable their controls while `busy` is set, so only one request runs at a time.
 */
export function useOwnerTerms<Preview>() {
  const [startsNow, setStartsNow] = useState(true);
  const [startsAt, setStartsAt] = useState("");
  const [reference, setReference] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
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
  return {
    startsNow,
    setStartsNow,
    startsAt,
    setStartsAt,
    reference,
    setReference,
    preview,
    setPreview,
    busy,
    notice,
    setNotice,
    error,
    edit,
    act,
  };
}

/** When the terms start: now, or at a time on the Lagos clock. `name` is the screen's own radio group. */
export function StartFields({
  id,
  name,
  startsNow,
  onStartsNow,
  startsAt,
  onStartsAt,
  busy,
}: {
  id: string;
  name: string;
  startsNow: boolean;
  onStartsNow: (now: boolean) => void;
  startsAt: string;
  onStartsAt: (at: string) => void;
  busy: boolean;
}) {
  return (
    <fieldset className="text-sm">
      <legend className="font-medium">When it starts</legend>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2">
        <input
          type="radio"
          className="h-4 w-4 shrink-0"
          name={name}
          checked={startsNow}
          onChange={() => onStartsNow(true)}
          disabled={busy}
        />
        Now
      </label>
      <label className="flex min-h-11 cursor-pointer items-center gap-2.5 py-2">
        <input
          type="radio"
          className="h-4 w-4 shrink-0"
          name={name}
          checked={!startsNow}
          onChange={() => onStartsNow(false)}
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
            onChange={(e) => onStartsAt(e.target.value)}
            disabled={busy}
          />
        </div>
      )}
    </fieldset>
  );
}

/**
 * A premium template's or a bundle's amount, licence, tax treatment and VAT, as the owner types them.
 * `licenceVersionLabel` names the licence version with the screen's own example.
 */
export function PremiumTermsFields({
  id,
  licenceVersionLabel,
  amount,
  onAmount,
  licenceVersion,
  onLicenceVersion,
  licenceText,
  onLicenceText,
  taxTreatment,
  onTaxTreatment,
  vat,
  onVat,
  busy,
}: {
  id: string;
  licenceVersionLabel: string;
  amount: string;
  onAmount: (amount: string) => void;
  licenceVersion: string;
  onLicenceVersion: (licenceVersion: string) => void;
  licenceText: string;
  onLicenceText: (licenceText: string) => void;
  taxTreatment: string;
  onTaxTreatment: (taxTreatment: string) => void;
  vat: string;
  onVat: (vat: string) => void;
  busy: boolean;
}) {
  return (
    <>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-amount"}>
          Amount in naira, such as 1500 or 1500.00
        </label>
        <input
          id={id + "-amount"}
          className={field}
          inputMode="decimal"
          value={amount}
          onChange={(e) => onAmount(e.target.value)}
          disabled={busy}
        />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-licence-version"}>
          {licenceVersionLabel}
        </label>
        <input
          id={id + "-licence-version"}
          className={field}
          value={licenceVersion}
          onChange={(e) => onLicenceVersion(e.target.value)}
          disabled={busy}
        />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-licence-text"}>
          Licence text
        </label>
        <textarea
          id={id + "-licence-text"}
          className={field}
          rows={6}
          value={licenceText}
          onChange={(e) => onLicenceText(e.target.value)}
          disabled={busy}
        />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-tax"}>
          Tax treatment, on one line
        </label>
        <input
          id={id + "-tax"}
          className={field}
          value={taxTreatment}
          onChange={(e) => onTaxTreatment(e.target.value)}
          disabled={busy}
        />
      </div>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-vat"}>
          VAT the amount includes, as a percentage: 0 if none, such as 7.5
        </label>
        <input
          id={id + "-vat"}
          className={field}
          inputMode="decimal"
          value={vat}
          onChange={(e) => onVat(e.target.value)}
          disabled={busy}
        />
      </div>
    </>
  );
}

/** The preview's row that says when the terms start. */
export function StartsRow({ preview }: { preview: { terms: { from: string } } }) {
  return (
    <div>
      <dt className="font-semibold">Starts</dt>
      <dd>{preview.terms.from === "now" ? "When you record it" : formatDateTime(preview.terms.from)}</dd>
    </div>
  );
}

/** The preview's row with the checksum that recording confirms. */
export function ChecksumRow({ preview }: { preview: { checksum: string } }) {
  return (
    <div>
      <dt className="font-semibold">Checksum of these terms</dt>
      <dd className="break-all font-mono">{preview.checksum}</dd>
    </div>
  );
}

/**
 * Where the owner's approval is written, and the button that records the previewed terms with it. The
 * reference is not one of the terms, so typing it keeps the preview.
 */
export function RecordWithReference({
  id,
  reference,
  onReference,
  busy,
  onRecord,
  children,
}: {
  id: string;
  reference: string;
  onReference: (reference: string) => void;
  busy: boolean;
  onRecord: () => void;
  children: ReactNode;
}) {
  return (
    <>
      <div>
        <label className="block text-sm font-medium" htmlFor={id + "-reference"}>
          Where your approval is written, such as a decision's reference
        </label>
        <input
          id={id + "-reference"}
          className={field}
          value={reference}
          onChange={(e) => onReference(e.target.value)}
          disabled={busy}
        />
      </div>
      <button
        type="button"
        className="btn btn-primary"
        disabled={busy || reference.trim().length < 3}
        onClick={onRecord}
      >
        {children}
      </button>
    </>
  );
}

/** What the last request did: its notice, read out politely, or its error, read out at once. */
export function TermsOutcome({ notice, error }: { notice: string; error: string }) {
  return (
    <>
      <p role="status" aria-live="polite" className={notice ? "mt-4 text-sm" : "sr-only"}>
        {notice}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-sm text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
