export { assembleGuideBundle } from "./reviewed-bundle-assembly";

/** The gate's reasons that only the two reviews can clear. Any other reason is something the guide
 * itself still lacks. */
export const reasonsOnlyReviewsClear = [
  "manifest_not_eligible",
  "review_required:factual",
  "review_required:challenge",
  "check_not_passed:controlling_text",
  "check_not_passed:amendments",
  "check_not_passed:effective_dates",
  "check_not_passed:exceptions",
  "check_not_passed:jurisdiction",
] as const;

/** What still holds a guide apart from its two reviews, as the gate names it. */
export function guideOpenReasons(eligibility: { reasons: readonly string[] }) {
  return eligibility.reasons.filter(
    (reason) => !(reasonsOnlyReviewsClear as readonly string[]).includes(reason),
  );
}
