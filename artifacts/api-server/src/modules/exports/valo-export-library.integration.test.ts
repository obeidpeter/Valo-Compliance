import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  db,
  pool,
  runInWorkspaceScope,
  valoDocuments,
  valoFileAssets,
  valoManualLibrary,
  valoStaffAssignments,
} from "@workspace/db";
import { compileGuidedContent } from "@workspace/valo-core/guided-runtime";
import { completeGuidedTestData } from "@workspace/valo-core/guided-test-data";
import { createDocument, saveDocument, startFormDocument } from "../documents";
import { resolveWorkspace } from "../workspaces";
import {
  requestExport,
  retryExport,
  getExport,
  executeExport,
  downloadExport,
  listWorkspaceExports,
} from "./valo-exports";
import { assertWordFileOpens } from "../../lib/word-file-check";
import { financeHeldFixture } from "../commerce/valo-finance-test-fixture";
import { syntheticDocument } from "../../test-support/valo-test-fixtures";
import { createReleasedTemplateDraft } from "../catalogue";
import { templateDetailColumns } from "../../test-support/template-details";
import { proposedFormText } from "../manual-library/form-text-maps";

// DOC-005 accepts "successful exports appear in the business library and remain linked to the
// template version used." The template version here is a held synthetic fixture that was never
// released: this test shows the library and the link, not the release path or the purchase check.
const enabled = process.env.VALO_RUN_EXPORT_TESTS === "synthetic-development-only";
test(
  "ready exports appear in the business library with their revision and the template version their document came from",
  { skip: !enabled, timeout: 120000 },
  async () => {
    try {
      const owner = await resolveWorkspace("synthetic-library-owner-" + randomUUID());
      const outsider = await resolveWorkspace("synthetic-library-other-" + randomUUID());
      const template = await financeHeldFixture();
      assert.notEqual(template.status, "published", "the fixture template version is not released");

      const fromTemplate = structuredClone(syntheticDocument);
      fromTemplate.title = "Synthetic library draft";
      const doc = await createDocument(owner, fromTemplate);
      // As createReleasedTemplateDraft records it when a customer starts from a released template.
      await db
        .update(valoDocuments)
        .set({ templateVersionId: template.id })
        .where(and(eq(valoDocuments.id, doc.id), eq(valoDocuments.workspaceId, owner.workspaceId)));
      const blank = await createDocument(owner, {
        ...structuredClone(syntheticDocument),
        title: "Synthetic blank",
      });

      const exportRevision = async (documentId: string, revisionId: string, format: "pdf" | "docx") => {
        const requested = await requestExport(owner, documentId, randomUUID(), {
          revisionId,
          format,
          acknowledgeDraft: true,
        });
        // Nothing is in the library until the file is ready.
        assert.ok(!(await listWorkspaceExports(owner)).some((e) => e.id === requested.id));
        const { job } = await getExport(owner, requested.id);
        await executeExport(job.id, job.workspaceId, job.queueId);
        assert.equal((await getExport(owner, requested.id)).job.status, "ready");
        return requested.id;
      };
      const expected = {
        versionId: template.id,
        templateId: template.templateId,
        version: template.version,
      };

      assert.deepEqual(await listWorkspaceExports(owner), [], "an empty library before any export");
      const pdf = await exportRevision(doc.id, doc.revisionId, "pdf");
      let library = await listWorkspaceExports(owner);
      assert.equal(library.length, 1);
      assert.deepEqual(
        {
          id: library[0]!.id,
          documentId: library[0]!.documentId,
          documentTitle: library[0]!.documentTitle,
          revision: library[0]!.revision,
          format: library[0]!.format,
          downloadUrl: library[0]!.downloadUrl,
          template: library[0]!.template,
        },
        {
          id: pdf,
          documentId: doc.id,
          documentTitle: "Synthetic library draft",
          revision: 1,
          format: "pdf",
          downloadUrl: `/api/v1/exports/${pdf}/file`,
          template: expected,
        },
      );
      const file = await downloadExport(owner, pdf);
      assert.equal(file.mime, "application/pdf");
      assert.ok(file.bytes.length > 0);

      // A later revision keeps the document's link; the earlier file keeps its own revision and title.
      const changed = structuredClone(fromTemplate);
      changed.title = "Synthetic library draft, revised";
      const revised = await saveDocument(owner, doc.id, { ...changed, expectedRevision: 1 });
      assert.equal(revised.revision, 2);
      const docx = await exportRevision(doc.id, revised.revisionId, "docx");
      const plain = await exportRevision(blank.id, blank.revisionId, "pdf");
      library = await listWorkspaceExports(owner);
      const byId = new Map(library.map((e) => [e.id, e]));
      assert.deepEqual(
        library.map((e) => e.id),
        [plain, docx, pdf],
        "newest first",
      );
      assert.deepEqual(
        [byId.get(docx)!.revision, byId.get(docx)!.documentTitle, byId.get(docx)!.template],
        [2, "Synthetic library draft, revised", expected],
      );
      assert.deepEqual(
        [byId.get(pdf)!.revision, byId.get(pdf)!.documentTitle, byId.get(pdf)!.template],
        [1, "Synthetic library draft", expected],
      );
      assert.equal(byId.get(plain)!.template, null, "a document not made from a template has no link");

      // Another workspace's library shows none of these, and an expired file leaves the library.
      assert.deepEqual(await listWorkspaceExports(outsider), []);
      await db
        .update(valoFileAssets)
        .set({ retentionAt: new Date(Date.now() - 1000) })
        .where(and(eq(valoFileAssets.jobId, pdf), eq(valoFileAssets.workspaceId, owner.workspaceId)));
      assert.deepEqual(
        (await listWorkspaceExports(owner)).map((e) => e.id),
        [plain, docx],
      );

      // A document copied from a free staff-library template names that release beside its file,
      // read in the workspace's scope as a customer request reads it
      // (docs/architecture/library-entries.md, slice 3).
      const editor = "synthetic-library-editor-" + randomUUID();
      await db.insert(valoStaffAssignments).values({
        id: randomUUID(),
        identityId: editor,
        role: "content",
        grantedBy: "synthetic test",
        reason: "Synthetic library copy",
      });
      const edition = randomUUID();
      await db.insert(valoManualLibrary).values({
        id: edition,
        itemId: edition,
        version: 1,
        slug: "manual-" + edition,
        kind: "template",
        title: "Synthetic library copy",
        body: "Synthetic copied paragraph.\n\nItem | Quantity\nSynthetic item | 2",
        digest: "a".repeat(64),
        fileFormat: "docx",
        fileBytes: Buffer.from("synthetic"),
        ...templateDetailColumns,
        createdBy: editor,
      });
      await db
        .update(valoManualLibrary)
        .set({ state: "published", publishedBy: editor, publishedAt: new Date() })
        .where(eq(valoManualLibrary.id, edition));
      const inScope = <T>(work: () => Promise<T>) => runInWorkspaceScope(owner.workspaceId, work);
      const copy = await inScope(() => createReleasedTemplateDraft(owner, edition));
      assert.equal(copy.title, "Synthetic library copy");
      const copied = await exportRevision(copy.id, copy.revisionId, "pdf");
      const scoped = await inScope(() => listWorkspaceExports(owner));
      assert.deepEqual(scoped.find((e) => e.id === copied)?.template, {
        versionId: edition,
        templateId: "manual-" + edition,
        title: "Synthetic library copy",
        version: 1,
      });
      // The release stays named once it is withdrawn: the copy remains its owner's.
      await db
        .update(valoManualLibrary)
        .set({ state: "withdrawn", closedBy: editor, closedAt: new Date() })
        .where(eq(valoManualLibrary.id, edition));
      assert.equal(
        (await inScope(() => listWorkspaceExports(owner))).find((e) => e.id === copied)?.template?.versionId,
        edition,
      );
      // None of those files came from Valo's own questions.
      assert.ok((await inScope(() => listWorkspaceExports(owner))).every((e) => e.questions === null));

      // An invoice answered from Valo's own questions (forms v1) came from no released version: its
      // file names the questions, where it said it was made from no template.
      const answered = await createDocument(owner, {
        title: "Invoice",
        content: compileGuidedContent(completeGuidedTestData("TPL-01")),
      });
      const fromQuestions = await exportRevision(answered.id, answered.revisionId, "pdf");
      for (const library of [
        await listWorkspaceExports(owner),
        await inScope(() => listWorkspaceExports(owner)),
      ]) {
        const file = library.find((e) => e.id === fromQuestions)!;
        assert.equal(file.template, null);
        assert.deepEqual(file.questions, { templateId: "TPL-01", title: "Invoice" });
      }

      // An invoice answered from a released form (forms v2) names that release, as made from its form.
      const formEdition = randomUUID();
      await db.insert(valoManualLibrary).values({
        id: formEdition,
        itemId: formEdition,
        version: 1,
        slug: "manual-" + formEdition,
        kind: "template",
        title: "Invoice",
        body: "Synthetic invoice description",
        digest: "b".repeat(64),
        fileFormat: "docx",
        fileBytes: Buffer.from("synthetic"),
        formText: (await proposedFormText("TPL-01"))!,
        ...templateDetailColumns,
        createdBy: editor,
      });
      await db
        .update(valoManualLibrary)
        .set({ state: "published", publishedBy: editor, publishedAt: new Date() })
        .where(eq(valoManualLibrary.id, formEdition));
      try {
        const started = await inScope(() => startFormDocument(owner, { templateId: "TPL-01" }));
        assert.ok(started.form, "the invoice started from a released form");
        const fromForm = await exportRevision(started.id, started.revisionId, "pdf");
        const file = (await inScope(() => listWorkspaceExports(owner))).find((e) => e.id === fromForm)!;
        assert.deepEqual(file.template, {
          versionId: started.form.edition,
          templateId: "TPL-01",
          title: "Invoice",
          version: (
            await db.select().from(valoManualLibrary).where(eq(valoManualLibrary.id, started.form.edition))
          )[0]!.version,
          form: true,
        });
        assert.equal(file.questions, null);
        // A copy is still a copy, not a form.
        assert.equal(
          (await inScope(() => listWorkspaceExports(owner))).find((e) => e.id === copied)?.template?.form,
          undefined,
        );
      } finally {
        // Withdrawn, the edition starts no other test's form.
        await db
          .update(valoManualLibrary)
          .set({ state: "withdrawn", closedBy: editor, closedAt: new Date() })
          .where(eq(valoManualLibrary.id, formEdition));
      }

      // On Replit Autoscale (paused background worker), both Word and AST-rendered PDF files render
      // inline inside a customer-scoped request and regenerate after expiry, while unsupported formats
      // are refused with 503.
      const previousTopology = process.env.VALO_WORKER_TOPOLOGY;
      process.env.VALO_WORKER_TOPOLOGY = "replit-autoscale-web";
      try {
        await assert.rejects(
          inScope(() =>
            requestExport(owner, blank.id, randomUUID(), {
              revisionId: blank.revisionId,
              format: "html",
              acknowledgeDraft: true,
            }),
          ),
          { status: 503 },
        );
        const inlinePdf = await inScope(() =>
          requestExport(owner, blank.id, randomUUID(), {
            revisionId: blank.revisionId,
            format: "pdf",
            acknowledgeDraft: true,
          }),
        );
        assert.equal(inlinePdf.status, "ready");
        assert.equal(inlinePdf.downloadUrl, `/api/v1/exports/${inlinePdf.id}/file`);
        const downloadedPdf = await inScope(() => downloadExport(owner, inlinePdf.id));
        assert.equal(downloadedPdf.bytes.subarray(0, 5).toString(), "%PDF-");
        await db
          .update(valoFileAssets)
          .set({ retentionAt: new Date(Date.now() - 1000) })
          .where(
            and(eq(valoFileAssets.jobId, inlinePdf.id), eq(valoFileAssets.workspaceId, owner.workspaceId)),
          );
        const regeneratedPdf = await inScope(() => retryExport(owner, inlinePdf.id));
        assert.equal(regeneratedPdf.status, "ready");
        assert.equal(regeneratedPdf.downloadUrl, `/api/v1/exports/${inlinePdf.id}/file`);

        const inlineDocx = await inScope(() =>
          requestExport(owner, blank.id, randomUUID(), {
            revisionId: blank.revisionId,
            format: "docx",
            acknowledgeDraft: true,
          }),
        );
        assert.equal(inlineDocx.status, "ready");
        assert.equal(inlineDocx.downloadUrl, `/api/v1/exports/${inlineDocx.id}/file`);
        const downloaded = await inScope(() => downloadExport(owner, inlineDocx.id));
        assertWordFileOpens(downloaded.bytes);
        await db
          .update(valoFileAssets)
          .set({ retentionAt: new Date(Date.now() - 1000) })
          .where(
            and(eq(valoFileAssets.jobId, inlineDocx.id), eq(valoFileAssets.workspaceId, owner.workspaceId)),
          );
        const regenerated = await inScope(() => retryExport(owner, inlineDocx.id));
        assert.equal(regenerated.status, "ready");
        assert.equal(regenerated.downloadUrl, `/api/v1/exports/${inlineDocx.id}/file`);
      } finally {
        if (previousTopology === undefined) delete process.env.VALO_WORKER_TOPOLOGY;
        else process.env.VALO_WORKER_TOPOLOGY = previousTopology;
      }
    } finally {
      await pool.end();
    }
  },
);
