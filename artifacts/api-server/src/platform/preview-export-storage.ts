import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setting } from "./settings";
import { privateObjectName } from "./valo-storage-scope";
import { previewWorker } from "./profile-capabilities";

export function previewExportDirectory() {
  if (!previewWorker()) return null;
  const root = setting("VALO_PREVIEW_EXPORT_DIRECTORY");
  if (!root || !isAbsolute(root)) throw Error("PRIVATE_PREVIEW_EXPORT_DIRECTORY_REQUIRED");
  return root;
}

/** Export objects and the operations journal live outside the served or built source tree. */
export async function previewExportPath(key: string) {
  const root = previewExportDirectory();
  if (!root) return null;
  const info = await stat(root);
  if (
    !info.isDirectory() ||
    info.mode & 0o077 ||
    info.uid !== process.getuid?.() ||
    (await realpath(root)) !== root
  )
    throw Error("PRIVATE_PREVIEW_EXPORT_DIRECTORY_REQUIRED");
  const name = privateObjectName({ environment: "development", prefix: "exports" }, key);
  return join(root, createHash("sha256").update(name).digest("hex"));
}

export async function openPreviewExport(path: string, maxBytes: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes || info.uid !== process.getuid?.() || info.mode & 0o077)
      throw Error("INVALID_PREVIEW_EXPORT_FILE");
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}
