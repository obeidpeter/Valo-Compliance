import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "@workspace/db";
import { workspaceDataExport } from "./valo-customer-access";
import { authorizeWorkspaceRead, type WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import { abortable } from "../../lib/valo-abort";

/** Hard ceiling on direct-download scratch size in os.tmpdir() (100 MiB). */
const DIRECT_DOWNLOAD_MAX_BYTES = 100 * 1024 * 1024;

/** Build a complete snapshot before sending headers. Private scratch bytes are
 * removed on success, denied authorization, reader failure or client disconnect.
 * This is regenerable scratch, never a persistent file asset or privacy result. */
export async function withWorkspaceDataFile<T>(
  actor: WorkspaceActor,
  consume: (path: string) => Promise<T>,
  options: {
    signal?: AbortSignal;
    /** Server-owned live-session check, after preparation and before the final DB guard. */
    beforeRelease?: () => Promise<void>;
    duringPreparation?: (section: string, rows: number) => Promise<void>;
  } = {},
) {
  const { signal, beforeRelease } = options;
  signal?.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), "valo-data-access-"));
  const path = join(directory, "workspace.json");
  let writtenBytes = 0;
  try {
    const file = await open(path, "wx", 0o600);
    try {
      await workspaceDataExport(
        actor,
        async (chunk) => {
          signal?.throwIfAborted();
          writtenBytes += Buffer.byteLength(chunk, "utf8");
          if (writtenBytes > DIRECT_DOWNLOAD_MAX_BYTES)
            throw new ValoProblem(
              409,
              "This workspace export exceeds the direct download ceiling. Submit a privacy export request; no partial file was returned.",
            );
          await file.writeFile(chunk, "utf8");
        },
        signal,
        options.duringPreparation,
      );
    } finally {
      await file.close();
    }
    signal?.throwIfAborted();
    await abortable(signal, async () => {
      await beforeRelease?.();
    });
    signal?.throwIfAborted();
    // Do not release a completed snapshot to a membership revoked while it built.
    await db.transaction(async (tx) => {
      await authorizeWorkspaceRead(tx, actor);
    });
    signal?.throwIfAborted();
    return await consume(path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
