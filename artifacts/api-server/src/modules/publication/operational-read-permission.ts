import { isPracticalGuideId, sha256 } from "@workspace/valo-core";
import type { valoContentVersions } from "@workspace/db";
import { getPublicationArtifact, type ArtifactRef } from "./publication-artifacts";
import {
  loadRightsApplicability,
  loadChatGPTPermission,
  assertPermissionRoute,
} from "./rights-applicability";
import type { ReleaseAttestations } from "./publication-publisher";
type VerifiedOperationalArtifacts = {
  provenance: NonNullable<Parameters<typeof loadChatGPTPermission>[1]> & { generation?: unknown };
  rights: Record<string, unknown> & { kind?: unknown; authoringRoute?: unknown };
  snapshot: Parameters<typeof loadChatGPTPermission>[0];
  recorded: boolean;
};

const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_VERIFIED_ARTIFACT_CACHE = 500;
const verifiedArtifactCache = new Map<string, VerifiedOperationalArtifacts>();

function artifactCacheKey(
  row: typeof valoContentVersions.$inferSelect,
  a: ReleaseAttestations,
): string | null {
  if (!SHA256_HEX.test(a.provenance?.hash ?? "") || !SHA256_HEX.test(a.rights?.hash ?? "")) return null;
  return `${row.templateId}:${a.provenance.id}:${a.provenance.hash}:${a.rights.id}:${a.rights.hash}`;
}

async function readVerifiedArtifacts(
  row: typeof valoContentVersions.$inferSelect,
  a: ReleaseAttestations,
): Promise<VerifiedOperationalArtifacts | null> {
  const key = artifactCacheKey(row, a);
  if (key) {
    const cached = verifiedArtifactCache.get(key);
    if (cached) return cached;
  }
  const provenance = JSON.parse((await getPublicationArtifact(a.provenance)).toString());
  const rights = JSON.parse((await getPublicationArtifact(a.rights)).toString());
  if (
    typeof provenance.sourceText !== "string" ||
    typeof provenance.note !== "string" ||
    sha256(provenance.sourceText) !== provenance.hash ||
    sha256(provenance.note) !== provenance.noteHash
  )
    return null;
  const recorded = Boolean(provenance.generation);
  if (
    isPracticalGuideId(row.templateId) &&
    (recorded || rights.kind !== "practical-business-guide-v1" || provenance.templateId !== row.templateId)
  )
    return null;
  const snapshot = JSON.parse((await getPublicationArtifact(rights.snapshot as ArtifactRef)).toString());
  const verified: VerifiedOperationalArtifacts = { provenance, rights, snapshot, recorded };
  if (key) {
    if (verifiedArtifactCache.size >= MAX_VERIFIED_ARTIFACT_CACHE) {
      verifiedArtifactCache.delete(verifiedArtifactCache.keys().next().value!);
    }
    verifiedArtifactCache.set(key, verified);
  }
  return verified;
}

/** Revalidate the actual authoring route at discovery AND download time.
 * This checks only scoped permission, never substitutes for eligibility/reviews. */
export async function currentOperationalPermission(row: typeof valoContentVersions.$inferSelect) {
  const a = row.attestations as ReleaseAttestations;
  const verified = await readVerifiedArtifacts(row, a);
  if (!verified) return false;
  const { provenance, rights, snapshot, recorded } = verified;
  const applicable = recorded
    ? await loadRightsApplicability()
    : await loadChatGPTPermission(snapshot, provenance);
  assertPermissionRoute(applicable.record, recorded);
  return (
    applicable.verified &&
    a.rightsApplicabilityHash === applicable.hash &&
    rights.authoringRoute === (recorded ? "recorded_server_ai" : "coordinator_chatgpt") &&
    (recorded ||
      (applicable.record.sourceBinding?.hash === provenance.hash &&
        applicable.record.sourceBinding?.noteHash === provenance.noteHash))
  );
}
