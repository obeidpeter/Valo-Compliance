import { useId, useState } from "react";
import {
  previewOwnerBundle,
  recordOwnerBundle,
  useListOwnerBundles,
  type OwnerBundlePreview,
  type OwnerBundleTerms,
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

const field = "field mt-1";

/**
 * The owner's bundles (docs/architecture/commercial-settings.md, slice 4b; ADM-006). Only the development
 * owner decides a bundle: the premium templates it holds, its price, licence and tax treatment. The screen
 * shows the exact terms and their checksum before anything is recorded, and records only those terms.
 */
export function OwnerBundles() {
  const result = useListOwnerBundles({ query: { retry: false } });
  const id = useId();
  const [bundle, setBundle] = useState("");
  const [title, setTitle] = useState("");
  const [items, setItems] = useState<string[]>([]);
  const [amount, setAmount] = useState("");
  const [licenceVersion, setLicenceVersion] = useState("");
  const [licenceText, setLicenceText] = useState("");
  const [taxTreatment, setTaxTreatment] = useState("");
  const [vat, setVat] = useState("");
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
  } = useOwnerTerms<OwnerBundlePreview>();
  const choose = (item: string, chosen: boolean) =>
    edit(setItems)(chosen ? [...items, item] : items.filter((other) => other !== item));
  const terms = (): OwnerBundleTerms => ({
    bundle: bundle.trim(),
    title: title.trim(),
    items,
    amount: amount.trim(),
    licenceVersion: licenceVersion.trim(),
    licenceText: licenceText.trim(),
    taxTreatment: taxTreatment.trim(),
    vat: vat.trim(),
    from: startsNow ? "now" : lagosClockTime(startsAt),
  });
  const review = () =>
    act(async () => {
      setPreview(await previewOwnerBundle(terms()));
    });
  const record = (shown: OwnerBundlePreview) =>
    act(async () => {
      const saved = await recordOwnerBundle({
        ...terms(),
        reference: reference.trim(),
        confirm: shown.checksum,
      });
      setPreview(null);
      await result.refetch();
      setNotice(
        `Bundle recorded: ${saved.title} at ${formatNaira(saved.amountKobo)}, from ${formatDateTime(saved.from)}.` +
          (saved.closed.length ? " Its earlier version closes then." : ""),
      );
    });
  const ready = Boolean(
    bundle.trim() &&
    title.trim() &&
    items.length >= 2 &&
    items.length <= 10 &&
    amount.trim() &&
    licenceVersion.trim() &&
    licenceText.trim() &&
    taxTreatment.trim() &&
    vat.trim(),
  );
  const titleOf = (item: string) =>
    result.data?.templates.find((template) => template.item === item)?.title ?? "A template";
  return (
    <section className="surface mt-8 p-5 sm:p-7" aria-labelledby="owner-bundles-heading">
      <h2 className="font-display text-2xl" id="owner-bundles-heading">
        Bundles of premium templates
      </h2>
      <p className="mt-2 text-sm">
        Only you decide a bundle: the premium templates it holds, its price, its licence and its tax
        treatment. A version starts when you say, closes the bundle's open version at that moment, and never
        changes afterwards. Active approved bundles appear on Pricing, matching template pages and checkout;
        recording a bundle takes no payment.
      </p>
      {result.isError ? (
        <ErrorState error={result.error} onRetry={() => result.refetch()} />
      ) : result.isPending ? (
        <p className="mt-4">Loading the bundles…</p>
      ) : (
        <>
          {result.data.versions.length ? (
            <ul className="mt-4 space-y-3" aria-label="Bundles">
              {result.data.versions.map((version) => (
                <li key={version.bundleId} className="rounded-lg border p-3 text-sm">
                  <p className="font-semibold">
                    {version.title} · {version.bundle}
                  </p>
                  <p className="mt-1">
                    {formatNaira(version.amountKobo)} from {formatDateTime(version.effectiveFrom)}
                    {version.effectiveTo ? ` to ${formatDateTime(version.effectiveTo)}` : ""} · licence{" "}
                    {version.licenceVersion} · {version.taxTreatment}
                    {version.vatBasisPoints
                      ? ` · includes VAT at ${formatPercent(version.vatBasisPoints)}`
                      : ""}
                  </p>
                  <p className="mt-1">Holds: {version.items.map(titleOf).join("; ")}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4">No bundle has been recorded yet.</p>
          )}
          {result.data.templates.length < 2 ? (
            <p className="mt-4">
              A bundle holds two to ten premium templates, and fewer than two have been released. A Content
              editor releases them first.
            </p>
          ) : (
            <>
              <h3 className="mt-6 font-display text-xl">Record a bundle's version</h3>
              <div className="mt-3 space-y-3">
                <div>
                  <label className="block text-sm font-medium" htmlFor={id + "-bundle"}>
                    Bundle name, such as starter-pack. An existing name records its next version.
                  </label>
                  <input
                    id={id + "-bundle"}
                    className={field}
                    value={bundle}
                    onChange={(e) => edit(setBundle)(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium" htmlFor={id + "-title"}>
                    Title, on one line
                  </label>
                  <input
                    id={id + "-title"}
                    className={field}
                    value={title}
                    onChange={(e) => edit(setTitle)(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <fieldset className="text-sm">
                  <legend className="font-medium">Premium templates it holds, two to ten</legend>
                  {result.data.templates.map((template) => (
                    <label
                      key={template.item}
                      className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2"
                    >
                      <input
                        type="checkbox"
                        className="mt-1 h-4 w-4 shrink-0"
                        checked={items.includes(template.item)}
                        onChange={(e) => choose(template.item, e.target.checked)}
                        disabled={busy}
                      />
                      <span>
                        {template.title}
                        {template.onSale ? "" : " · not on sale now"}
                      </span>
                    </label>
                  ))}
                </fieldset>
                <PremiumTermsFields
                  id={id}
                  licenceVersionLabel="Licence version, such as bundle-1"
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
                  name="owner-bundle-start"
                  startsNow={startsNow}
                  onStartsNow={edit(setStartsNow)}
                  startsAt={startsAt}
                  onStartsAt={edit(setStartsAt)}
                  busy={busy}
                />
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
                <div className="mt-5 space-y-3 rounded-lg border p-4" data-testid="owner-bundle-preview">
                  <h4 className="font-semibold">The terms you are recording for {preview.terms.title}</h4>
                  <dl className="grid gap-2 text-sm">
                    <div>
                      <dt className="font-semibold">Bundle name</dt>
                      <dd>{preview.terms.bundle}</dd>
                    </div>
                    <div>
                      <dt className="font-semibold">Templates</dt>
                      <dd>
                        <ul className="list-disc pl-5" aria-label="Templates in this bundle">
                          {preview.templates.map((template) => (
                            <li key={template.item}>
                              {template.title}
                              {template.onSale ? "" : " · not on sale now"}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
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
                      <dd data-testid="owner-bundle-vat">
                        {preview.vat
                          ? `${formatPercent(preview.vat.basisPoints)}: ${formatNaira(preview.vat.vatKobo)} of the amount, ${formatNaira(preview.vat.withoutVatKobo)} without it`
                          : "None"}
                      </dd>
                    </div>
                    <StartsRow preview={preview} />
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
                    Record this bundle
                  </RecordWithReference>
                </div>
              )}
            </>
          )}
        </>
      )}
      <TermsOutcome notice={notice} error={error} />
    </section>
  );
}
