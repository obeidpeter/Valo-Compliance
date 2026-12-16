import type { Request, Response } from "express";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { getAuth, clerkClient } from "@clerk/express";
import { withWorkspaceDataFile } from "../modules/privacy";
import { assertWorkspaceDownloadSession } from "../platform/valo-download-session";
import { safeAttachmentDisposition } from "./safe-attachment";
import type { WorkspaceActor } from "../modules/workspaces";

const liveSession = async (req: Request, actor: WorkspaceActor, _phase?: "preparation" | "release") =>
  assertWorkspaceDownloadSession(actor, getAuth(req), {
    session: (id) => clerkClient.sessions.getSession(id),
    user: (id) => clerkClient.users.getUser(id),
  });

/** The override is a server-owned identity dependency for controlled HTTP tests;
 * the production route always uses the live managed-session reader above. */
export function makeWorkspaceDataDownloadHandler(
  revalidate: typeof liveSession = liveSession,
  onPage?: (section: string, rows: number) => Promise<void>,
) {
  return async (req: Request, res: Response) => {
    const actor = { ...res.locals.valoActor };
    const controller = new AbortController();
    const disconnected = () => controller.abort();
    req.once("aborted", disconnected);
    res.once("close", disconnected);
    res.set({
      "Cache-Control": "private, no-store, max-age=0",
      Vary: "Cookie",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.aborted || res.destroyed) controller.abort();
    // Throttle live Clerk session revalidation during preparation to at most once every 5s
    // so exporting 30+ tables does not fire 60+ sequential HTTPS calls inside the DB snapshot.
    // The final `beforeRelease` check still always runs unconditionally before streaming bytes.
    const PREPARATION_REVALIDATE_INTERVAL_MS = 5_000;
    let lastPreparationCheckAt = 0;
    try {
      await withWorkspaceDataFile(
        actor,
        async (path) => {
          const file = await stat(path);
          controller.signal.throwIfAborted();
          res.set({
            "Content-Disposition": safeAttachmentDisposition("valo-workspace-data.json"),
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": String(file.size),
          });
          await pipeline(createReadStream(path), res, { signal: controller.signal });
        },
        {
          signal: controller.signal,
          beforeRelease: () => revalidate(req, actor, "release"),
          duringPreparation: async (section, rows) => {
            const now = Date.now();
            if (now - lastPreparationCheckAt >= PREPARATION_REVALIDATE_INTERVAL_MS) {
              lastPreparationCheckAt = now;
              await revalidate(req, actor, "preparation");
            }
            await onPage?.(section, rows);
          },
        },
      );
    } catch (error) {
      // A disconnected browser cannot receive an error response; cleanup still ran.
      if (!controller.signal.aborted) throw error;
    } finally {
      req.off("aborted", disconnected);
      res.off("close", disconnected);
    }
  };
}
