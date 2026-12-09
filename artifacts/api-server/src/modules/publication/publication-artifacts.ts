import { randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { Client } from "@replit/object-storage";
import { sha256 } from "@workspace/valo-core";
import { environment } from "../../platform/settings";
import { allows } from "../../platform/profile-capabilities";
import {
  checkPublicationRef,
  downloadPublicationArtifact,
  publicationArtifactLocation,
  type ArtifactRef,
} from "../../platform/publication-storage";

export { publicationArtifactLocation, type ArtifactRef };

/**
 * Release files are written once under a new name and never changed, and every read checks a file's
 * bytes against the hash its release recorded. So a file read in the last ten minutes is served from
 * memory, after the same check, instead of being downloaded again: listing what is published reads
 * three files an item. What is published, its holds and its permission are still read every time, so
 * a withdrawal or a hold takes effect at once (EDP-011).
 */
export const RECENT_ARTIFACT_MS = 10 * 60_000;
const RECENT_ARTIFACT_BYTES = 32 * 1024 * 1024;
const recent = new Map<string, { bytes: Buffer; at: number }>();
const inFlight = new Map<string, Promise<Buffer>>();
const bucketClients = new Map<string, Client>();
let recentBytes = 0;

function clientForBucket(bucket: string): Client {
  let client = bucketClients.get(bucket);
  if (!client) {
    client = new Client({ bucketId: bucket });
    bucketClients.set(bucket, client);
  }
  return client;
}
function remember(key: string, bytes: Buffer, at: number) {
  const earlier = recent.get(key);
  if (earlier) {
    recent.delete(key);
    recentBytes -= earlier.bytes.length;
  }
  recent.set(key, { bytes, at });
  recentBytes += bytes.length;
  // The oldest go first once the files held pass their limit.
  for (const [oldest, entry] of recent) {
    if (recentBytes <= RECENT_ARTIFACT_BYTES) break;
    recent.delete(oldest);
    recentBytes -= entry.bytes.length;
  }
}
export async function putPublicationArtifact(
  bytes: Buffer,
  extension: ArtifactRef["extension"],
): Promise<ArtifactRef> {
  if (bytes.length > 2 * 1024 * 1024) throw Error("PUBLICATION_ASSET_TOO_LARGE");
  const ref = { id: randomUUID(), hash: sha256(bytes), extension };
  const { bucket, name } = publicationArtifactLocation(ref);
  const client = clientForBucket(bucket);
  const exists = await client.exists(name);
  if (!exists.ok || exists.value) throw Error("PUBLICATION_ASSET_KEY_UNAVAILABLE");
  if (!(await client.uploadFromBytes(name, bytes, { compress: false })).ok)
    throw Error("PUBLICATION_ASSET_WRITE_FAILED");
  await getPublicationArtifact(ref);
  return ref;
}
export async function getPublicationArtifact(ref: ArtifactRef, now = Date.now()) {
  const env = environment();
  const directory = env.VALO_PREVIEW_PUBLICATION_DIRECTORY;
  if (directory && allows("development-tooling", env)) {
    checkPublicationRef(ref);
    const path = join(directory, `${ref.id}-${ref.hash}.${ref.extension}`);
    if (
      !isAbsolute(directory) ||
      (await realpath(path)) !== path ||
      (await stat(path)).size > 2 * 1024 * 1024
    )
      throw Error("INVALID_PREVIEW_PUBLICATION_ASSET");
    const bytes = await readFile(path);
    if (sha256(bytes) !== ref.hash) throw Error("PUBLICATION_ASSET_HASH_MISMATCH");
    return bytes;
  }
  const { bucket, name } = publicationArtifactLocation(ref);
  const key = `${bucket}/${name}:${ref.hash}`;
  const held = recent.get(key);
  if (held && now - held.at < RECENT_ARTIFACT_MS && sha256(held.bytes) === ref.hash)
    return Buffer.from(held.bytes);
  let pending = inFlight.get(key);
  if (!pending) {
    pending = downloadPublicationArtifact(clientForBucket(bucket), name, ref.hash)
      .then((downloaded) => {
        remember(key, Buffer.from(downloaded), Date.now());
        return downloaded;
      })
      .finally(() => {
        inFlight.delete(key);
      });
    inFlight.set(key, pending);
  }
  return Buffer.from(await pending);
}
