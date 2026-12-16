import { runtimePrivateScope } from "./valo-runtime-activation";
import { createHash } from "node:crypto";
import { Client } from "@replit/object-storage";
import { privateStorageScope, privateObjectName, type StorageScope } from "./valo-storage-scope";
import { environment } from "./settings";
import { anonymousObjectStatus } from "./anonymous-object";
import { open, rm } from "node:fs/promises";
import { openPreviewExport, previewExportPath } from "./preview-export-storage";
export const fileChecksum = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const bucketClients = new Map<string, Client>();
function object(key: string, scope = runtimePrivateScope()) {
  const name = privateObjectName(scope, key);
  let client = bucketClients.get(scope.bucket);
  if (!client) {
    client = new Client({ bucketId: scope.bucket });
    bucketClients.set(scope.bucket, client);
  }
  return { client, bucket: scope.bucket, name };
}
const PRIVATE_STORAGE_TIMEOUT_MS = 30_000;
async function withStorageTimeout<T>(operation: Promise<T>, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(code)), PRIVATE_STORAGE_TIMEOUT_MS);
        timer.unref();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
/** Callers mint a fresh cryptographic object ID for every attempt, including crash retries.
 * The native SDK has no conditional-create primitive. Never reuse or overwrite a key.
 * Source/render hashes live in the immutable-revision/job/file relational chain.
 */
async function write(scope: StorageScope, key: string, bytes: Buffer, onUploading?: () => Promise<void>) {
  const { client, name } = object(key, scope);
  const exists = await withStorageTimeout(client.exists(name), "PRIVATE_STORAGE_CHECK_FAILED");
  if (!exists.ok) throw new Error("PRIVATE_STORAGE_CHECK_FAILED");
  if (exists.value) throw new Error("PRIVATE_FILE_KEY_ALREADY_WRITTEN");
  const uploading = withStorageTimeout(
    client.uploadFromBytes(name, bytes, { compress: false }),
    "PRIVATE_STORAGE_WRITE_FAILED",
  );
  if (onUploading) await onUploading();
  const uploaded = await uploading;
  if (!uploaded.ok) throw new Error("PRIVATE_STORAGE_WRITE_FAILED");
  const read = await withStorageTimeout(client.downloadAsBytes(name), "PRIVATE_STORAGE_READ_FAILED");
  if (!read.ok) throw new Error("PRIVATE_STORAGE_READ_FAILED");
  const stored = read.value[0];
  const checksum = fileChecksum(bytes);
  if (fileChecksum(stored) !== checksum) throw new Error("PRIVATE_FILE_CHECKSUM_MISMATCH");
  return { checksum, size: stored.length };
}
async function read(scope: StorageScope, key: string, checksum: string) {
  const { client, name } = object(key, scope);
  const read = await withStorageTimeout(client.downloadAsBytes(name), "PRIVATE_STORAGE_READ_FAILED");
  if (!read.ok) throw new Error("PRIVATE_STORAGE_READ_FAILED");
  const bytes = read.value[0];
  if (bytes.length > 10 * 1024 * 1024 || fileChecksum(bytes) !== checksum)
    throw new Error("PRIVATE_FILE_CHECKSUM_MISMATCH");
  return bytes;
}
async function remove(scope: StorageScope, key: string) {
  const { client, name } = object(key, scope);
  const result = await withStorageTimeout(
    client.delete(name, { ignoreNotFound: true }),
    "PRIVATE_STORAGE_DELETE_FAILED",
  );
  if (!result.ok) throw new Error("PRIVATE_STORAGE_DELETE_FAILED");
}
/** Server-owned candidate adapter. Existing customer exports remain development-only. */
export function productionPrivateStorage(env: Record<string, string | undefined> = environment()) {
  const scope = privateStorageScope("production", env);
  return Object.freeze({
    scopeFingerprint: scope.fingerprint,
    write: (key: string, bytes: Buffer) => write(scope, key, bytes),
    read: (key: string, checksum: string) => read(scope, key, checksum),
    remove: (key: string) => remove(scope, key),
  });
}
export async function writePrivateFile(key: string, bytes: Buffer, onUploading?: () => Promise<void>) {
  const path = await previewExportPath(key);
  if (!path) return write(runtimePrivateScope(), key, bytes, onUploading);
  const file = await open(path, "wx", 0o600);
  try {
    await onUploading?.();
    await file.writeFile(bytes);
  } finally {
    await file.close();
  }
  const checksum = fileChecksum(bytes);
  const stored = await readPrivateFile(key, checksum);
  return { checksum, size: stored.length };
}
export async function readPrivateFile(key: string, checksum: string) {
  const path = await previewExportPath(key);
  if (!path) return read(runtimePrivateScope(), key, checksum);
  const file = await openPreviewExport(path, 10 * 1024 * 1024);
  try {
    const bytes = await file.readFile();
    if (fileChecksum(bytes) !== checksum) throw Error("PRIVATE_FILE_CHECKSUM_MISMATCH");
    return bytes;
  } finally {
    await file.close();
  }
}
export async function deletePrivateFile(key: string) {
  const path = await previewExportPath(key);
  if (path) await rm(path, { force: true });
  else await remove(runtimePrivateScope(), key);
}
/** Compatibility probe only: never returns the bucket/object locator. */
export async function anonymousPrivateFileStatus(key: string) {
  const { bucket, name } = object(key);
  return anonymousObjectStatus(bucket, name);
}
export function privateWorkspaceObject(key: string) {
  if (!key.endsWith(".json")) throw Error("WORKSPACE_JSON_REQUIRED");
  return object(key);
}
