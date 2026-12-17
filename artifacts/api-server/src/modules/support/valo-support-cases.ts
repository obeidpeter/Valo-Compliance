/**
 * What the support lifecycle (valo-support-lifecycle.ts) and the content triage
 * (valo-support-triage.ts) both do with a case: read the page asked for and a request's digest, check
 * the member of staff's current role and record their access, lock the case after its workspace, and
 * record an action once under its key. It imports neither file, so that both can import it.
 */
import { randomUUID, createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { canonical } from "@workspace/valo-core";
import {
  db,
  valoSupportCases,
  valoSupportActions,
  valoSupportEvents,
  valoStaffAssignments,
  valoStaffAccessAudit,
  valoWorkspaces,
  valoPrivacyTombstones,
} from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";
import {
  activeStaffAssignment,
  assertStaffAssignmentCurrent,
  requireFreshStaffSession,
  type StaffActor,
} from "../staff";
type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Case = typeof valoSupportCases.$inferSelect;
export const pageValue = (v: unknown) => z.coerce.number().int().min(1).max(10000).default(1).parse(v);
export const hash = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
export async function currentSupportStaff(tx: Tx, actor: StaffActor, role: "support" | "content") {
  requireFreshStaffSession(actor);
  const [row] = await tx
    .select({ id: valoStaffAssignments.id })
    .from(valoStaffAssignments)
    .where(
      and(
        eq(valoStaffAssignments.identityId, actor.identityId),
        eq(valoStaffAssignments.role, role),
        activeStaffAssignment(),
      ),
    );
  if (!row) throw new ValoProblem(403, "An active, unexpired staff assignment for this area is required.");
}
/** Checks the actor's live support or content role and records the access, naming its object (ADM-009). */
export async function requireSupportStaff(
  tx: Tx,
  actor: StaffActor,
  role: "support" | "content",
  object: string,
) {
  requireFreshStaffSession(actor);
  const [row] = await tx
    .select()
    .from(valoStaffAssignments)
    .where(
      and(
        eq(valoStaffAssignments.identityId, actor.identityId),
        eq(valoStaffAssignments.role, role),
        activeStaffAssignment(),
      ),
    )
    .for("share");
  if (!row) throw new ValoProblem(403, "An active staff assignment for this area is required.");
  // A row-lock wait must not extend wall-clock authority or session freshness.
  await assertStaffAssignmentCurrent(tx, row.id);
  requireFreshStaffSession(actor);
  await tx.insert(valoStaffAccessAudit).values({
    id: randomUUID(),
    assignmentId: row.id,
    actorId: actor.identityId,
    area: role,
    object,
    reason: "Support lifecycle access after current role and recent verified MFA checks",
  });
  return row;
}
export async function privateWorkspace(tx: Tx, id: string, lock = true) {
  const base = tx.select({ id: valoWorkspaces.id }).from(valoWorkspaces).where(eq(valoWorkspaces.id, id));
  const [row] = await (lock ? base.for("update") : base);
  const [erased] = await tx
    .select({ id: valoPrivacyTombstones.id })
    .from(valoPrivacyTombstones)
    .where(eq(valoPrivacyTombstones.workspaceId, id));
  if (!row || erased)
    throw new ValoProblem(
      404,
      "This workspace is no longer available, so its support requests cannot be opened.",
    );
}
export async function lockedCase(tx: Tx, id: string, workspaceId?: string) {
  const [first] = await tx
    .select()
    .from(valoSupportCases)
    .where(
      and(
        eq(valoSupportCases.id, id),
        workspaceId ? eq(valoSupportCases.workspaceId, workspaceId) : undefined,
      ),
    );
  if (!first) throw new ValoProblem(404, "This support request was not found.");
  // Same workspace-before-case order as privacy quarantine; final status is
  // checked after the lock, so queued staff replies cannot recreate erased data.
  if (first.workspaceId) await privateWorkspace(tx, first.workspaceId, true);
  const [row] = await tx.select().from(valoSupportCases).where(eq(valoSupportCases.id, id)).for("update");
  if (!row) throw new ValoProblem(404, "This support request was not found.");
  return row;
}
export async function replay(
  tx: Tx,
  row: Case,
  actorId: string,
  input: { idempotencyKey: string; expectedVersion: number },
) {
  const [old] = await tx
    .select()
    .from(valoSupportActions)
    .where(
      and(
        eq(valoSupportActions.caseId, row.id),
        eq(valoSupportActions.actorId, actorId),
        eq(valoSupportActions.idempotencyKey, input.idempotencyKey),
      ),
    );
  if (old) {
    if (old.payloadHash !== hash(input))
      throw new ValoProblem(
        409,
        "This was already sent once in a different form. Reload the page and try again.",
      );
    return true;
  }
  if (row.version !== input.expectedVersion)
    throw new ValoProblem(
      409,
      "This request was changed somewhere else after you opened it. Reload it to see what changed. What you sent has not been saved.",
      row.version,
    );
  return false;
}
export async function change(
  tx: Tx,
  row: Case,
  actorId: string,
  input: { idempotencyKey: string; expectedVersion: number },
  action: string,
  update: Partial<Pick<Case, "status" | "assignedTo">>,
) {
  await tx.insert(valoSupportActions).values({
    id: randomUUID(),
    caseId: row.id,
    actorId,
    idempotencyKey: input.idempotencyKey,
    payloadHash: hash(input),
  });
  await tx.insert(valoSupportEvents).values({ id: randomUUID(), caseId: row.id, actorId, action });
  const [changed] = await tx
    .update(valoSupportCases)
    .set({ ...update, version: row.version + 1, updatedAt: new Date() })
    .where(eq(valoSupportCases.id, row.id))
    .returning();
  return changed!;
}
