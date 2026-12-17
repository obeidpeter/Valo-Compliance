import { and, eq, sql } from "drizzle-orm";
import type { SourceStaffActor } from "../sources";
import { ValoProblem } from "../../platform/valo-problem";
import { assertCapability } from "../../platform/profile-capabilities";
import { authorizeWorkspaceWrite, type WorkspaceActor } from "../workspaces";
import { type Revision, missing } from "./library-rows";
import { type InUse, notHeld, notOverdue, underRules } from "./library-currency";
import { withEditor } from "./library-editor";

function attachment(row: Pick<Revision, "slug" | "version" | "fileBytes" | "fileFormat"> | undefined) {
  if (!row?.fileBytes || !row.fileFormat) throw missing();
  return {
    bytes: row.fileBytes,
    format: row.fileFormat,
    filename: row.slug + "-v" + row.version + "." + row.fileFormat,
  };
}
export async function privateManualFile(actor: SourceStaffActor, itemId: string, version: number) {
  return withEditor(actor, async (tx, assignmentId) => {
    await tx.execute(
      sql`insert into valo_staff_access_audit(id,assignment_id,actor_id,area,object,reason) values(gen_random_uuid(),${assignmentId}::uuid,${actor.identityId},'content',${`manual_library_file:${itemId}:v${version}`},'Read staff library revision file with active content role and recent MFA')`,
    );
    const { valoManualLibrary: t } = await import("@workspace/db");
    return attachment(
      (
        await tx
          .select()
          .from(t)
          .where(and(eq(t.itemId, itemId), eq(t.version, version)))
      )[0],
    );
  });
}
export async function releasedManualFile(id: string, identityId: string) {
  assertCapability("customer-features");
  const { assertAccountNotErasedOrSuspended } = await import("../workspaces");
  await assertAccountNotErasedOrSuspended(identityId);
  const { db, valoManualLibrary: t } = await import("@workspace/db");
  // A free template overdue for its review (docs/architecture/guidance-currency.md, slice 2), or held by
  // staff (docs/architecture/library-holds.md, slice 2), is not downloaded anew.
  const read = (rules: InUse) =>
    db
      .select({ slug: t.slug, version: t.version, fileBytes: t.fileBytes, fileFormat: t.fileFormat })
      .from(t)
      .where(
        and(
          eq(t.id, id),
          eq(t.kind, "template"),
          eq(t.state, "published"),
          notOverdue(rules, t.id),
          notHeld(rules, t.id),
        ),
      );
  return attachment((await underRules(read))[0]);
}
export async function purchasedManualFile(actor: WorkspaceActor, id: string) {
  assertCapability("customer-features");
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{
      slug: string;
      version: number;
      format: "docx" | "pdf";
      bytes: Buffer;
    }>(sql`select slug, version, format, bytes from public.valo_manual_purchased_file(${id}::uuid)`);
    await authorizeWorkspaceWrite(tx, actor);
    if (!rows[0])
      throw new ValoProblem(403, "This workspace needs an active purchase for this template version.");
    const { slug, version, format, bytes } = rows[0];
    return attachment({ slug, version, fileFormat: format, fileBytes: bytes });
  });
}
