import {
  assembleReviewedBundle,
  type ReviewedBundleInput,
  type ReviewedBundleKind,
} from "./reviewed-bundle-assembly";
import type { buildLawTemplateCandidate } from "./template-law-candidate";
import { lawTemplateMechanicalChecks } from "./template-law-mechanical";
import {
  lawTemplateBundleRights,
  lawTemplateRightsProblems,
  lawTemplateRightsRecord,
  type LawTemplateRightsRecord,
} from "./template-law-rights";

type BuiltLawTemplate = Awaited<ReturnType<typeof buildLawTemplateCandidate>>;

/**
 * A template's own rights record and mechanical checks, for templates that state the law: the only
 * ones such a template is assembled with.
 */
const lawTemplateKind: ReviewedBundleKind<BuiltLawTemplate, LawTemplateRightsRecord> = {
  rightsRecord: lawTemplateRightsRecord,
  rightsProblems: lawTemplateRightsProblems,
  bundleRights: lawTemplateBundleRights,
  mechanicalChecks: lawTemplateMechanicalChecks,
  promptVersion: "coordinator-template-law-prose-import-1",
};

/**
 * A template's whole publication bundle, short of its two reviews, as a guide's is: the candidate
 * and its sources, the policy, the rights record, the mechanical checks and the two files'
 * inspection, bound together as the gate reads them.
 *
 * Nothing here publishes or approves. `eligibility` is the gate's own answer: until the two reviews
 * have run it is always a hold, and every other reason it gives is something the template still
 * lacks, the owner's approval of the policy among them.
 */
export function assembleLawTemplateBundle(input: ReviewedBundleInput<BuiltLawTemplate>) {
  return assembleReviewedBundle(lawTemplateKind, input);
}
