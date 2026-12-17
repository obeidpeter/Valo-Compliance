import type { GuideCapture } from "../publication";
import { prepareSourceBacked } from "./guidance-preparation";
import { termsFile, termsInHand } from "./terms-copy";

/**
 * Prepares a template that states the law for its two reviews (docs/architecture/reviewed-route.md,
 * part 4), as a guide is prepared.
 *
 * The template is built from its retained draft and its claim map, bound to today's captures of the
 * official addresses, and put through the gate with everything but the reviews: the policy for
 * templates that state the law, its rights record, its sources' decisions, its mechanical checks and
 * both of its files.
 *
 * - If the gate names anything other than the two missing reviews, the template is not ready. The
 *   reasons are returned and no candidate is kept. While the owner has approved no text of the
 *   policy, that is always so: the policy, the rights record whose basis it is and the scope check
 *   each say so.
 * - Otherwise the candidate is kept as a private artifact awaiting its reviews, with a row on
 *   drafting's own login that lets staff find it. It becomes a version only once both reviews have
 *   passed.
 *
 * Nothing here calls a model, approves anything or publishes. `captures` is for tests; the command
 * reads the captures the daily source check stored.
 */
export async function prepareLawTemplateCandidateRelease(
  id: string,
  snapshotPath: string,
  options: LawTemplatePreparationOptions = {},
) {
  return prepareSourceBacked("law_template", id, termsFile(snapshotPath), options);
}
/** The same, with the provider-terms copy given as a value rather than a file. */
export async function prepareLawTemplateCandidate(
  id: string,
  terms: unknown,
  options: LawTemplatePreparationOptions = {},
) {
  return prepareSourceBacked("law_template", id, termsInHand(terms), options);
}
type LawTemplatePreparationOptions = { captures?: readonly GuideCapture[]; now?: Date };
