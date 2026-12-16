import { and, desc, eq, inArray } from "drizzle-orm";
import {
  db,
  runInWorkspaceScope,
  valoMemberships,
  valoPrivacyCases,
  valoPrivacyTombstones,
} from "@workspace/db";
import {
  checkPrivacyAudit,
  privacyCaseRecord,
  privacyDetail,
  readVerifiedPrivacyCase,
  respondPrivacyCase,
} from "./valo-privacy";
import { authorizeWorkspaceRead } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import { workspaceActorFromRecord } from "../../platform/workspace-context";

/** Case-only identity scope. Never provisions a workspace or revives membership.
 * Callers supply the server-verified identity, not an email or browser tenant. */
export async function requesterCaseActor(identityId: string, id: string) {
  const [row] = await db
    .select({ workspaceId: valoPrivacyCases.workspaceId })
    .from(valoPrivacyCases)
    .where(and(eq(valoPrivacyCases.id, id), eq(valoPrivacyCases.requesterIdentityId, identityId)))
    .limit(1);
  if (!row) throw new ValoProblem(404, "Privacy request not found.");
  return workspaceActorFromRecord({ identityId, workspaceId: row.workspaceId });
}
export async function requesterPrivacyList(identityId: string) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(valoPrivacyCases)
      .where(eq(valoPrivacyCases.requesterIdentityId, identityId))
      .orderBy(desc(valoPrivacyCases.createdAt), desc(valoPrivacyCases.id))
      .limit(100);
    const notStartedWorkspaces = [
      ...new Set(rows.filter((row) => row.erasurePhase === "not_started").map((row) => row.workspaceId)),
    ];
    let allowedPreErasure = new Set<string>();
    if (notStartedWorkspaces.length) {
      const [activeMemberships, tombstones] = await Promise.all([
        tx
          .select({ workspaceId: valoMemberships.workspaceId })
          .from(valoMemberships)
          .where(
            and(
              eq(valoMemberships.identityId, identityId),
              eq(valoMemberships.active, "yes"),
              inArray(valoMemberships.workspaceId, notStartedWorkspaces),
            ),
          ),
        tx
          .select({ workspaceId: valoPrivacyTombstones.workspaceId })
          .from(valoPrivacyTombstones)
          .where(inArray(valoPrivacyTombstones.workspaceId, notStartedWorkspaces)),
      ]);
      const deleted = new Set(tombstones.map((t) => t.workspaceId));
      allowedPreErasure = new Set(
        activeMemberships.map((m) => m.workspaceId).filter((workspaceId) => !deleted.has(workspaceId)),
      );
    }
    const visible = rows.filter(
      (row) => row.erasurePhase !== "not_started" || allowedPreErasure.has(row.workspaceId),
    );
    for (const row of visible) await checkPrivacyAudit(tx, row);
    return visible.map(privacyCaseRecord);
  });
}
export async function requesterPrivacyDetail(identityId: string, id: string) {
  const actor = await requesterCaseActor(identityId, id);
  return runInWorkspaceScope(actor.workspaceId, () =>
    db.transaction(async (tx) => {
      const { row, events } = await readVerifiedPrivacyCase(tx, id, actor, { forUpdate: false });
      if (row.erasurePhase === "not_started") await authorizeWorkspaceRead(tx, actor);
      return privacyDetail(tx, row, events);
    }),
  );
}
export async function requesterPrivacyReply(identityId: string, id: string, raw: unknown) {
  const actor = await requesterCaseActor(identityId, id);
  return runInWorkspaceScope(actor.workspaceId, () => respondPrivacyCase(actor, id, raw));
}
