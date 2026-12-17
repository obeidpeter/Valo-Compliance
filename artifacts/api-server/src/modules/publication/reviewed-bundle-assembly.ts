import { digest, evaluatePublication, sha256, type PublicationBundle } from "@workspace/valo-core";
import type { AmendmentRecord } from "./guidance-amendments";
import type { ArtifactRef } from "./publication-artifacts";

type ExportFormat = {
  parsed: boolean;
  disclosureIncluded: boolean;
  scopeIncluded: boolean;
  limitationsIncluded: boolean;
  sourceDateIncluded: boolean;
};
type TermsSnapshot = { retrievedAt: string; pages: { url: string; text: string; truncated: boolean }[] };
type Applicability = {
  record: { evidence: { url: string; hash: string; quote: string }[] };
  hash: string;
  verified: boolean;
};

/**
 * A candidate built from its retained words, its claim map and its sources: a guide
 * (`buildGuideCandidate`) or a template that states the law (`buildLawTemplateCandidate`).
 */
type BuiltCandidate = Pick<PublicationBundle, "candidate" | "sources"> & {
  document: unknown;
  original: string;
  claimScope: unknown;
  provenance: unknown;
};

/** What a candidate's bundle is assembled from. */
export type ReviewedBundleInput<Built extends BuiltCandidate> = {
  built: Built;
  policy: PublicationBundle["policy"];
  /** The provider's terms as captured, and where the capture and the provenance are kept. */
  termsSnapshot: TermsSnapshot;
  snapshotRef: ArtifactRef;
  provenanceRef: ArtifactRef;
  applicability: Applicability;
  /** The inspection of the Word and PDF files rendered from the candidate, and the files' hashes. */
  exportReport: { passed: boolean; formats: { docx: ExportFormat; pdf: ExportFormat } };
  exportHashes: { docx: string; pdf: string };
  now: Date;
  amendmentRecords?: readonly AmendmentRecord[];
};

/**
 * What sets one kind of candidate apart when its bundle is assembled: its own rights record, the
 * problems measured again from that record, the rights entry its bundle carries, its own mechanical
 * checks, and the prompt version its imported draft is recorded under. `Rights` and the candidate's
 * claim scope tie the parts together, so one kind's rights record cannot be paired with another
 * kind's problems or checks. Each kind keeps its record as a constant in its own file
 * (guidance-release.ts, template-law-release.ts), so a guide is assembled only with a guide's rights
 * and checks, and a template that states the law only with its own.
 */
export type ReviewedBundleKind<Built extends BuiltCandidate, Rights> = {
  rightsRecord: (input: {
    bundle: Pick<PublicationBundle, "candidate" | "sources">;
    snapshot: ArtifactRef;
    provenanceArtifactHash: string;
    applicability: Applicability;
    policy: PublicationBundle["policy"];
    now: Date;
  }) => Rights;
  rightsProblems: (input: {
    rights: Rights;
    bundle: Pick<PublicationBundle, "candidate" | "sources">;
    provenanceArtifactHash: string;
    applicability: Applicability;
    policy: PublicationBundle["policy"];
    now: Date;
  }) => string[];
  bundleRights: (rights: Rights, problems: readonly string[]) => PublicationBundle["rights"];
  mechanicalChecks: (input: {
    bundle: Pick<PublicationBundle, "candidate" | "sources" | "policy">;
    canonicalBody: string;
    claimScope: Built["claimScope"];
    provenance: Built["provenance"];
    provenanceArtifactHash: string;
    rights: Rights;
    applicability: Applicability;
    snapshot: TermsSnapshot;
    trustedPolicy: PublicationBundle["policy"];
    now: Date;
    amendmentRecords?: readonly AmendmentRecord[];
  }) => Promise<PublicationBundle["mechanicalChecks"]>;
  promptVersion: string;
};

/**
 * A candidate's whole publication bundle, short of its two reviews: the candidate and its sources,
 * the policy, the rights record, the mechanical checks and the two files' inspection, bound together
 * as the gate reads them. A guide and a template that states the law are assembled alike, each with
 * its own kind's record.
 *
 * Nothing here publishes or approves. The bundle says what is true of the candidate on the day given,
 * and `eligibility` is the gate's own answer: until the two reviews have run it is always a hold,
 * and every other reason it gives is something the candidate still lacks.
 */
export async function assembleReviewedBundle<Built extends BuiltCandidate, Rights>(
  kind: ReviewedBundleKind<Built, Rights>,
  input: ReviewedBundleInput<Built>,
) {
  const { built, policy, applicability, now } = input;
  const content = { candidate: built.candidate, sources: built.sources };
  const rights = kind.rightsRecord({
    bundle: content,
    snapshot: input.snapshotRef,
    provenanceArtifactHash: input.provenanceRef.hash,
    applicability,
    policy,
    now,
  });
  const rightsProblems = kind.rightsProblems({
    rights,
    bundle: content,
    provenanceArtifactHash: input.provenanceRef.hash,
    applicability,
    policy,
    now,
  });
  const mechanicalChecks = await kind.mechanicalChecks({
    bundle: { ...content, policy },
    canonicalBody: JSON.stringify(built.document),
    claimScope: built.claimScope,
    provenance: built.provenance,
    provenanceArtifactHash: input.provenanceRef.hash,
    rights,
    applicability,
    snapshot: input.termsSnapshot,
    trustedPolicy: policy,
    now,
    ...(input.amendmentRecords ? { amendmentRecords: input.amendmentRecords } : {}),
  });
  const evidenceHash = digest(built.sources);
  const bundle: PublicationBundle = {
    ...content,
    rights: kind.bundleRights(rights, rightsProblems),
    policy,
    // The draft was written in ChatGPT and imported; no model run of Valo's own produced it.
    draftRun: {
      runId: `source-import:${sha256(built.original)}`,
      model: "ChatGPT; upstream model unrecorded",
      promptVersion: kind.promptVersion,
      candidateHash: built.candidate.hash,
      evidenceHash,
    },
    reviews: [],
    mechanicalChecks,
    enhancedChecks: [],
    exports: (["docx", "pdf"] as const).map((format) => ({
      format,
      candidateHash: built.candidate.hash,
      fileHash: input.exportHashes[format],
      rendered: input.exportReport.formats[format].parsed,
      disclosureIncluded: input.exportReport.formats[format].disclosureIncluded,
      scopeIncluded: input.exportReport.formats[format].scopeIncluded,
      limitationsIncluded: input.exportReport.formats[format].limitationsIncluded,
      sourceDateIncluded: input.exportReport.formats[format].sourceDateIncluded,
    })),
    manifest: {
      candidateHash: built.candidate.hash,
      evidenceHash,
      rightsHash: "",
      policyHash: policy.hash,
      reviewHash: "",
      checksHash: "",
      exportsHash: "",
      // A bundle with no reviews is never eligible.
      status: "review",
    },
  };
  Object.assign(bundle.manifest, {
    rightsHash: digest(bundle.rights),
    reviewHash: digest({ draft: bundle.draftRun, reviews: bundle.reviews }),
    checksHash: digest({ mechanical: bundle.mechanicalChecks, enhanced: bundle.enhancedChecks }),
    exportsHash: digest(bundle.exports),
  });
  return { bundle, rights, rightsProblems, eligibility: evaluatePublication(bundle, now) };
}
