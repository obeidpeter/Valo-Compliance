import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { renderDocument } from "../../lib/valo-render";
import { assertCapability } from "../../platform/profile-capabilities";
import { singleRow } from "../../platform/rows";
import {
  assembleGuideBundle,
  assembleLawTemplateBundle,
  assertDrafterCanLogIn,
  assertPermissionRoute,
  buildGuideCandidate,
  buildLawTemplateCandidate,
  capturedGuidePassages,
  developmentPublicationOnly,
  guidancePolicy,
  guideOpenReasons,
  guidePassageIds,
  guideSourceSnapshots,
  inspectOperationalExports,
  lawTemplatePassageIds,
  loadChatGPTPermission,
  mappedGuideIds,
  mappedLawTemplateIds,
  passageLead,
  putPublicationArtifact,
  retainedGuidePassages,
  savePreparedCandidate,
  templateLawPolicy,
  type GuideCapture,
  type GuidePassages,
  type ReleaseAttestations,
} from "../publication";
import { currentSourceCaptures } from "../sources";
import { termsFile, termsInHand, type TermsCopy } from "./terms-copy";

/** A guide's page address: its title in lower case, words joined by hyphens. */
export const guideSlug = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");

/**
 * Prepares a guide for its two reviews (decisions 0014 and 0017).
 *
 * The guide is built from its retained draft and its claim map, bound to today's captures of the
 * official addresses, and put through the gate with everything but the reviews: its policy, its
 * rights record, its sources' decisions, its mechanical checks and both of its files.
 *
 * - If the gate names anything other than the two missing reviews, the guide is not ready. The
 *   reasons are returned and no candidate is kept.
 * - Otherwise the candidate is kept as a private artifact awaiting its reviews, with a row that lets
 *   staff find it. It becomes a version only once both reviews have passed.
 *
 * Nothing here calls a model, approves anything or publishes. `captures` is for tests; the command
 * reads the captures the daily source check stored.
 */
export async function prepareGuideCandidateRelease(
  id: string,
  snapshotPath: string,
  options: SourceBackedOptions = {},
) {
  return prepareSourceBacked("guide", id, termsFile(snapshotPath), options);
}
/** The same, with the provider-terms copy given as a value rather than a file. */
export async function prepareGuideCandidate(id: string, terms: unknown, options: SourceBackedOptions = {}) {
  return prepareSourceBacked("guide", id, termsInHand(terms), options);
}
type SourceBackedOptions = { captures?: readonly GuideCapture[]; now?: Date };

/**
 * The kinds prepared from today's captures of their sources: a guide, and a template that states the
 * law (law-template-preparation.ts). For each, what its builder and its assembler give, the policy it
 * is prepared under, and the key its outcome names it by.
 */
type SourceBacked = {
  guide: {
    built: Awaited<ReturnType<typeof buildGuideCandidate>>;
    assembled: Awaited<ReturnType<typeof assembleGuideBundle>>;
    policy: typeof guidancePolicy;
    label: { guide: string };
  };
  law_template: {
    built: Awaited<ReturnType<typeof buildLawTemplateCandidate>>;
    assembled: Awaited<ReturnType<typeof assembleLawTemplateBundle>>;
    policy: typeof templateLawPolicy;
    label: { template: string };
  };
};
/** What an assembler is given: the candidate built, and the same evidence for either kind. */
type AssembleInput<Built> = Omit<Parameters<typeof assembleGuideBundle>[0], "built"> & { built: Built };
/** One kind's own parts, which are only ever used together. */
type SourceBackedKind<K extends keyof SourceBacked> = {
  /** The ids with a claim map, and the code that refuses any other. */
  mappedIds: readonly string[];
  claimMapMissing: string;
  passageIds: (id: string) => readonly string[];
  build: (
    id: string,
    version: number,
    passages: GuidePassages,
    now: Date,
  ) => Promise<SourceBacked[K]["built"]>;
  /** The code the build stops with, followed by the id, when no passage is supplied. */
  noBoundSource: string;
  policy: SourceBacked[K]["policy"];
  renderMode: "guidance" | "template_sample";
  assemble: (input: AssembleInput<SourceBacked[K]["built"]>) => Promise<SourceBacked[K]["assembled"]>;
  /** The id under the kind's own key, which comes first in the outcome. */
  label: (id: string) => SourceBacked[K]["label"];
  /** The page address the candidate is kept under. */
  slug: (id: string, built: SourceBacked[K]["built"]) => string;
};

/**
 * Each kind bound to its own claim maps, builder, policy and assembler: a guide only under the
 * guidance policy, a template that states the law only under the policy for such templates (AGENTS.md,
 * section 4). The kinds are closed: a caller names one, and cannot pair one kind's builder with
 * another kind's policy.
 */
const sourceBackedKinds: { [K in keyof SourceBacked]: SourceBackedKind<K> } = {
  guide: {
    mappedIds: mappedGuideIds,
    claimMapMissing: "GUIDE_CLAIM_MAP_MISSING",
    passageIds: guidePassageIds,
    build: buildGuideCandidate,
    noBoundSource: "GUIDE_HAS_NO_BOUND_SOURCE",
    policy: guidancePolicy,
    renderMode: "guidance",
    assemble: assembleGuideBundle,
    label: (id) => ({ guide: id }),
    slug: (_id, built) => guideSlug((JSON.parse(built.candidate.body) as { title: string }).title),
  },
  law_template: {
    mappedIds: mappedLawTemplateIds,
    claimMapMissing: "TEMPLATE_CLAIM_MAP_MISSING",
    passageIds: lawTemplatePassageIds,
    build: buildLawTemplateCandidate,
    noBoundSource: "TEMPLATE_HAS_NO_BOUND_SOURCE",
    policy: templateLawPolicy,
    renderMode: "template_sample",
    assemble: assembleLawTemplateBundle,
    label: (id) => ({ template: id }),
    slug: (id) => id.toLowerCase(),
  },
};

/**
 * Prepares a guide, or a template that states the law, for its two reviews, as each kind's own
 * preparer says (prepareGuideCandidateRelease, prepareLawTemplateCandidateRelease): the same steps
 * and checks for both, with the kind's own claim maps, builder, policy and assembler. What passes is
 * kept as a candidate on drafting's own connection.
 */
export async function prepareSourceBacked<K extends keyof SourceBacked>(
  kind: K,
  id: string,
  terms: TermsCopy,
  options: SourceBackedOptions,
) {
  assertCapability("content-tools");
  developmentPublicationOnly();
  // The kind's parts are called as plain functions, as each preparer called its own, so none of them
  // is handed the record that pairs it with the others.
  const {
    mappedIds,
    claimMapMissing,
    passageIds,
    build,
    noBoundSource,
    policy: readPolicy,
    renderMode,
    assemble,
    label,
    slug,
  } = sourceBackedKinds[kind];
  if (!mappedIds.includes(id)) throw Error(claimMapMissing);
  const { db, drafterDb, valoContentVersions, valoPublicationPolicies, valoPreparedCandidates } =
    await import("@workspace/db");
  // A guide or template that passes is kept as a candidate, which only drafting's own login may add.
  // The preparation finds out now, before anything is read, rendered or saved, whether drafting can
  // log in.
  await assertDrafterCanLogIn();
  const now = options.now ?? new Date();
  const snapshot = await terms();
  if (
    snapshot.kind !== "official_provider_terms_snapshot" ||
    !Array.isArray(snapshot.pages) ||
    snapshot.pages.some((p: { truncated: boolean }) => p.truncated) ||
    !Number.isFinite(Date.parse(snapshot.retrievedAt)) ||
    Date.parse(snapshot.retrievedAt) > +now ||
    +now - Date.parse(snapshot.retrievedAt) > 86_400_000
  )
    throw Error("FRESH_ACTUAL_PROVIDER_TERMS_REQUIRED");

  const versions = await db.select().from(valoContentVersions).where(eq(valoContentVersions.templateId, id));
  const version = Math.max(0, ...versions.map((r) => r.version)) + 1;
  // The passages come from the captures the daily check holds, read before anything else is done.
  // Only the addresses its own passages are read from are asked for.
  const retained = retainedGuidePassages();
  const leads = [...new Set(passageIds(id).flatMap((passage) => passageLead(passage, retained) ?? []))];
  const captures = options.captures ?? (await currentSourceCaptures(leads, now));
  // With no passage supplied the build stops, naming the guide or template. The operator's command
  // prints a reason only when it is a plain code, so the ID, which the operator gave, is left off.
  const built = await build(id, version, capturedGuidePassages(captures), now).catch((error: unknown) => {
    if (error instanceof Error && error.message === `${noBoundSource}:${id}`) throw Error(noBoundSource);
    throw error;
  });
  const { policy, authority } = await readPolicy();
  const applicability = await loadChatGPTPermission(snapshot, built.provenance);
  assertPermissionRoute(applicability.record, false);

  const files = {
    docx: await renderDocument(built.document, "docx", version, renderMode),
    pdf: await renderDocument(built.document, "pdf", version, renderMode),
  };
  const exportReport = await inspectOperationalExports(built.candidate, files);
  const provenance = await putPublicationArtifact(Buffer.from(JSON.stringify(built.provenance)), "json");
  const snapshotRef = await putPublicationArtifact(Buffer.from(JSON.stringify(snapshot)), "json");
  const exports = {
    docx: await putPublicationArtifact(files.docx, "docx"),
    pdf: await putPublicationArtifact(files.pdf, "pdf"),
  };
  const assembled = await assemble({
    built,
    policy,
    termsSnapshot: snapshot,
    snapshotRef,
    provenanceRef: provenance,
    applicability,
    exportReport,
    exportHashes: { docx: exports.docx.hash, pdf: exports.pdf.hash },
    now,
  });
  const reasons = [
    ...guideOpenReasons(assembled.eligibility),
    ...(exportReport.passed ? [] : ["export_inspection_failed"]),
  ];
  const outcome = {
    ...label(id),
    version,
    candidateHash: built.candidate.hash,
    policyHash: policy.hash,
    sourceCheckDate: built.candidate.sourceCheckDate,
    reviewBy: built.candidate.reviewBy!,
    missingEvidence: built.candidate.missingEvidence,
    rightsProblems: assembled.rightsProblems,
    failedChecks: assembled.bundle.mechanicalChecks.filter((c) => c.result !== "pass").map((c) => c.name),
  };
  // Not ready: the gate names something other than the two reviews. Nothing is kept as a candidate.
  if (reasons.length) return { ...outcome, state: "held" as const, reasons, candidateArtifact: null };

  await db
    .insert(valoPublicationPolicies)
    .values({ id: policy.version, hash: policy.hash, policy, authority })
    .onConflictDoNothing();
  const storedPolicy = singleRow(
    await db.select().from(valoPublicationPolicies).where(eq(valoPublicationPolicies.id, policy.version)),
  );
  if (storedPolicy.hash !== policy.hash) throw Error("POLICY_VERSION_CHANGED_CREATE_NEW_VERSION");

  const rightsRef = await putPublicationArtifact(Buffer.from(JSON.stringify(assembled.rights)), "json");
  const reportRef = await putPublicationArtifact(Buffer.from(JSON.stringify(exportReport)), "json");
  const scopeRef = await putPublicationArtifact(Buffer.from(JSON.stringify(built.claimScope)), "json");
  const attestations: ReleaseAttestations = {
    sourceSnapshots: guideSourceSnapshots(built.sources, captures),
    provenance,
    rights: rightsRef,
    rightsApplicabilityHash: applicability.hash,
    reviews: [],
    exports,
    exportReport: reportRef,
    claimScope: scopeRef,
  };
  const versionId = randomUUID();
  const candidateArtifact = await savePreparedCandidate({
    kind: "valo-prepared-candidate-v1",
    versionId,
    templateId: id,
    version,
    slug: slug(id, built),
    policyId: policy.version,
    candidateHash: built.candidate.hash,
    bundle: assembled.bundle,
    attestations,
    reviewBy: new Date(built.candidate.reviewBy!).toISOString(),
    preparedAt: now.toISOString(),
  });
  // The artifact is the candidate; this row only lets staff find it in the Content area. It is added on
  // drafting's own connection, as the drafter role: the database takes it from no other.
  await drafterDb().transaction(async (tx) => {
    await tx.execute(sql`SET LOCAL ROLE valo_content_drafter_dev`);
    await tx.insert(valoPreparedCandidates).values({
      artifactId: candidateArtifact.id,
      artifactHash: candidateArtifact.hash,
      versionId,
      templateId: id,
      version,
      candidateHash: built.candidate.hash,
      preparedAt: now,
      reviewBy: new Date(built.candidate.reviewBy!),
    });
  });
  return { ...outcome, state: "awaiting_reviews" as const, reasons: [], id: versionId, candidateArtifact };
}
