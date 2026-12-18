import { and, eq, sql } from "drizzle-orm";
import type { SourceStaffActor } from "../sources";
import { ValoProblem } from "../../platform/valo-problem";
import { assertCapability } from "../../platform/profile-capabilities";
import { authorizeWorkspaceWrite, type WorkspaceActor, type savedWorkspaceStationery } from "../workspaces";
import { renderDocument } from "../../lib/valo-render";
import { wordText } from "./files";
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

function buildManualCopyModel(
  slug: string,
  rawText: string,
  issuerName: string,
  stationery?: Awaited<ReturnType<typeof savedWorkspaceStationery>>,
) {
  const lines = rawText
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const title = (lines[0] ?? slug).slice(0, 160);
  const bodyLines = lines.length > 1 ? lines.slice(1) : lines;
  const maxBlocks = 100;
  const grouped: string[] = [];
  for (const line of bodyLines) {
    if (grouped.length < maxBlocks) {
      grouped.push(line.slice(0, 8000));
    } else {
      const last = grouped[grouped.length - 1] ?? "";
      const joined = `${last}\n${line}`;
      if (joined.length <= 8000) grouped[grouped.length - 1] = joined;
    }
  }
  const blocks = (grouped.length ? grouped : [title]).map((text, index) => ({
    id: `manual-p-${index}`,
    type: "paragraph" as const,
    text,
    rows: [] as string[][],
  }));
  return {
    title,
    content: {
      fields: {
        issuerName: issuerName.trim() || stationery?.heading?.trim() || "",
        recipientName: "",
        documentNumber: "",
        issueDate: "",
        dueDate: "",
        notes: "",
      },
      blocks,
      selectedClauses: [] as string[],
      formatting: {
        font: "serif" as const,
        accent: "forest" as const,
        ...(stationery ? { stationery: { ...stationery, signatory: "" } } : {}),
      },
    },
  };
}

/**
 * Renders a PDF version of a purchased manual premium edition: returns the original PDF directly
 * when stored as PDF, or renders a branded AST PDF from the purchased Word document outside any DB
 * transaction. Re-checks workspace purchase authorization inside valo_manual_purchased_file.
 */
export async function purchasedManualPdf(actor: WorkspaceActor, id: string) {
  assertCapability("customer-features");
  const [{ db }, { savedBusinessName, savedWorkspaceStationery }] = await Promise.all([
    import("@workspace/db"),
    import("../workspaces"),
  ]);
  const loaded = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{
      slug: string;
      version: number;
      format: "docx" | "pdf";
      bytes: Buffer;
    }>(sql`select slug, version, format, bytes from public.valo_manual_purchased_file(${id}::uuid)`);
    await authorizeWorkspaceWrite(tx, actor);
    if (!rows[0])
      throw new ValoProblem(403, "This workspace needs an active purchase for this template version.");
    const stationery = await savedWorkspaceStationery(tx, actor);
    const businessName = await savedBusinessName(tx, actor);
    return { ...rows[0], stationery, businessName };
  });
  if (loaded.format === "pdf") {
    return {
      bytes: loaded.bytes,
      format: "pdf" as const,
      filename: `${loaded.slug}-v${loaded.version}.pdf`,
    };
  }
  const text = wordText(loaded.bytes);
  const model = buildManualCopyModel(loaded.slug, text, loaded.businessName, loaded.stationery);
  const bytes = await renderDocument(
    { title: model.title, content: model.content },
    "pdf",
    loaded.version,
    "manual_template_pdf",
  );
  return {
    bytes,
    format: "pdf" as const,
    filename: `${loaded.slug}-v${loaded.version}.pdf`,
  };
}

/**
 * Extracts editable canonical document content from a purchased manual premium Word template so a
 * buyer can customize it in their workspace with their saved business stationery.
 */
export async function purchasedManualCopy(actor: WorkspaceActor, id: string) {
  assertCapability("customer-features");
  const [{ db }, { savedBusinessName, savedWorkspaceStationery }] = await Promise.all([
    import("@workspace/db"),
    import("../workspaces"),
  ]);
  const loaded = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{
      slug: string;
      version: number;
      format: "docx" | "pdf";
      bytes: Buffer;
    }>(sql`select slug, version, format, bytes from public.valo_manual_purchased_file(${id}::uuid)`);
    await authorizeWorkspaceWrite(tx, actor);
    if (!rows[0])
      throw new ValoProblem(403, "This workspace needs an active purchase for this template version.");
    const stationery = await savedWorkspaceStationery(tx, actor);
    const businessName = await savedBusinessName(tx, actor);
    return { ...rows[0], stationery, businessName };
  });
  if (loaded.format !== "docx") {
    throw new ValoProblem(
      422,
      "This purchased edition is a PDF file and cannot be turned into an editable Word draft. Download the original PDF instead.",
    );
  }
  const text = wordText(loaded.bytes);
  return buildManualCopyModel(loaded.slug, text, loaded.businessName, loaded.stationery);
}
