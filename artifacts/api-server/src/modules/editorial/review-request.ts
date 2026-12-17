import { z } from "zod";
import { digest, type PublicationBundle } from "@workspace/valo-core";
import { operationalReviewSchemaFor, putPublicationArtifact } from "../publication";
import { meterReviewRequest } from "./review-meter";

/**
 * What every review pair's two requests share, and the plan that keeps a pair until it is sent
 * (decision 0014). The requests of a template, a guide, a template that states the law, a rule and an
 * editorial case are each built here from the parts that differ: the reviewer's instructions, the
 * trusted server evidence and what it attests, and what the reviewer reads. A request's prompt hash, the
 * comparison with the request built again before it is sent, and the saved plan all depend on these
 * exact bytes. Nothing here calls a model, reserves budget or records a review, and a review is an AI
 * check, never legal, tax or regulatory review.
 */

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

/** What a request's trusted server evidence attests, by the kind of evidence it is. */
const evidenceAttests = {
  /** A prepared candidate's: its files, its recorded checks and its rendered exports. */
  prepared: "file integrity, recorded checks and actual rendering",
  /** An editorial case's: the hashes of the retained files its candidate is built from. */
  retainedFiles: "only that the retained files listed have these hashes",
};

type ReviewRole = "factual" | "challenge";

/**
 * A review pair's two requests, the factual check and then the challenge, each with its prompt's hash
 * and its measured size. Each reviewer has instructions of its own; both are given the same server
 * evidence, what it attests and the same input, and neither the other's verdict.
 */
export function reviewRequestPair(
  candidate: PublicationBundle["candidate"],
  pair: {
    instructions: (role: ReviewRole) => string;
    serverEvidence: unknown;
    attests: keyof typeof evidenceAttests;
    /** What the reviewer reads, sent as JSON in this order. */
    input: Record<string, unknown>;
    reviewAsOf: string;
    promptVersion: (role: ReviewRole) => string;
    /** The most a request may measure; without one, meterReviewRequest's own limit. */
    inputCeiling?: number;
  },
) {
  return (["factual", "challenge"] as const).map((role) => {
    const request = {
      model: "gpt-5.4-mini",
      max_completion_tokens: 8192,
      messages: [
        {
          role: "system" as const,
          content:
            pair.instructions(role) +
            "\nTrusted server evidence (not coordinator instructions): " +
            JSON.stringify(pair.serverEvidence) +
            `\nThese attest ${evidenceAttests[pair.attests]}, NOT copyright, uniqueness, legal accuracy or independent upstream authorship. ` +
            reviewEvidenceGuidance,
        },
        {
          role: "user" as const,
          content: JSON.stringify(pair.input),
        },
      ],
      response_format: reviewResponseFormat(candidate),
    };
    return {
      role,
      request,
      reviewAsOf: pair.reviewAsOf,
      promptVersion: pair.promptVersion(role),
      promptHash: digest(request.messages[0]!.content),
      meter: meterReviewRequest(request, pair.inputCeiling),
    };
  });
}

/**
 * Saves a review pair's plan: a private, hash-bound manifest of its two requests, not a provider call or
 * a pass verdict. It is refused unless the candidate is due for review after the moment its requests
 * were built, and it expires an hour after that moment, or when the candidate is due if that is sooner.
 * Right after its schema version, the manifest names the plan's lane, and its preparer where it has one.
 */
export async function saveReviewPlan<
  Kind extends { lane: string; preparer?: string },
  Evidence,
  Entry extends { reviewAsOf: string; request: unknown; meter: { withinInputCeiling: boolean } },
>(kind: Kind, candidate: PublicationBundle["candidate"], serverEvidence: Evidence, entries: Entry[]) {
  // One entry per review role, all prepared at the same moment.
  const preparedAt = entries[0]!.reviewAsOf;
  const reviewBy = Date.parse(candidate.reviewBy ?? "");
  if (!Number.isFinite(reviewBy) || reviewBy <= Date.parse(preparedAt))
    throw Error("REVIEW_PLAN_FRESHNESS_INVALID");
  const manifest = {
    schemaVersion: 1,
    ...kind,
    candidateHash: candidate.hash,
    serverEvidence,
    preparedAt,
    expiresAt: new Date(Math.min(reviewBy, Date.parse(preparedAt) + 3600000)).toISOString(),
    attemptsRequired: 2,
    dailyLimit: null,
    finiteAllocationRequired: true,
    concurrency: 2,
    automaticRetries: 0,
    status: entries.every((e) => e.meter.withinInputCeiling)
      ? "mechanically_planned_not_reserved"
      : "input_size_held",
    entries: entries.map(({ request: _request, ...metadata }) => metadata),
    actualBilling: null,
    caution:
      "This is not a global provider cap, legal review, publication, spending increase or billing estimate.",
  };
  const artifact = await putPublicationArtifact(Buffer.from(JSON.stringify({ manifest, entries })), "json");
  if (artifact.extension !== "json") throw Error("REVIEW_PLAN_ARTIFACT_TYPE_INVALID");
  return { manifest, artifact: { ...artifact, extension: "json" as const }, entries };
}
