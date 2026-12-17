// What the document editor offers to reuse from earlier documents: the senders and the repeat
// customers whose saved details the open form can take. Only the editor uses them, so they are kept
// apart from lib/guided-prefill.ts, which the public library's pages load as well.
import {
  applyCustomerDetailsToGuided,
  applyIssuerDetailsToGuided,
  type ReusableCustomerDetails,
  type ReusableIssuerDetails,
} from "./guided-prefill";
import type { FormValue } from "./form-view";

/** An earlier document whose saved sender details a form can take, with the questions they fill. */
export type ReusableIssuerSource<D> = { doc: D; details: ReusableIssuerDetails; applicable: string[] };

/** A repeat customer from earlier documents, once for each name and address. */
export type ReusableCustomerChoice = { key: string; label: string; details: ReusableCustomerDetails };

/**
 * The earlier documents whose saved sender details these answers' form can take, in their order,
 * each with the labels of the questions it would fill. One that would fill none is left out.
 */
export function reusableIssuerSources<D>(
  sample: FormValue,
  candidates: readonly { doc: D; issuer: ReusableIssuerDetails }[],
): ReusableIssuerSource<D>[] {
  return candidates
    .map(({ doc: candidate, issuer }) => ({
      doc: candidate,
      details: issuer,
      applicable: applyIssuerDetailsToGuided(sample, issuer).appliedLabels,
    }))
    .filter((entry) => entry.applicable.length > 0);
}

/**
 * The customers of earlier documents that these answers' form can take, in the documents' order,
 * once for each name and address whatever their letter case or the spaces around them. One with no
 * name, or whose details would fill none of the form's questions, is left out.
 */
export function reusableCustomerChoices(
  sample: FormValue,
  candidates: readonly { customer: ReusableCustomerDetails }[],
): ReusableCustomerChoice[] {
  const seen = new Set<string>();
  const out: ReusableCustomerChoice[] = [];
  for (const { customer: details } of candidates) {
    const applicable = applyCustomerDetailsToGuided(sample, details).appliedLabels;
    const name = details.recipientName?.trim();
    if (!applicable.length || !name) continue;
    const key = `${name.toLowerCase()}|${(details.recipientAddress ?? "").trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      label: details.recipientAddress
        ? `${name} — ${details.recipientAddress.split("\n")[0]!.slice(0, 40)}`
        : name,
      details,
    });
  }
  return out;
}
