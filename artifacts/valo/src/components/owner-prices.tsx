import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetAuditHistoryQueryKey,
  getGetStaffOperationsQueryKey,
  getListOwnerBundlesQueryKey,
  previewOwnerPrice,
  recordOwnerPrice,
  useListOwnerPrices,
  type OwnerPricePreview,
  type OwnerPriceTerms,
} from "@workspace/api-client-react";
import { formatDateTime, formatNaira, formatPercent, lagosClockTime } from "@/lib/format";
import { ErrorState } from "./states";
import {
  ChecksumRow,
  PremiumTermsFields,
  RecordWithReference,
  StartFields,
  StartsRow,
  TermsOutcome,
  useOwnerTerms,
} from "./owner-terms";
import { launchedSite } from "@/lib/launch";
import { siteOrdersInTestMode } from "@/lib/order-status-words";

const field = "field mt-1";

/**
 * The owner's price screen (docs/architecture/commercial-settings.md, slice 1; ADM-006). Only the
 * development owner decides a premium template's price, licence and tax treatment: the screen shows
 * the exact terms and their checksum before anything is recorded, and records only those terms.
 */
export function OwnerPrices() {
  const qc = useQueryClient();
  const result = useListOwnerPrices({ query: { retry: false } });
  const id = useId();
  const [edition, setEdition] = useState("");
  const [amount, setAmount] = useState("");
  const [licenceVersion, setLicenceVersion] = useState("");
  const [licenceText, setLicenceText] = useState("");
  const [taxTreatment, setTaxTreatment] = useState("");
  const [vat, setVat] = useState("");
  const [carries, setCarries] = useState(false);
  const {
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
  } = useOwnerTerms<OwnerPricePreview>();
  const terms = (): OwnerPriceTerms => ({
    edition,
    amount: amount.trim(),
    licenceVersion: licenceVersion.trim(),
    licenceText: licenceText.trim(),
    taxTreatment: taxTreatment.trim(),
    vat: vat.trim(),
    from: startsNow ? "now" : lagosClockTime(startsAt),
    carries,
  });
  const review = () =>
    act(async () => {
      setPreview(await previewOwnerPrice(terms()));
    });
  const record = (shown: OwnerPricePreview) =>
    act(async () => {
      const saved = await recordOwnerPrice({
        ...terms(),
        reference: reference.trim(),
        confirm: shown.checksum,
      });
      setPreview(null);
      await result.refetch();
      void qc.invalidateQueries({ queryKey: getListOwnerBundlesQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetAuditHistoryQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetStaffOperationsQueryKey() });
      setNotice(
        `Price recorded: ${formatNaira(saved.amountKobo)} for ${saved.title}, from ${formatDateTime(saved.from)}.` +
          (saved.closed.length ? " The template's earlier price closes then." : ""),
      );
    });
  const ready = Boolean(
    edition &&
    amount.trim() &&
    licenceVersion.trim() &&
    licenceText.trim() &&
    taxTreatment.trim() &&
    vat.trim(),
  );
  return (
    <section className="surface mt-8 p-5 sm:p-7" aria-labelledby="owner-prices-heading">
      <h2 className="font-display text-2xl" id="owner-prices-heading">
        Premium template prices
      </h2>
      <p className="mt-2 text-sm">
        Only you decide a price, its licence and its tax treatment. A price starts when you say, closes the
        template's open price at that moment, and never changes afterwards. Orders already made keep the price
        and terms they were made at.{" "}
        {siteOrdersInTestMode(launchedSite())
          ? "Checkout runs only in test mode here, and recording a price takes no payment."
          : "Recording a price takes no payment."}
      </p>
      {result.isError ? (
        <ErrorState error={result.error} onRetry={() => result.refetch()} />
      ) : result.isPending ? (
        <p className="mt-4">Loading the premium templates…</p>
      ) : !result.data.items.length ? (
        <p className="mt-4">No premium template is published yet. A Content editor publishes one first.</p>
      ) : (
        <>
          <ul className="mt-4 space-y-3" aria-label="Published premium templates">
            {result.data.items.map((item) => (
              <li key={item.edition} className="rounded-lg border p-3 text-sm">
                <p className="font-semibold">
                  {item.title} · version {item.version}
                </p>
                {item.prices.length ? (
                  <ul className="mt-1 list-disc pl-5">
                    {item.prices.map((price) => (
                      <li key={price.priceId}>
                        {formatNaira(price.amountKobo)} from {formatDateTime(price.effectiveFrom)}
                        {price.effectiveTo ? ` to ${formatDateTime(price.effectiveTo)}` : ""} · licence{" "}
                        {price.licenceVersion} · {price.taxTreatment}
                        {price.vatBasisPoints
                          ? ` · includes VAT at ${formatPercent(price.vatBasisPoints)}`
                          : ""}
                        {price.carriedFrom ? " · carried from an earlier edition" : ""}
                        {price.carriesToLaterEditions ? " · carries to later editions" : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1">No price yet, so it cannot be bought.</p>
                )}
              </li>
            ))}
          </ul>
          <h3 className="mt-6 font-display text-xl">Record a price</h3>
          <div className="mt-3 space-y-3">
            <div>
              <label className="block text-sm font-medium" htmlFor={id + "-edition"}>
                Template
              </label>
              <select
                id={id + "-edition"}
                className={field}
                value={edition}
                onChange={(e) => edit(setEdition)(e.target.value)}
                disabled={busy}
              >
                <option value="">Choose a template</option>
                {result.data.items.map((item) => (
                  <option key={item.edition} value={item.edition}>
                    {item.title} · version {item.version}
                  </option>
                ))}
              </select>
            </div>
            <PremiumTermsFields
              id={id}
              licenceVersionLabel="Licence version, such as premium-1"
              amount={amount}
              onAmount={edit(setAmount)}
              licenceVersion={licenceVersion}
              onLicenceVersion={edit(setLicenceVersion)}
              licenceText={licenceText}
              onLicenceText={edit(setLicenceText)}
              taxTreatment={taxTreatment}
              onTaxTreatment={edit(setTaxTreatment)}
              vat={vat}
              onVat={edit(setVat)}
              busy={busy}
            />
            <StartFields
              id={id}
              name="owner-price-start"
              startsNow={startsNow}
              onStartsNow={edit(setStartsNow)}
              startsAt={startsAt}
              onStartsAt={edit(setStartsAt)}
              busy={busy}
            />
            <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0"
                checked={carries}
                onChange={(e) => edit(setCarries)(e.target.checked)}
                disabled={busy}
              />
              <span>
                Carry this price to the template's later editions. Each time a Content editor releases its
                next edition, the same price, licence and tax treatment are recorded for it.
              </span>
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || !ready || (!startsNow && !lagosClockTime(startsAt))}
              onClick={() => void review()}
            >
              Preview the exact terms
            </button>
          </div>
          {preview && (
            <div className="mt-5 space-y-3 rounded-lg border p-4" data-testid="owner-price-preview">
              <h4 className="font-semibold">The terms you are recording for {preview.title}</h4>
              <dl className="grid gap-2 text-sm">
                <div>
                  <dt className="font-semibold">Amount</dt>
                  <dd>{formatNaira(preview.terms.amountKobo)}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Licence</dt>
                  <dd>{preview.terms.licenceVersion}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Tax treatment</dt>
                  <dd>{preview.terms.taxTreatment}</dd>
                </div>
                <div>
                  <dt className="font-semibold">VAT included</dt>
                  <dd data-testid="owner-price-vat">
                    {preview.vat
                      ? `${formatPercent(preview.vat.basisPoints)}: ${formatNaira(preview.vat.vatKobo)} of the amount, ${formatNaira(preview.vat.withoutVatKobo)} without it`
                      : "None"}
                  </dd>
                </div>
                <StartsRow preview={preview} />
                <div>
                  <dt className="font-semibold">Later editions</dt>
                  <dd>
                    {preview.terms.carries ? "Carries to each one as it is released" : "Does not carry"}
                  </dd>
                </div>
                <ChecksumRow preview={preview} />
              </dl>
              <details>
                <summary className="cursor-pointer text-sm">The licence text</summary>
                <p className="mt-1 whitespace-pre-wrap border-l-2 border-border pl-3 text-sm">
                  {preview.terms.licenceText}
                </p>
              </details>
              <RecordWithReference
                id={id}
                reference={reference}
                onReference={setReference}
                busy={busy}
                onRecord={() => void record(preview)}
              >
                Record this price
              </RecordWithReference>
            </div>
          )}
        </>
      )}
      <TermsOutcome notice={notice} error={error} />
    </section>
  );
}
