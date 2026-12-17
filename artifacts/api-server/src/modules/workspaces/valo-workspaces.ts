import { randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, lte, sql, inArray } from "drizzle-orm";
import type { db, DbTransaction as Tx } from "@workspace/db";
import { profileAnswersToCheckAgain, sha256, type ProfileCheckAnswer } from "@workspace/valo-core";
import { privacyNotice } from "@workspace/valo-core/privacy-notice";
import { profileInput } from "../../lib/valo-validation";
import { consumeQuotas, quotaLimit, quotaSubjectHash } from "../../lib/valo-quota";
import type { QuotaBucket } from "../../lib/valo-quota-policy";
import { setting } from "../../platform/settings";
import { ValoProblem } from "../../platform/valo-problem";
import { privacyIdentityHashes } from "../../lib/valo-privacy-keys";
import { workspaceActorFromMembership, type WorkspaceActor } from "../../platform/workspace-context";
import { singleRow } from "../../platform/rows";
import { recordConsentChange } from "./consent-changes";
export type { WorkspaceActor };
/** Read authorization must not retain a membership SHARE lock during a long
 * snapshot. Call using a current, separate transaction at each page boundary. */
export async function authorizeWorkspaceRead(tx: Tx, actor: WorkspaceActor) {
  const { valoMemberships, valoPrivacyTombstones } = await import("@workspace/db");
  const [member] = await tx
    .select()
    .from(valoMemberships)
    .where(
      and(
        eq(valoMemberships.workspaceId, actor.workspaceId),
        eq(valoMemberships.identityId, actor.identityId),
      ),
    );
  if (!member || member.active !== "yes")
    throw new ValoProblem(403, "Your account does not have access to this workspace.");
  const [deleted] = await tx
    .select({ id: valoPrivacyTombstones.id })
    .from(valoPrivacyTombstones)
    .where(eq(valoPrivacyTombstones.workspaceId, actor.workspaceId))
    .limit(1);
  if (deleted) throw new ValoProblem(403, "Workspace deletion is recorded. Access is unavailable.");
}
/** Acquire after potentially blocking resource locks, immediately before writing.
 * Revocation committed while a request waited must win. Holding this row lock
 * makes the eventual write/revocation order linearizable until commit. */
export async function authorizeWorkspaceWrite(tx: Tx, actor: WorkspaceActor) {
  const { valoMemberships, valoPrivacyTombstones } = await import("@workspace/db");
  const [member] = await tx
    .select()
    .from(valoMemberships)
    .where(
      and(
        eq(valoMemberships.workspaceId, actor.workspaceId),
        eq(valoMemberships.identityId, actor.identityId),
      ),
    )
    .for("share");
  if (!member || member.active !== "yes")
    throw new ValoProblem(403, "Your account does not have access to this workspace. No changes were saved.");
  const [deleted] = await tx
    .select({ id: valoPrivacyTombstones.id })
    .from(valoPrivacyTombstones)
    .where(eq(valoPrivacyTombstones.workspaceId, actor.workspaceId))
    .limit(1);
  if (deleted) throw new ValoProblem(403, "Workspace deletion is recorded. No changes were saved.");
}
export async function limitWorkspaceWrite(
  tx: Tx,
  actor: WorkspaceActor,
  operation: "profile" | "document" | "support",
) {
  const key = quotaSubjectHash(setting("SESSION_SECRET"), "user", actor.identityId);
  const minuteBucket = `${operation}-write` as QuotaBucket;
  const dayBucket = `${operation}-write-day` as QuotaBucket;
  const { decision: q } = await consumeQuotas(
    [
      { bucket: minuteBucket, subjectHash: key, limit: quotaLimit(minuteBucket), window: "minute" },
      { bucket: dayBucket, subjectHash: key, limit: quotaLimit(dayBucket), window: "day" },
    ],
    tx,
  );
  if (!q.allowed)
    throw new ValoProblem(
      429,
      `Too many changes in a short time. Try again in ${q.retryAfter} seconds. Your saved work is unchanged. Keep this page open so that you do not lose what you have typed.`,
      undefined,
      q.retryAfter,
    );
}
/** Appends to the workspace's audit trail, which profiles, documents and support tickets all write. */
export async function recordWorkspaceEvent(
  tx: Tx,
  actor: WorkspaceActor,
  action: string,
  entityId: string,
  revision?: number,
) {
  const { valoEvents } = await import("@workspace/db");
  return tx.insert(valoEvents).values({
    id: randomUUID(),
    workspaceId: actor.workspaceId,
    actorId: actor.identityId,
    action,
    entityId,
    revision,
  });
}
/** Checks erasure tombstones and existing workspace membership without creating a workspace. */
export async function assertAccountNotErasedOrSuspended(identityId: string): Promise<void> {
  const { db, valoMemberships, valoPrivacyTombstones } = await import("@workspace/db");
  await db.transaction(async (tx) => {
    const hashes = await privacyIdentityHashes(tx, identityId);
    const [erasedIdentity] = hashes.length
      ? await tx
          .select({ id: valoPrivacyTombstones.id })
          .from(valoPrivacyTombstones)
          .where(inArray(valoPrivacyTombstones.identityHash, hashes))
          .limit(1)
      : [];
    if (erasedIdentity)
      throw new ValoProblem(403, "Identity deletion is recorded. Access cannot be recreated.");
    const [existing] = await tx
      .select({ workspaceId: valoMemberships.workspaceId, active: valoMemberships.active })
      .from(valoMemberships)
      .where(eq(valoMemberships.identityId, identityId));
    if (!existing) return;
    const [deleted] = await tx
      .select({ id: valoPrivacyTombstones.id })
      .from(valoPrivacyTombstones)
      .where(eq(valoPrivacyTombstones.workspaceId, existing.workspaceId))
      .limit(1);
    if (deleted) throw new ValoProblem(403, "Workspace deletion is recorded. Access cannot be recreated.");
    if (existing.active !== "yes") throw new ValoProblem(403, "Your access to this workspace is suspended.");
  });
}
/** Called only after identity verification; callers cannot choose a workspace. */
export async function resolveWorkspace(identityId: string): Promise<WorkspaceActor> {
  const { db, valoMemberships, valoPrivacyTombstones, valoWorkspaces } = await import("@workspace/db");
  const { privacyKeys, privacyKeyFingerprint } = await import("../../lib/valo-privacy-keys");
  const { quotaSubjectHash } = await import("../../lib/valo-quota");
  const ring = privacyKeys();
  const keyEntries = Object.entries(ring.keys);
  const candidateVersions = keyEntries.map(([version]) => version);
  const candidateHashes = keyEntries.map(([, secret]) => quotaSubjectHash(secret, "user", identityId));
  // 1-RTT read-only fast path for existing workspaces when all tombstone key versions are already
  // bound and verified; falls back to the provisioning/binding transaction whenever a key version is
  // unbound/mismatched or the identity has no membership yet.
  const fast = await db.execute<{
    versions: Array<{ v: string; fp: string | null }>;
    workspace_id: string | null;
    active: string | null;
    workspace_erased: boolean;
    identity_erased: boolean;
  }>(sql`
    WITH tombstone_versions AS (
      SELECT DISTINCT t.key_version, kv.fingerprint
      FROM valo_privacy_tombstones t
      LEFT JOIN valo_privacy_key_versions kv ON kv.id = t.key_version
    ),
    member AS (
      SELECT workspace_id, active
      FROM valo_memberships
      WHERE identity_id = ${identityId}
      LIMIT 1
    )
    SELECT
      COALESCE(
        (SELECT jsonb_agg(jsonb_build_object('v', key_version, 'fp', fingerprint)) FROM tombstone_versions),
        '[]'::jsonb
      ) AS versions,
      (SELECT workspace_id FROM member) AS workspace_id,
      (SELECT active FROM member) AS active,
      EXISTS (
        SELECT 1 FROM member m
        JOIN valo_privacy_tombstones wt ON wt.workspace_id = m.workspace_id
      ) AS workspace_erased,
      ${
        candidateHashes.length
          ? sql`EXISTS (
        SELECT 1
        FROM unnest(
          ARRAY[${sql.join(
            candidateVersions.map((v) => sql`${v}`),
            sql`, `,
          )}]::text[],
          ARRAY[${sql.join(
            candidateHashes.map((h) => sql`${h}`),
            sql`, `,
          )}]::text[]
        ) AS candidate(key_version, identity_hash)
        JOIN valo_privacy_tombstones it
          ON it.identity_hash = candidate.identity_hash
         AND it.key_version = candidate.key_version
      )`
          : sql`false`
      } AS identity_erased
  `);
  const row = fast.rows[0];
  const allVersionsVerified =
    row !== undefined &&
    row.versions.every(({ v, fp }) => {
      const secret = ring.keys[v];
      if (!secret || !fp) return false;
      const expected = privacyKeyFingerprint(secret);
      const a = Buffer.from(fp, "utf8");
      const b = Buffer.from(expected, "utf8");
      return a.length === b.length && timingSafeEqual(a, b);
    });
  if (row && allVersionsVerified && row.workspace_id) {
    if (row.identity_erased)
      throw new ValoProblem(403, "Identity deletion is recorded. Access cannot be recreated.");
    if (row.workspace_erased)
      throw new ValoProblem(403, "Workspace deletion is recorded. Access cannot be recreated.");
    if (row.active !== "yes") throw new ValoProblem(403, "Your access to this workspace is suspended.");
    return workspaceActorFromMembership({ workspaceId: row.workspace_id, identityId });
  }
  return db.transaction(async (tx) => {
    const hashes = await privacyIdentityHashes(tx, identityId, ring);
    const [erasedIdentity] = hashes.length
      ? await tx
          .select({ id: valoPrivacyTombstones.id })
          .from(valoPrivacyTombstones)
          .where(inArray(valoPrivacyTombstones.identityHash, hashes))
          .limit(1)
      : [];
    if (erasedIdentity)
      throw new ValoProblem(403, "Identity deletion is recorded. Access cannot be recreated.");
    const [existing] = await tx
      .select()
      .from(valoMemberships)
      .where(eq(valoMemberships.identityId, identityId));
    if (existing) {
      const [deleted] = await tx
        .select({ id: valoPrivacyTombstones.id })
        .from(valoPrivacyTombstones)
        .where(eq(valoPrivacyTombstones.workspaceId, existing.workspaceId))
        .limit(1);
      if (deleted) throw new ValoProblem(403, "Workspace deletion is recorded. Access cannot be recreated.");
      if (existing.active !== "yes")
        throw new ValoProblem(403, "Your access to this workspace is suspended.");
      return workspaceActorFromMembership({ workspaceId: existing.workspaceId, identityId });
    }
    await tx
      .insert(valoWorkspaces)
      .values({ id: randomUUID(), ownerIdentityId: identityId })
      .onConflictDoNothing({ target: valoWorkspaces.ownerIdentityId });
    const workspace = singleRow(
      await tx.select().from(valoWorkspaces).where(eq(valoWorkspaces.ownerIdentityId, identityId)),
    );
    const [deleted] = await tx
      .select({ id: valoPrivacyTombstones.id })
      .from(valoPrivacyTombstones)
      .where(eq(valoPrivacyTombstones.workspaceId, workspace.id))
      .limit(1);
    if (deleted) throw new ValoProblem(403, "Workspace deletion is recorded. Access cannot be recreated.");
    await tx
      .insert(valoMemberships)
      .values({
        id: randomUUID(),
        workspaceId: workspace.id,
        identityId,
        role: "owner",
        active: "yes",
      })
      .onConflictDoNothing({ target: valoMemberships.identityId });
    const membership = singleRow(
      await tx.select().from(valoMemberships).where(eq(valoMemberships.identityId, identityId)),
    );
    if (membership.active !== "yes")
      throw new ValoProblem(403, "Your access to this workspace is suspended.");
    return workspaceActorFromMembership({ workspaceId: membership.workspaceId, identityId });
  });
}
/**
 * The business name the workspace's current profile holds, read in the caller's transaction:
 * trimmed, and empty before a profile is saved or when it has none.
 */
export async function savedBusinessName(tx: Tx, actor: WorkspaceActor): Promise<string> {
  const { valoProfileVersions, valoWorkspaces } = await import("@workspace/db");
  const [row] = await tx
    .select({ profile: valoProfileVersions.profile })
    .from(valoWorkspaces)
    .innerJoin(
      valoProfileVersions,
      and(
        eq(valoProfileVersions.workspaceId, valoWorkspaces.id),
        eq(valoProfileVersions.revision, valoWorkspaces.profileRevision),
      ),
    )
    .where(eq(valoWorkspaces.id, actor.workspaceId));
  const name = row?.profile.businessName;
  return typeof name === "string" ? name.trim() : "";
}
/**
 * The workspace's saved letterhead / brand identity defaults (isolated from compliance profile answers
 * so editing logo, address, phone, email, RC/BN, TIN or bank instructions never triggers profile recheck).
 */
export async function savedWorkspaceStationery(tx: Tx, actor: WorkspaceActor) {
  const { valoBusinessRecords } = await import("@workspace/db");
  const { GetSalesBookResponse } = await import("@workspace/api-zod");
  const [row] = await tx
    .select({ details: valoBusinessRecords.details })
    .from(valoBusinessRecords)
    .where(
      and(eq(valoBusinessRecords.workspaceId, actor.workspaceId), eq(valoBusinessRecords.kind, "stationery")),
    )
    .limit(1);
  if (!row) return undefined;
  const parsed = GetSalesBookResponse.shape.stationery.safeParse(row.details);
  return parsed.success ? parsed.data : undefined;
}
/**
 * PRO-003: "Version relevant profile changes and offer a new requirements assessment without
 * overwriting the prior result." The offer is made when the profile has changed an answer the check
 * reads since the workspace's latest saved result, and that result was not worked out from the new
 * answer (`profileAnswersToCheckAgain`). It names the result and the changed answers; the result,
 * and every task, stay as they are.
 *
 * The profile as it was then is the newest version saved by the time the result was. Both saves
 * hold the workspace's row, so the two records' times are in the order of the saves unless two of
 * the workspace's own requests begin in the same instant. The times are compared in the database,
 * where they are kept more finely than here.
 */
async function profileRecheck(
  reader: Tx | typeof db,
  actor: WorkspaceActor,
  current: { profile: Record<string, unknown> } | undefined,
): Promise<{ recheck?: { assessmentId: string; savedAt: string; changed: ProfileCheckAnswer[] } }> {
  if (!current) return {};
  const { valoAssessments, valoProfileVersions } = await import("@workspace/db");
  const then = reader
    .select({ profile: valoProfileVersions.profile })
    .from(valoProfileVersions)
    .where(
      and(
        eq(valoProfileVersions.workspaceId, valoAssessments.workspaceId),
        lte(valoProfileVersions.createdAt, valoAssessments.createdAt),
      ),
    )
    .orderBy(desc(valoProfileVersions.revision))
    .limit(1)
    .as("then");
  const [latest] = await reader
    .select({
      id: valoAssessments.id,
      facts: valoAssessments.facts,
      createdAt: valoAssessments.createdAt,
      before: then.profile,
    })
    .from(valoAssessments)
    .leftJoinLateral(then, sql`true`)
    .where(eq(valoAssessments.workspaceId, actor.workspaceId))
    .orderBy(desc(valoAssessments.createdAt), desc(valoAssessments.id))
    .limit(1);
  if (!latest) return {};
  const changed = profileAnswersToCheckAgain({
    before: latest.before,
    current: current.profile,
    used: latest.facts !== null && typeof latest.facts === "object" ? { ...latest.facts } : {},
  });
  return changed.length
    ? { recheck: { assessmentId: latest.id, savedAt: latest.createdAt.toISOString(), changed } }
    : {};
}
export async function getWorkspace(actor: WorkspaceActor) {
  const { db, valoDocuments, valoProfileVersions, valoWorkspaces, valoBusinessRecords } =
    await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const [row] = await tx
      .select({
        id: valoWorkspaces.id,
        hasBusinessRecords: sql<boolean>`EXISTS (SELECT 1 FROM ${valoBusinessRecords} WHERE ${valoBusinessRecords.workspaceId}=${actor.workspaceId})`,
        profileRevision: valoWorkspaces.profileRevision,
        profile: valoProfileVersions.profile,
        documentCount: sql<number>`(
          SELECT count(*)::int FROM ${valoDocuments}
          WHERE ${valoDocuments.workspaceId} = ${actor.workspaceId}
            AND ${valoDocuments.archivedAt} IS NULL
        )`,
        archivedDocumentCount: sql<number>`(
          SELECT count(*)::int FROM ${valoDocuments}
          WHERE ${valoDocuments.workspaceId} = ${actor.workspaceId}
            AND ${valoDocuments.archivedAt} IS NOT NULL
        )`,
      })
      .from(valoWorkspaces)
      .leftJoin(
        valoProfileVersions,
        and(
          eq(valoProfileVersions.workspaceId, valoWorkspaces.id),
          eq(valoProfileVersions.revision, valoWorkspaces.profileRevision),
        ),
      )
      .where(eq(valoWorkspaces.id, actor.workspaceId));
    if (!row) throw new ValoProblem(404, "Your workspace was not found.");
    const version = row.profile ? { profile: row.profile } : undefined;
    const stationery = row.hasBusinessRecords ? await savedWorkspaceStationery(tx, actor) : undefined;
    return {
      id: row.id,
      profileRevision: row.profileRevision,
      profile: row.profile ?? null,
      documentCount: row.documentCount,
      ...(row.archivedDocumentCount > 0 ? { archivedDocumentCount: row.archivedDocumentCount } : {}),
      ...(row.hasBusinessRecords ? { hasBusinessRecords: true } : {}),
      ...(stationery ? { stationery } : {}),
      ...(await profileRecheck(tx, actor, version)),
    };
  });
}
export async function saveProfile(actor: WorkspaceActor, raw: unknown) {
  const { db, valoDocuments, valoProfileVersions, valoWorkspaces } = await import("@workspace/db");
  const input = profileInput.parse(raw);
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .select()
      .from(valoWorkspaces)
      .where(eq(valoWorkspaces.id, actor.workspaceId))
      .for("update");
    if (!workspace) throw new ValoProblem(404, "Your workspace was not found.");
    await authorizeWorkspaceWrite(tx, actor);
    if (workspace.profileRevision !== input.expectedRevision)
      throw new ValoProblem(
        409,
        "Your business profile was changed somewhere else after you opened it. Reload it before you save. What you typed has not been saved.",
        workspace.profileRevision,
      );
    await limitWorkspaceWrite(tx, actor, "profile");
    // A change to the marketing choice is recorded with the notice in force (processing inventory, slice 4).
    const [previous] = workspace.profileRevision
      ? await tx
          .select({ profile: valoProfileVersions.profile })
          .from(valoProfileVersions)
          .where(
            and(
              eq(valoProfileVersions.workspaceId, actor.workspaceId),
              eq(valoProfileVersions.revision, workspace.profileRevision),
            ),
          )
      : [];
    const marketing = input.profile.marketingConsent === true;
    if ((previous?.profile.marketingConsent === true) !== marketing)
      await recordConsentChange(tx, {
        workspaceId: actor.workspaceId,
        actorId: actor.identityId,
        consent: "marketing",
        choice: marketing,
      });
    const revision = workspace.profileRevision + 1;
    await tx.insert(valoProfileVersions).values({
      id: randomUUID(),
      workspaceId: actor.workspaceId,
      revision,
      profile: input.profile,
      profileHash: sha256(JSON.stringify(input.profile)),
      // The privacy notice in force, which the profile screen links beside the marketing choice
      // (docs/architecture/processing-inventory.md, slice 3).
      noticeVersion: privacyNotice().version,
      actorId: actor.identityId,
    });
    await tx
      .update(valoWorkspaces)
      .set({ profileRevision: revision })
      .where(eq(valoWorkspaces.id, actor.workspaceId));
    await recordWorkspaceEvent(tx, actor, "profile.version_saved", actor.workspaceId, revision);
    const { valoBusinessRecords } = await import("@workspace/db");
    const count = singleRow(
      await tx
        .select({
          total: sql<number>`count(*) FILTER (WHERE ${valoDocuments.archivedAt} IS NULL)::int`,
          archived: sql<number>`count(*) FILTER (WHERE ${valoDocuments.archivedAt} IS NOT NULL)::int`,
          hasBusinessRecords: sql<boolean>`EXISTS (SELECT 1 FROM ${valoBusinessRecords} WHERE ${valoBusinessRecords.workspaceId}=${actor.workspaceId})`,
        })
        .from(valoDocuments)
        .where(eq(valoDocuments.workspaceId, actor.workspaceId)),
    );
    const stationery = count.hasBusinessRecords ? await savedWorkspaceStationery(tx, actor) : undefined;
    return {
      id: actor.workspaceId,
      profileRevision: revision,
      profile: input.profile,
      documentCount: count.total,
      ...(count.archived > 0 ? { archivedDocumentCount: count.archived } : {}),
      ...(count.hasBusinessRecords ? { hasBusinessRecords: true } : {}),
      ...(stationery ? { stationery } : {}),
      // Said with the save, so that the profile's page can offer the check at once.
      ...(await profileRecheck(tx, actor, { profile: input.profile })),
    };
  });
}
