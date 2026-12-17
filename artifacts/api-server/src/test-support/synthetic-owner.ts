import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { sha256 } from "@workspace/valo-core";

type Grant = {
  /** The fixture's own suffix, which its other synthetic names share. */
  id: string;
  ownerPrefix: string;
  /** Why the staff assignments were made, as they record it. */
  assignmentReason: string;
  /** Why the operator bootstrap granted the owner, as the role change log records it. */
  auditReason: string;
};

type SyntheticOwner<System> = {
  owner: string;
  system: System;
  assignment: string;
  /** Ends every assignment of the identities granted here (new names, so only these), the owner's first. */
  revoke: () => Promise<void>;
};

/**
 * A synthetic development owner for a test: an active system assignment for `ownerPrefix + id`, and the
 * role change log's record that the operator bootstrap granted it, since the development owner is the
 * identity the operator bootstrap granted (decision 0018). With `systemPrefix`, `systemPrefix + id` is
 * given an ordinary system assignment in the same insert, and is not the owner. The database client
 * loads when this runs, so importing this file loads none.
 */
export async function grantSyntheticOwner(
  grant: Grant & { systemPrefix: string },
): Promise<SyntheticOwner<string>>;
export async function grantSyntheticOwner(grant: Grant): Promise<SyntheticOwner<undefined>>;
export async function grantSyntheticOwner({
  id,
  ownerPrefix,
  systemPrefix,
  assignmentReason,
  auditReason,
}: Grant & { systemPrefix?: string }): Promise<SyntheticOwner<string | undefined>> {
  const { db, valoStaffAssignments: roles, valoStaffRoleChanges: audit } = await import("@workspace/db");
  const owner = ownerPrefix + id,
    system = systemPrefix === undefined ? undefined : systemPrefix + id,
    assignment = randomUUID();
  const rows = [
    { id: assignment, identityId: owner },
    ...(system === undefined ? [] : [{ id: randomUUID(), identityId: system }]),
  ];
  await db.insert(roles).values(
    rows.map((row) => ({
      ...row,
      role: "system" as const,
      grantedBy: "synthetic operator",
      reason: assignmentReason,
    })),
  );
  await db.insert(audit).values({
    id: randomUUID(),
    requestKey: randomUUID(),
    inputHash: sha256("synthetic"),
    actorId: "operator-bootstrap:synthetic",
    actorAssignmentId: assignment,
    assignmentId: assignment,
    targetIdentityId: owner,
    action: "grant",
    role: "system",
    reason: auditReason,
    after: { active: true },
    targetVerifiedAt: new Date(),
  });
  return {
    owner,
    system,
    assignment,
    revoke: async () => {
      for (const { identityId } of rows)
        await db.update(roles).set({ active: false }).where(eq(roles.identityId, identityId));
    },
  };
}
