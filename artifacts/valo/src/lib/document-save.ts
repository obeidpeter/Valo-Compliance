import type { BusinessDocument, CanonicalDocument } from "@workspace/api-client-react";

export type Snapshot = { title: string; content: CanonicalDocument };
export const snapshotKey = (snapshot: Snapshot) => JSON.stringify(snapshot);

/** Manual save, autosave and reconnect all check these conditions at dispatch time.
 * A timer may already be queued when a previous request reports a conflict. */
export function planDocumentSave(input: {
  snapshot: Snapshot | null;
  lastSaved: string;
  revision: number;
  currentSession: boolean;
  inFlight: boolean;
  questionOpen: boolean;
  conflict: boolean;
  online: boolean;
}) {
  const { snapshot } = input;
  if (!input.currentSession || input.inFlight || input.questionOpen || input.conflict || !snapshot)
    return { action: "wait" } as const;
  const sent = snapshotKey(snapshot);
  if (sent === input.lastSaved) return { action: "unchanged" } as const;
  const title = snapshot.title.trim();
  if (!title)
    return { action: "blocked", message: "Add a document title before saving and leaving." } as const;
  if (!input.online)
    return { action: "offline", message: "You seem to be offline. Reconnect and try again." } as const;
  return {
    action: "send",
    sent,
    data: { expectedRevision: input.revision, title, content: snapshot.content },
  } as const;
}

/** A successful write only covers what was sent. Later edits still need a new revision. */
export function afterDocumentSave(currentSession: boolean, latest: Snapshot | null, sent: string) {
  if (!currentSession || !latest) return "ignore";
  return snapshotKey(latest) === sent ? "saved" : "dirty";
}

/** Never resolve a conflict with a cached, unrelated or older copy. If another writer saved
 * yet again after the choice was shown, require a fresh choice before overwriting it. */
export function checkConflictVersion(
  action: "mine" | "theirs",
  expected: { id: string; base: number; conflict: number | null },
  fresh: Pick<BusinessDocument, "id" | "revision">,
) {
  if (
    fresh.id !== expected.id ||
    !Number.isSafeInteger(fresh.revision) ||
    fresh.revision <= expected.base ||
    (expected.conflict !== null && fresh.revision < expected.conflict)
  )
    return "retry";
  if (action === "mine" && expected.conflict !== null && fresh.revision > expected.conflict) return "changed";
  return "ready";
}
