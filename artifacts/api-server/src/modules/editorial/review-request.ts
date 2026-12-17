import { z } from "zod";
import type { PublicationBundle } from "@workspace/valo-core";
import { operationalReviewSchemaFor } from "../publication";

/** How a reviewer weighs the trusted evidence and approvals a request carries. Every review
 * request closes its system message with this text. */
export const reviewEvidenceGuidance =
  "Assess the truth of the attribution actually made; do not demand an unclaimed upstream execution receipt as certification. The 'AI drafted and reviewed' disclosure is prospective release wording: this candidate is private and publication is impossible unless this factual check AND a separate challenge both pass on the exact hash. It does not assert specialist review or that a review already passed. Explicit denials of specialist review, commercial-licence acceptance or legal assurance are not positive claims of those approvals. A missing approval is blocking if the release actually requires or claims it; do not infer sales approval for this development-only evaluation. Still hold any actual unsupported material statement, third-party content without permission, regulatory claim, misleading omission, stale evidence or unresolved uncertainty; identify the exact offending passage and specific missing support. Return nonblocking cautionary observations as observations, not conditional hypothetical blockers.";
/** The strict schema a review of this candidate answers in, as the provider receives it. */
export function reviewResponseFormat(candidate: PublicationBundle["candidate"]) {
  const schema = z.toJSONSchema(operationalReviewSchemaFor(candidate), { target: "draft-7" });
  delete schema.$schema;
  return {
    type: "json_schema" as const,
    json_schema: {
      name: candidate.risk === "general" ? "operational_review" : "operational_enhanced_review",
      strict: true,
      schema,
    },
  };
}
