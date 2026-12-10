import { and, desc, eq } from "drizzle-orm";
import { db, runInWorkspaceScope, valoPrivacyCases } from "@workspace/db";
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
    for (const row of rows) await checkPrivacyAudit(tx, row);
    return rows.map(privacyCaseRecord);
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
