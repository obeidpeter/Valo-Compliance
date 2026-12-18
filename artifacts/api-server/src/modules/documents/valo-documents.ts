import { serializeRevision } from "./valo-revision-codec";
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { DbTransaction as Tx, valoDocumentRevisions, valoDocuments } from "@workspace/db";
import { sha256 } from "@workspace/valo-core";
import { documentInput, documentUpdate } from "../../lib/valo-validation";
import { z } from "zod";
import {
  compileGuidedContent,
  emptyGuidedData,
  guidedDataFromBlocks,
  guidedFieldIssue,
} from "@workspace/valo-core/guided-runtime";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import type { GuidedField, GuidedTemplateId } from "@workspace/valo-core/guided";
import { emptyFormData, formDocumentContent } from "@workspace/valo-core/guided-runtime-v2";
import { stationeryIssuerAddress, type Stationery } from "@workspace/valo-core/sales";
import { SearchDocumentsQueryParams, StartFormDocumentBody } from "@workspace/api-zod";
import { ValoProblem } from "../../platform/valo-problem";
import {
  assertFormAvailable,
  assertOwnedFormEdition,
  assertPlainContent,
  checkFormContent,
  documentFormText,
  formEdition,
  listAvailableFormTemplates,
  startingAnswers,
} from "./valo-form-documents";
import { singleRow } from "../../platform/rows";
import { purchasedManualCopy } from "../manual-library";
import {
  authorizeWorkspaceRead,
  authorizeWorkspaceWrite,
  limitWorkspaceWrite,
  recordWorkspaceEvent,
  savedBusinessName,
  savedWorkspaceStationery,
  type WorkspaceActor,
} from "../workspaces";
function serialize(
  document: typeof valoDocuments.$inferSelect,
  revision: typeof valoDocumentRevisions.$inferSelect,
) {
  return {
    id: document.id,
    revisionId: revision.id,
    title: revision.title,
    revision: revision.revision,
    content: revision.content,
    contentHash: revision.contentHash,
    createdAt: document.createdAt.toISOString(),
    updatedAt: revision.createdAt.toISOString(),
    archivedAt: document.archivedAt ? document.archivedAt.toISOString() : null,
    status: "business_draft" as const,
    templateVersion: document.templateVersionId ?? null,
    // The form a document was started with, which never changes (forms v2).
    form:
      document.formEdition && document.formDigest
        ? { version: 2 as const, edition: document.formEdition, digest: document.formDigest }
        : null,
  };
}
function applyIdentityDefaults(
  values: Record<string, string>,
  fields: readonly GuidedField[],
  businessName: string,
  stationery: Stationery | undefined,
) {
  const assign = (fieldId: string, candidate: string | undefined) => {
    const trimmed = candidate?.trim() ?? "";
    if (!trimmed) return;
    const field = fields.find((f) => f.id === fieldId);
    if (field && !guidedFieldIssue(field, trimmed)) values[fieldId] = trimmed;
  };
  assign("issuerName", businessName || stationery?.heading);
  if (stationery) {
    assign("issuerAddress", stationeryIssuerAddress(stationery));
    assign("issuerRegistration", stationery.registrationNumber);
    assign("paymentInstructions", stationery.bankInstructions);
    assign("replyContact", [stationery.email?.trim(), stationery.phone?.trim()].filter(Boolean).join(" · "));
  }
}
export async function listDocuments(actor: WorkspaceActor) {
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const rows = await tx
      .select({ document: valoDocuments, revision: valoDocumentRevisions })
      .from(valoDocuments)
      .innerJoin(
        valoDocumentRevisions,
        and(
          eq(valoDocumentRevisions.documentId, valoDocuments.id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
          eq(valoDocumentRevisions.revision, valoDocuments.currentRevision),
        ),
      )
      .where(and(eq(valoDocuments.workspaceId, actor.workspaceId), isNull(valoDocuments.archivedAt)))
      .orderBy(desc(valoDocuments.updatedAt))
      .limit(200);
    return rows.map(({ document, revision }) => serialize(document, revision));
  });
}
export async function searchDocuments(actor: WorkspaceActor, rawQuery: unknown) {
  const query = SearchDocumentsQueryParams.strict().parse(rawQuery);
  const archivedMode = query.archived ?? "active";
  const limit = query.limit ?? 50;
  const offset = query.offset ?? 0;
  const term = query.q?.trim() ?? "";
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const archiveCondition =
      archivedMode === "archived"
        ? isNotNull(valoDocuments.archivedAt)
        : archivedMode === "all"
          ? undefined
          : isNull(valoDocuments.archivedAt);
    const escapedTerm = term ? `%${term.replace(/[\\%_]/g, "\\$&")}%` : "";
    const searchCondition = term
      ? or(
          sql`${valoDocumentRevisions.title} ILIKE ${escapedTerm} ESCAPE '\\'`,
          sql`COALESCE(${valoDocumentRevisions.content}->'fields'->>'recipientName', '') ILIKE ${escapedTerm} ESCAPE '\\'`,
          sql`COALESCE(${valoDocumentRevisions.content}->'fields'->>'documentNumber', '') ILIKE ${escapedTerm} ESCAPE '\\'`,
        )
      : undefined;
    const whereClause = and(
      eq(valoDocuments.workspaceId, actor.workspaceId),
      archiveCondition,
      searchCondition,
    );
    const [counts] = await tx
      .select({
        activeCount: sql<number>`count(*) FILTER (WHERE ${valoDocuments.archivedAt} IS NULL)::int`,
        archivedCount: sql<number>`count(*) FILTER (WHERE ${valoDocuments.archivedAt} IS NOT NULL)::int`,
      })
      .from(valoDocuments)
      .where(eq(valoDocuments.workspaceId, actor.workspaceId));
    const [matched] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(valoDocuments)
      .innerJoin(
        valoDocumentRevisions,
        and(
          eq(valoDocumentRevisions.documentId, valoDocuments.id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
          eq(valoDocumentRevisions.revision, valoDocuments.currentRevision),
        ),
      )
      .where(whereClause);
    const rows = await tx
      .select({ document: valoDocuments, revision: valoDocumentRevisions })
      .from(valoDocuments)
      .innerJoin(
        valoDocumentRevisions,
        and(
          eq(valoDocumentRevisions.documentId, valoDocuments.id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
          eq(valoDocumentRevisions.revision, valoDocuments.currentRevision),
        ),
      )
      .where(whereClause)
      .orderBy(desc(valoDocuments.updatedAt), desc(valoDocuments.id))
      .limit(limit + 1)
      .offset(offset);
    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    return {
      items: pageRows.map(({ document, revision }) => serialize(document, revision)),
      total: matched?.total ?? 0,
      activeCount: counts?.activeCount ?? 0,
      archivedCount: counts?.archivedCount ?? 0,
      hasMore,
    };
  });
}
async function setDocumentArchiveState(actor: WorkspaceActor, id: string, archive: boolean) {
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  const { document, revision } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(valoDocuments)
      .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)))
      .for("update");
    if (!existing) throw new ValoProblem(404, "This document was not found in your workspace.");
    await authorizeWorkspaceWrite(tx, actor);
    await limitWorkspaceWrite(tx, actor, "document");
    const nextArchivedAt = archive ? (existing.archivedAt ?? new Date()) : null;
    const updated = singleRow(
      await tx
        .update(valoDocuments)
        .set({ archivedAt: nextArchivedAt })
        .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)))
        .returning(),
    );
    const revision = singleRow(
      await tx
        .select()
        .from(valoDocumentRevisions)
        .where(
          and(
            eq(valoDocumentRevisions.documentId, id),
            eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
            eq(valoDocumentRevisions.revision, updated.currentRevision),
          ),
        ),
    );
    await recordWorkspaceEvent(
      tx,
      actor,
      archive ? "document.archived" : "document.restored",
      id,
      updated.currentRevision,
    );
    return { document: updated, revision };
  });
  return serialize(document, revision);
}
export async function archiveDocument(actor: WorkspaceActor, id: string) {
  return setDocumentArchiveState(actor, id, true);
}
export async function restoreDocument(actor: WorkspaceActor, id: string) {
  return setDocumentArchiveState(actor, id, false);
}
export async function getDocument(actor: WorkspaceActor, id: string) {
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const [row] = await tx
      .select({ document: valoDocuments, revision: valoDocumentRevisions })
      .from(valoDocuments)
      .innerJoin(
        valoDocumentRevisions,
        and(
          eq(valoDocumentRevisions.documentId, valoDocuments.id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
          eq(valoDocumentRevisions.revision, valoDocuments.currentRevision),
        ),
      )
      .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)));
    if (!row) throw new ValoProblem(404, "This document was not found in your workspace.");
    return serialize(row.document, row.revision);
  });
}
export async function listRevisions(actor: WorkspaceActor, id: string) {
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  const { document, revisions } = await db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const [found] = await tx
      .select()
      .from(valoDocuments)
      .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)));
    if (!found) throw new ValoProblem(404, "This document was not found in your workspace.");
    const list = await tx
      .select()
      .from(valoDocumentRevisions)
      .where(
        and(
          eq(valoDocumentRevisions.documentId, id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
        ),
      )
      .orderBy(desc(valoDocumentRevisions.revision))
      .limit(100);
    return { document: found, revisions: list };
  });
  return revisions.map((revision) => serialize(document, revision));
}
async function appendRevision(
  tx: Tx,
  actor: WorkspaceActor,
  id: string,
  revision: number,
  input: z.infer<typeof documentInput>,
  origin = "manual",
) {
  const { valoDocumentRevisions } = await import("@workspace/db");
  // The hash binds the title and entire canonical document, not only its visible text.
  const created = singleRow(
    await tx
      .insert(valoDocumentRevisions)
      .values({
        id: randomUUID(),
        workspaceId: actor.workspaceId,
        documentId: id,
        revision,
        title: input.title,
        content: input.content,
        contentHash: sha256(serializeRevision(input)),
        actorId: actor.identityId,
        origin,
      })
      .returning(),
  );
  await recordWorkspaceEvent(tx, actor, "document.revision_saved", id, revision);
  return created;
}
async function createDocumentRecordInTransaction(
  tx: Tx,
  actor: WorkspaceActor,
  raw: unknown,
  origin: "manual" | "customer_ai" = "manual",
  /** The staff-library release a copy is made of, recorded once with the document
   * (docs/architecture/library-entries.md, slice 3). */
  libraryEdition?: string,
) {
  const { valoDocuments } = await import("@workspace/db");
  const input = documentInput.parse(raw);
  // A form document starts only from its form (`startFormDocument`), with its edition recorded.
  assertPlainContent(input.content);
  const id = randomUUID();
  await authorizeWorkspaceWrite(tx, actor);
  const form = guidedDataFromBlocks(input.content.blocks);
  if (form) await assertFormAvailable(tx, form.templateId);
  await limitWorkspaceWrite(tx, actor, "document");
  const document = singleRow(
    await tx
      .insert(valoDocuments)
      .values({
        id,
        workspaceId: actor.workspaceId,
        currentRevision: 1,
        ...(libraryEdition && { libraryEdition }),
      })
      .returning(),
  );
  const revision = await appendRevision(tx, actor, id, 1, input, origin);
  return { document, revision };
}
export async function createDocument(actor: WorkspaceActor, raw: unknown) {
  const { db } = await import("@workspace/db");
  const { document, revision } = await db.transaction((tx) =>
    createDocumentRecordInTransaction(tx, actor, raw),
  );
  return serialize(document, revision);
}
/**
 * Creates an editable private workspace document from a purchased manual premium Word template,
 * rechecking purchase entitlement via valo_manual_purchased_file and applying saved stationery.
 */
export async function createPurchasedManualTemplateDraft(actor: WorkspaceActor, id: string) {
  const copy = await purchasedManualCopy(actor, id);
  return createDocument(actor, copy);
}
/** AI acceptance and document creation share one transaction and one tenant check. */
export async function createDocumentInTransaction(
  tx: Tx,
  actor: WorkspaceActor,
  raw: unknown,
  origin: "manual" | "customer_ai" = "manual",
  libraryEdition?: string,
) {
  return (await createDocumentRecordInTransaction(tx, actor, raw, origin, libraryEdition)).document.id;
}
export async function saveDocument(actor: WorkspaceActor, id: string, raw: unknown) {
  const { db, valoDocumentRevisions, valoDocuments } = await import("@workspace/db");
  const { expectedRevision, ...input } = documentUpdate.parse(raw);
  const { document, revision } = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(valoDocuments)
      .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)))
      .for("update");
    if (!existing) throw new ValoProblem(404, "This document was not found in your workspace.");
    await authorizeWorkspaceWrite(tx, actor);
    if (existing.currentRevision !== expectedRevision)
      throw new ValoProblem(
        409,
        "This document was saved somewhere else after you opened it. Your text was not overwritten. Compare it with the newest version.",
        existing.currentRevision,
      );
    const [current] = await tx
      .select({ title: valoDocumentRevisions.title, content: valoDocumentRevisions.content })
      .from(valoDocumentRevisions)
      .where(
        and(
          eq(valoDocumentRevisions.documentId, id),
          eq(valoDocumentRevisions.workspaceId, actor.workspaceId),
          eq(valoDocumentRevisions.revision, expectedRevision),
        ),
      );
    // A form document's content is exactly what its answers make from its edition; any other
    // document holds no form document's parts.
    if (existing.formEdition && existing.formDigest)
      await checkFormContent(tx, { id, formDigest: existing.formDigest }, input.content);
    else assertPlainContent(input.content);
    if (current?.content.financialInput && !input.content.financialInput)
      throw new ValoProblem(
        422,
        "This document's amounts are worked out by Valo and cannot be taken out of it. To write without them, start a blank document.",
      );
    const oldGuided = current ? guidedDataFromBlocks(documentInput.parse(current).content.blocks) : null;
    const nextGuided = guidedDataFromBlocks(input.content.blocks);
    if (oldGuided && oldGuided.templateId !== nextGuided?.templateId)
      throw new ValoProblem(
        422,
        "This document is made from a set of questions, and they cannot be taken out of it. To write without them, start a blank document.",
      );
    // Adding a form's questions to a document that had none starts that form.
    if (nextGuided && !oldGuided) await assertFormAvailable(tx, nextGuided.templateId);
    await limitWorkspaceWrite(tx, actor, "document");
    const savedRevision = await appendRevision(tx, actor, id, expectedRevision + 1, input);
    const updatedDocument = singleRow(
      await tx
        .update(valoDocuments)
        .set({ currentRevision: expectedRevision + 1, updatedAt: new Date() })
        .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)))
        .returning(),
    );
    return { document: updatedDocument, revision: savedRevision };
  });
  return serialize(document, revision);
}
/**
 * Starts a document from a free template's form (forms v2): from the most recently released edition
 * of its wording, while the form fits it. Its answers start as given, as when it is made like another
 * of the same form, or else empty apart from the saved business name. The document records the
 * edition and its text's SHA-256, which never change.
 */
export async function startFormDocument(actor: WorkspaceActor, raw: unknown) {
  const {
    templateId,
    title,
    formAnswers,
    ownedEdition,
    stationery: requestedStationery,
  } = StartFormDocumentBody.strict().parse(raw);
  const { db, valoDocuments } = await import("@workspace/db");
  const { document, revision } = await db.transaction(async (tx) => {
    await authorizeWorkspaceWrite(tx, actor);
    if (ownedEdition) await assertOwnedFormEdition(tx, actor, templateId, ownedEdition);
    const savedStationery = await savedWorkspaceStationery(tx, actor);
    const appliedStationery = requestedStationery ?? savedStationery;
    const stationeryWithoutSignatory = appliedStationery
      ? { ...appliedStationery, signatory: "" }
      : undefined;
    let form;
    try {
      form = await formEdition(tx, templateId, ownedEdition);
    } catch (error) {
      if (!ownedEdition || !(error instanceof ValoProblem) || error.status !== 409) throw error;
    }
    if (!form || (ownedEdition && form.edition !== ownedEdition)) {
      if (formAnswers) throw new ValoProblem(409, "This edition has no matching form for these answers.");
      const id = templateId as GuidedTemplateId;
      const data = emptyGuidedData(id);
      const name = await savedBusinessName(tx, actor);
      applyIdentityDefaults(data.values, GUIDED_SPECS_V1[id].fields, name, savedStationery);
      const compiled = compileGuidedContent(data);
      return createDocumentRecordInTransaction(tx, actor, {
        title: title ?? GUIDED_SPECS_V1[id].title,
        content: stationeryWithoutSignatory
          ? {
              ...compiled,
              formatting: { ...compiled.formatting, stationery: stationeryWithoutSignatory },
            }
          : compiled,
      });
    }
    await limitWorkspaceWrite(tx, actor, "document");
    let answers;
    if (formAnswers) answers = startingAnswers(form.spec, formAnswers);
    else {
      // Saved business name and letterhead identity details fill matching issuer fields when valid.
      // Legal assumptions, dates, amounts and typed sign-off stay explicit per document.
      answers = emptyFormData(form.spec);
      const name = await savedBusinessName(tx, actor);
      applyIdentityDefaults(answers.values, form.spec.fields, name, savedStationery);
    }
    const { unfilled: _unfilled, ...content } = formDocumentContent(form.spec, form.text, answers);
    const contentWithStationery = stationeryWithoutSignatory
      ? { ...content, formatting: { ...content.formatting, stationery: stationeryWithoutSignatory } }
      : content;
    const input = documentInput.parse({ title: title ?? form.spec.title, content: contentWithStationery });
    const id = randomUUID();
    const document = singleRow(
      await tx
        .insert(valoDocuments)
        .values({
          id,
          workspaceId: actor.workspaceId,
          currentRevision: 1,
          formVersion: 2,
          formEdition: form.edition,
          formDigest: form.digest,
          // A premium form's record names the workspace's own order it was started under (DOC-007).
          formOrder: form.purchase,
        })
        .returning(),
    );
    const revision = await appendRevision(tx, actor, id, 1, input);
    return { document, revision };
  });
  return serialize(document, revision);
}
/**
 * The templates whose form a workspace can start now, with the version of the edition each starts
 * from: each free template with a v2 form and a released edition of its wording that the form fits,
 * and each premium one whose bought edition has such wording; and the premium templates the workspace
 * holds no live edition of, which neither form starts until it buys one. The starter starts any other
 * template with its questions only, so that no start is refused in the ordinary course.
 */
export async function listFormTemplates(actor: WorkspaceActor) {
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    return listAvailableFormTemplates(tx);
  });
}
/** The form text of the edition a workspace's document was started with, for its editor to fill. */
export async function getDocumentForm(actor: WorkspaceActor, id: string) {
  const { db, valoDocuments } = await import("@workspace/db");
  const form = await db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    // The database function answers only for the scoped workspace; the workspace filter stays too.
    const [document] = await tx
      .select({ id: valoDocuments.id })
      .from(valoDocuments)
      .where(and(eq(valoDocuments.id, id), eq(valoDocuments.workspaceId, actor.workspaceId)));
    return document ? documentFormText(tx, id) : undefined;
  });
  if (!form) throw new ValoProblem(404, "This document is not made from a form.");
  return { edition: form.edition, editionVersion: form.version, title: form.title, formText: form.form_text };
}
