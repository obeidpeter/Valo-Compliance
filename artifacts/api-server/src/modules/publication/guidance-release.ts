import type { buildGuideCandidate } from "./guidance-bundle";
import { guideMechanicalChecks } from "./guidance-mechanical";
import {
  guideBundleRights,
  guideRightsProblems,
  guideRightsRecord,
  type GuideRightsRecord,
} from "./guidance-rights";
import {
  assembleReviewedBundle,
  type ReviewedBundleInput,
  type ReviewedBundleKind,
} from "./reviewed-bundle-assembly";

type BuiltGuide = Awaited<ReturnType<typeof buildGuideCandidate>>;

/** A guide's own rights record and mechanical checks: the only ones a guide is assembled with. */
const guideKind: ReviewedBundleKind<BuiltGuide, GuideRightsRecord> = {
  rightsRecord: guideRightsRecord,
  rightsProblems: guideRightsProblems,
  bundleRights: guideBundleRights,
  mechanicalChecks: guideMechanicalChecks,
  promptVersion: "coordinator-guidance-prose-import-1",
};

/**
 * A guide's whole publication bundle, short of its two reviews: the candidate and its sources, the
 * policy, the rights record, the mechanical checks and the two files' inspection, bound together as
 * the gate reads them.
 *
 * Nothing here publishes or approves. The bundle says what is true of the guide on the day given,
 * and `eligibility` is the gate's own answer: until the two reviews have run it is always a hold,
 * and every other reason it gives is something the guide still lacks.
 */
export function assembleGuideBundle(input: ReviewedBundleInput<BuiltGuide>) {
  return assembleReviewedBundle(guideKind, input);
}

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
