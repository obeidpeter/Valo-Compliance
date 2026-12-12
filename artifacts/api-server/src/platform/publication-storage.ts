import type { Client } from "@replit/object-storage";
import { sha256 } from "@workspace/valo-core";
import { environment } from "./settings";
import { configuredPrivateStorageScope } from "./valo-storage-scope";

export type ArtifactRef = { id: string; hash: string; extension: "json" | "pdf" | "docx" };

export function checkPublicationRef(ref: ArtifactRef) {
  if (
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(ref.id) ||
    !/^[a-f0-9]{64}$/.test(ref.hash) ||
    !["json", "pdf", "docx"].includes(ref.extension)
  )
    throw Error("INVALID_PUBLICATION_ASSET");
}

export function publicationArtifactLocation(ref: ArtifactRef, env = environment()) {
  checkPublicationRef(ref);
  const scope = configuredPrivateStorageScope(env);
  // Existing development editions use UUID filenames. A promoted copy is addressed by its signed bytes.
  const stem = scope.environment === "development" ? ref.id : `${ref.id}-${ref.hash}`;
  return {
    bucket: scope.bucket,
    name: `${scope.prefix}/valo/publication/${scope.environment}/${stem}.${ref.extension}`,
  };
}

/** Shared by the customer's catalogue reader and the operator's read-back from the release bucket. */
export async function downloadPublicationArtifact(client: Client, name: string, expectedHash: string) {
  const read = await client.downloadAsBytes(name);
  if (!read.ok || sha256(read.value[0]) !== expectedHash) throw Error("PUBLICATION_ASSET_HASH_MISMATCH");
  return read.value[0];
}
