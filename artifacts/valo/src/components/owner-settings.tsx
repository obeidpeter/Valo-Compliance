import { useId, useState } from "react";
import {
  previewOwnerSetting,
  recordOwnerSetting,
  useListOwnerSettings,
  type OwnerSettingKey,
  type OwnerSettingPreview,
  type OwnerSettingTerms,
} from "@workspace/api-client-react";
import { formatCount, formatDateTime, lagosClockTime } from "@/lib/format";
import { ErrorState } from "./states";
import {
  ChecksumRow,
  RecordWithReference,
  StartFields,
  StartsRow,
  TermsOutcome,
  useOwnerTerms,
} from "./owner-terms";

const field = "field mt-1";

type Words = { unit: string | null; yes: string | null; no: string | null };
/** A value as the screen says it: a count with its unit, or what yes or no means for the setting. */
const valueText = (value: number | boolean, words: Words) =>
  typeof value === "boolean"
    ? ((value ? words.yes : words.no) ?? (value ? "Yes" : "No"))
    : `${formatCount(value)} ${words.unit ?? ""}`.trim();

/**
 * The owner's commercial settings (docs/architecture/commercial-settings.md, slice 3; ADM-006): the
 * drafting assistant's two daily allowances, each with its default and the values the owner recorded.
 * As for prices, the screen shows the exact terms and their checksum before anything is recorded, and
 * records only those terms.
 */
export function OwnerSettings() {
  const result = useListOwnerSettings({ query: { retry: false } });
  const id = useId();
  const [key, setKey] = useState<OwnerSettingKey | "">("");
  const [value, setValue] = useState("");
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
  } = useOwnerTerms<OwnerSettingPreview>();
  const terms = (): OwnerSettingTerms => ({
    key: key as OwnerSettingKey,
    value: value.trim(),
    from: startsNow ? "now" : lagosClockTime(startsAt),
  });
  const review = () =>
    act(async () => {
      setPreview(await previewOwnerSetting(terms()));
    });
  const record = (shown: OwnerSettingPreview) =>
    act(async () => {
      const saved = await recordOwnerSetting({
        ...terms(),
        reference: reference.trim(),
        confirm: shown.checksum,
      });
      setPreview(null);
      await result.refetch();
      setNotice(
        (typeof saved.value === "boolean"
          ? `Rule recorded from ${formatDateTime(saved.from)}: ${valueText(saved.value, shown)}.`
          : `Value recorded: ${valueText(saved.value, shown)} for ${shown.title.toLowerCase()}, from ${formatDateTime(saved.from)}.`) +
          (saved.closed.length ? " The setting's earlier value closes then." : ""),
      );
    });
  const chosen = result.data?.items.find((item) => item.key === key);
  const ready = Boolean(
    chosen && (chosen.kind === "yes-no" ? /^(yes|no)$/.test(value) : /^\d{1,7}$/.test(value.trim())),
  );
  return (
    <section className="surface mt-8 p-5 sm:p-7" aria-labelledby="owner-settings-heading">
      <h2 className="font-display text-2xl" id="owner-settings-heading">
        Commercial settings
      </h2>
      <p className="mt-2 text-sm">
        Only you decide these values. A value starts when you say, closes the setting's open value at that
        moment, and never changes afterwards. While you have recorded none, a setting reads its default. A
        higher drafting allowance lets more drafts be asked for in a day; spending on the AI provider stays
        within the budget you approved.
      </p>
      {result.isError ? (
        <ErrorState error={result.error} onRetry={() => result.refetch()} />
      ) : result.isPending ? (
        <p className="mt-4">Loading the settings…</p>
      ) : (
        <>
          <ul className="mt-4 space-y-3" aria-label="Each setting and its values">
            {result.data.items.map((item) => (
              <li key={item.key} className="rounded-lg border p-3 text-sm">
                <p className="font-semibold">{item.title}</p>
                {item.values.length ? (
                  <ul className="mt-1 list-disc pl-5">
                    {item.values.map((recorded) => (
                      <li key={recorded.settingId}>
                        {valueText(recorded.value, item)} from {formatDateTime(recorded.effectiveFrom)}
                        {recorded.effectiveTo ? ` to ${formatDateTime(recorded.effectiveTo)}` : ""}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1">
                    {valueText(item.defaultValue, item)}, the default: you have recorded no value.
                  </p>
                )}
              </li>
            ))}
          </ul>
          <h3 className="mt-6 font-display text-xl">Record a value</h3>
          <div className="mt-3 space-y-3">
            <div>
              <label className="block text-sm font-medium" htmlFor={id + "-key"}>
                Setting
              </label>
              <select
                id={id + "-key"}
                className={field}
                value={key}
                onChange={(e) => {
                  // A whole number and a yes or no are different answers: a new setting starts with none.
                  setValue("");
                  edit(setKey)(e.target.value as OwnerSettingKey | "");
                }}
                disabled={busy}
              >
                <option value="">Choose a setting</option>
                {result.data.items.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.title}
                  </option>
                ))}
              </select>
            </div>
            {chosen?.kind === "yes-no" ? (
              <fieldset className="text-sm">
                <legend className="font-medium">The rule</legend>
                {(["yes", "no"] as const).map((answer) => (
                  <label key={answer} className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2">
                    <input
                      type="radio"
                      name="owner-setting-answer"
                      className="mt-1 h-4 w-4 shrink-0"
                      checked={value === answer}
                      onChange={() => edit(setValue)(answer)}
                      disabled={busy}
                    />
                    {answer === "yes" ? chosen.yes : chosen.no}
                  </label>
                ))}
              </fieldset>
            ) : (
              <div>
                <label className="block text-sm font-medium" htmlFor={id + "-value"}>
                  Drafts a day, a whole number
                </label>
                <input
                  id={id + "-value"}
                  className={field}
                  inputMode="numeric"
                  value={value}
                  onChange={(e) => edit(setValue)(e.target.value)}
                  disabled={busy}
                />
              </div>
            )}
            <StartFields
              id={id}
              name="owner-setting-start"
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
              Preview the exact value
            </button>
          </div>
          {preview && (
            <div className="mt-5 space-y-3 rounded-lg border p-4" data-testid="owner-setting-preview">
              <h4 className="font-semibold">The value you are recording</h4>
              <dl className="grid gap-2 text-sm">
                <div>
                  <dt className="font-semibold">Setting</dt>
                  <dd>{preview.title}</dd>
                </div>
                <div>
                  <dt className="font-semibold">Value</dt>
                  <dd>{valueText(preview.terms.value, preview)}</dd>
                </div>
                <StartsRow preview={preview} />
                <ChecksumRow preview={preview} />
              </dl>
              <RecordWithReference
                id={id}
                reference={reference}
                onReference={setReference}
                busy={busy}
                onRecord={() => void record(preview)}
              >
                Record this value
              </RecordWithReference>
            </div>
          )}
        </>
      )}
      <TermsOutcome notice={notice} error={error} />
    </section>
  );
}
