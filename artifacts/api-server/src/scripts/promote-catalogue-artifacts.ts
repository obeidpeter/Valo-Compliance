import { readFile, stat } from "node:fs/promises";
import { Client } from "@replit/object-storage";
import { sha256 } from "@workspace/valo-core";
import {
  getPublicationArtifact,
  publicationArtifactLocation,
  type ArtifactRef,
} from "../modules/publication/publication-artifacts";
import { privateStorageScope } from "../platform/valo-storage-scope";

type Asset = ArtifactRef & { bytesBase64: string };
const limit = 10 * 1024 * 1024;
async function main() {
  const [mode, file, expectedHash, expectedStorage, ...extra] = process.argv.slice(2);
  if (
    (mode !== "--write" && mode !== "--verify") ||
    extra.length ||
    !file ||
    !expectedHash ||
    !expectedStorage ||
    ![expectedHash, expectedStorage].every((v) => /^[a-f0-9]{64}$/.test(v))
  )
    throw Error("CATALOGUE_ARTIFACT_ARGUMENTS");
  const scope = privateStorageScope("production");
  if (scope.fingerprint !== expectedStorage || (await stat(file)).size > 2 * limit)
    throw Error("CATALOGUE_ARTIFACT_SCOPE");
  const source = await readFile(file);
  if (sha256(source) !== expectedHash) throw Error("CATALOGUE_EVIDENCE_HASH");
  const evidence = JSON.parse(source.toString("utf8"));
  if (
    evidence.format !== "valo-production-source-evidence-v1" ||
    evidence.reviewed?.length !== 2 ||
    !Array.isArray(evidence.artifacts) ||
    !evidence.artifacts.length ||
    evidence.artifacts.length > 64
  )
    throw Error("CATALOGUE_EVIDENCE_SHAPE");
  const ids = new Set<string>();
  let total = 0;
  const assets = (evidence.artifacts as Asset[]).map((ref) => {
    const { bucket, name } = publicationArtifactLocation(ref);
    const bytes = Buffer.from(ref.bytesBase64, "base64");
    total += bytes.length;
    if (
      bucket !== scope.bucket ||
      !name.startsWith(scope.prefix + "/valo/publication/production/") ||
      !bytes.length ||
      bytes.length > 2 * 1024 * 1024 ||
      total > limit ||
      ids.has(ref.id) ||
      ref.bytesBase64 !== bytes.toString("base64") ||
      sha256(bytes) !== ref.hash
    )
      throw Error("CATALOGUE_ARTIFACT_BINDING");
    ids.add(ref.id);
    return { ref, name, bytes };
  });
  const client = new Client({ bucketId: scope.bucket });
  for (const { ref, name, bytes } of assets) {
    if (mode === "--write") {
      const exists = await client.exists(name);
      if (!exists.ok) throw Error("CATALOGUE_ARTIFACT_EXISTENCE");
      if (!exists.value && !(await client.uploadFromBytes(name, bytes, { compress: false })).ok)
        throw Error("CATALOGUE_ARTIFACT_WRITE");
    }
    // Use the customer catalogue's actual reader. Each process starts with an empty cache.
    if (!(await getPublicationArtifact(ref)).equals(bytes)) throw Error("CATALOGUE_ARTIFACT_READBACK");
  }
  console.log(
    JSON.stringify({
      evidenceSha256: expectedHash,
      storageFingerprint: scope.fingerprint,
      mode,
      verified: assets.length,
      bytes: total,
    }),
  );
}
void main().catch((error) => {
  const code =
    error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "CATALOGUE_ARTIFACT_FAILED";
  console.error(code);
  process.exitCode = 1;
});
