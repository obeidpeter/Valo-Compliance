import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync, strFromU8, zipSync } from "fflate";
import { and, eq, inArray, sql } from "drizzle-orm";
import {
  db,
  pool,
  valoExportJobs,
  valoExportRequests,
  valoFileAssets,
  valoDocumentRevisions,
  valoDocuments,
  valoEvents,
  valoMemberships,
  valoProfileVersions,
  valoWorkspaces,
  valoExportObjects,
} from "@workspace/db";
import { createDocument, saveDocument, getDocument } from "../documents";
import { resolveWorkspace } from "../workspaces";
import {
  requestExport,
  getExport,
  listExports,
  executeExport,
  downloadExport,
  retryExport,
} from "./valo-exports";
import {
  deletePrivateFile,
  anonymousPrivateFileStatus,
  fileChecksum,
  writePrivateFile,
} from "../../platform/valo-private-storage";
import { syntheticDocument } from "../../test-support/valo-test-fixtures";
import { RENDER_VERSION, renderDocument } from "../../lib/valo-render";
import { compileGuidedContent, emptyGuidedData } from "@workspace/valo-core/guided-runtime";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { everyAnswer } from "../../test-support/complete-answers";

const enabled = process.env.VALO_RUN_EXPORT_TESTS === "synthetic-development-only";
// CI keeps private files in a local folder (test-support/run-private-file-tests.mjs); Replit uses
// its native storage. Only the native store has an anonymous address to try.
const portable = process.env.VALO_PORTABLE_WORKER_PRELOADED === "true";
// A fixed name, so the evidence register can cite it; the run's report says which storage it used.
test(
  "real development PostgreSQL, private file storage and renderer integration",
  { skip: !enabled, timeout: 180000 },
  async (t) => {
    t.diagnostic(
      `private files: ${portable ? "portable filesystem (not native storage)" : "native private storage"}`,
    );
    // A worker started here uses the same private files as this process.
    const workerImports = [
      "--import",
      "tsx",
      ...(portable
        ? [
            "--experimental-test-module-mocks",
            "--import",
            new URL("../../test-support/private-file-process.mts", import.meta.url).href,
          ]
        : []),
    ];
    const a = await resolveWorkspace("synthetic-export-a-" + randomUUID());
    const b = await resolveWorkspace("synthetic-export-b-" + randomUUID());
    const workspaces = [a.workspaceId, b.workspaceId];
    const temp = await mkdtemp(join(tmpdir(), "valo-export-test-"));
    let worker: ReturnType<typeof spawn> | undefined;
    async function stopWorker() {
      if (!worker || worker.exitCode !== null || worker.signalCode) return;
      const exited = new Promise<void>((resolve) => worker!.once("exit", () => resolve()));
      worker.kill("SIGKILL");
      await exited;
    }
    async function render(jobId: string) {
      const { job } = await getExport(a, jobId);
      await executeExport(job.id, job.workspaceId, job.queueId);
    }
    try {
      const input = structuredClone(syntheticDocument);
      input.title = "Synthetic long-name export — " + "Nigeria business ".repeat(5);
      input.content.fields.issuerName = "Synthetic development organisation ".repeat(4);
      input.content.fields.recipientName = "Synthetic customer";
      input.content.blocks[0]!.text =
        'ORIGINAL REVISION · ₦12,345.67 · <script>fetch("http://169.254.169.254")</script>';
      input.content.blocks.push({
        id: "long-table",
        type: "table",
        text: "",
        rows: Array.from({ length: 65 }, (_, i) => [
          `Synthetic row ${i + 1}`,
          "₦12,345.67",
          "A long descriptive note to exercise multi-page table rendering.",
        ]),
      });
      const doc = await createDocument(a, input);
      const request = { revisionId: doc.revisionId, format: "docx", acknowledgeDraft: true };
      let docxId = "";
      let pdfId = "";
      await t.test(
        "parallel natural duplicates and all request-key aliases resolve to one durable job",
        async () => {
          const keys = Array.from({ length: 6 }, () => randomUUID());
          const jobs = await Promise.all(keys.map((key) => requestExport(a, doc.id, key, request)));
          docxId = jobs[0]!.id;
          assert.equal(new Set(jobs.map((j) => j.id)).size, 1);
          const aliases = await db
            .select()
            .from(valoExportRequests)
            .where(eq(valoExportRequests.workspaceId, a.workspaceId));
          assert.equal(aliases.length, 6);
          await assert.rejects(() => requestExport(a, doc.id, keys[2]!, { ...request, format: "pdf" }), {
            status: 409,
          });
          const rows = await db
            .select()
            .from(valoExportJobs)
            .where(eq(valoExportJobs.workspaceId, a.workspaceId));
          assert.equal(rows.length, 1, "conflicting alias transaction rolled back its new job");
        },
      );
      await t.test(
        "omissions require explicit watermarked-draft acknowledgement; foreign revisions are concealed",
        async () => {
          // Without the acknowledgement the file asked for is a finished one, which a document typed by
          // hand never makes: no questions say what it must hold.
          await assert.rejects(
            () => requestExport(a, doc.id, randomUUID(), { ...request, acknowledgeDraft: false }),
            { status: 422, message: /typed by hand is made as a marked draft/ },
          );
          await assert.rejects(() => requestExport(b, doc.id, randomUUID(), request), { status: 404 });
          await assert.rejects(() => listExports(b, doc.id), { status: 404 });
          await assert.rejects(() => getExport(b, docxId), { status: 404 });
          await assert.rejects(() => downloadExport(b, docxId), { status: 404 });
        },
      );
      await t.test(
        "database composite constraints reject forged cross-workspace revisions and files",
        async () => {
          await assert.rejects(() =>
            db.insert(valoDocumentRevisions).values({
              id: randomUUID(),
              workspaceId: b.workspaceId,
              documentId: doc.id,
              revision: 9,
              title: "Synthetic forbidden",
              content: input.content,
              contentHash: doc.contentHash,
              actorId: b.identityId,
            }),
          );
          await assert.rejects(() =>
            db.insert(valoFileAssets).values({
              id: randomUUID(),
              workspaceId: b.workspaceId,
              jobId: docxId,
              objectKey: "forbidden",
              checksum: "0",
              size: 1,
              mime: "text/plain",
            }),
          );
        },
      );
      await t.test("old immutable revision is used after the current draft changes", async () => {
        const changed = structuredClone(input);
        changed.content.blocks[0]!.text = "CURRENT REVISION SHOULD NOT BE EXPORTED";
        const latest = await saveDocument(a, doc.id, { ...changed, expectedRevision: 1 });
        assert.equal(latest.revision, 2);
        await render(docxId);
        const file = await downloadExport(a, docxId);
        const xml = strFromU8(unzipSync(file.bytes)["word/document.xml"]!);
        assert.ok(xml.includes("ORIGINAL REVISION"));
        assert.ok(!xml.includes("CURRENT REVISION SHOULD NOT BE EXPORTED"));
        assert.ok(xml.includes("₦12,345.67"));
        assert.equal((await getExport(a, docxId)).job.sourceHash, doc.contentHash);
        assert.equal((await getDocument(a, doc.id)).revision, 2);
      });
      // EDT-005: "final export blocks mandatory omissions or requires a deliberately watermarked
      // incomplete draft; never invent legal names, addresses or signatures."
      await t.test(
        "a finished file is made only of a complete saved version, without the draft notice and beside its marked draft, and the worker refuses one of an incomplete version",
        async () => {
          const word = async (jobId: string) =>
            strFromU8(unzipSync((await downloadExport(a, jobId)).bytes)["word/document.xml"]!);
          // An invoice made from its questions with every answer given: complete.
          const done = await createDocument(a, {
            title: "Synthetic finished invoice",
            content: compileGuidedContent(everyAnswer(emptyGuidedData("TPL-01"), GUIDED_SPECS_V1["TPL-01"])),
          });
          const asked = { revisionId: done.revisionId, format: "docx", acknowledgeDraft: false };
          const finished = await requestExport(a, done.id, randomUUID(), asked);
          assert.equal(finished.finished, true);
          // The same request again is the same file; its marked draft is another.
          assert.equal((await requestExport(a, done.id, randomUUID(), asked)).id, finished.id);
          const marked = await requestExport(a, done.id, randomUUID(), { ...asked, acknowledgeDraft: true });
          assert.equal(marked.finished, false);
          assert.notEqual(marked.id, finished.id);
          await render(finished.id);
          const printed = await word(finished.id);
          assert.ok(!printed.includes("INCOMPLETE DRAFT"));
          assert.ok(printed.includes("Prepared with Valo from the details the business entered."));
          assert.ok(printed.includes("Saved version 1"));
          await render(marked.id);
          assert.ok((await word(marked.id)).includes("INCOMPLETE DRAFT"));

          // An invoice with its questions unanswered makes only a marked draft.
          const partial = await createDocument(a, {
            title: "Synthetic unfinished invoice",
            content: compileGuidedContent(emptyGuidedData("TPL-01")),
          });
          await assert.rejects(
            () => requestExport(a, partial.id, randomUUID(), { ...asked, revisionId: partial.revisionId }),
            { status: 422, message: /not complete yet/ },
          );
          // A finished job of that version written some other way: the worker checks again before it
          // renders, and the job fails at once, with no retry.
          const forged = randomUUID();
          await db.insert(valoExportJobs).values({
            id: forged,
            workspaceId: a.workspaceId,
            documentId: partial.id,
            revisionId: partial.revisionId,
            revision: 1,
            format: "docx",
            renderVersion: RENDER_VERSION,
            sourceHash: partial.contentHash,
            finished: true,
            requestedBy: a.identityId,
            queueId: randomUUID(),
          });
          await assert.rejects(() => render(forged), /DOCUMENT_INCOMPLETE/);
          const refused = (await getExport(a, forged)).job;
          assert.equal(refused.status, "failed");
          assert.equal(refused.errorCode, "DOCUMENT_INCOMPLETE");
          assert.equal(refused.attempts, 1);
        },
      );
      await t.test(
        "a Word file that fails the check Word makes is not stored: its job fails at once and says why",
        async () => {
          // EDT-006 (docs/architecture/editor.md, slice 3). The renderer here leaves out the file's
          // styles, which its main document still points to: Word would refuse it.
          const checked = await createDocument(a, { ...syntheticDocument, title: "Synthetic Word check" });
          const job = await requestExport(a, checked.id, randomUUID(), {
            revisionId: checked.revisionId,
            format: "docx",
            acknowledgeDraft: true,
          });
          const current = (await getExport(a, job.id)).job;
          const withoutStyles: typeof renderDocument = async (...args) => {
            const parts = unzipSync(new Uint8Array(await renderDocument(...args)));
            delete parts["word/styles.xml"];
            return Buffer.from(zipSync(parts));
          };
          await assert.rejects(
            () => executeExport(job.id, a.workspaceId, current.queueId, undefined, undefined, withoutStyles),
            /WORD_FILE_CHECK_FAILED/,
          );
          const refused = (await getExport(a, job.id)).job;
          assert.equal(refused.status, "failed");
          assert.equal(refused.errorCode, "WORD_FILE_CHECK_FAILED");
          assert.equal(refused.attempts, 1);
          // Nothing was stored for it: no file and no object, kept or pending.
          assert.deepEqual(
            await db.select().from(valoFileAssets).where(eq(valoFileAssets.jobId, job.id)),
            [],
          );
          assert.deepEqual(
            await db.select().from(valoExportObjects).where(eq(valoExportObjects.jobId, job.id)),
            [],
          );
        },
      );
      await t.test(
        `private object ${portable ? "" : "denies anonymous access, "}has a verified checksum, is never returned as a raw key and is never overwritten`,
        async () => {
          const row = await getExport(a, docxId);
          assert.ok(row.asset);
          if (!portable)
            assert.ok([401, 403, 404].includes(await anonymousPrivateFileStatus(row.asset!.objectKey)));
          const file = await downloadExport(a, docxId);
          assert.equal(fileChecksum(file.bytes), row.asset!.checksum);
          assert.equal(file.bytes.length, row.asset!.size);
          const visible = JSON.stringify(await listExports(a, doc.id));
          assert.ok(!visible.includes(row.asset!.objectKey));
          assert.ok(!visible.includes("requestedBy"));
          await assert.rejects(
            () => writePrivateFile(row.asset!.objectKey, Buffer.from("different retry bytes")),
            /PRIVATE_FILE_KEY_ALREADY_WRITTEN/,
          );
          assert.equal(
            fileChecksum((await downloadExport(a, docxId)).bytes),
            row.asset!.checksum,
            "original bytes were not overwritten",
          );
        },
      );
      await t.test(
        "real PDF is A4, multipage and text-readable with the same revision and naira glyph",
        async () => {
          const job = await requestExport(a, doc.id, randomUUID(), { ...request, format: "pdf" });
          pdfId = job.id;
          await render(pdfId);
          const file = await downloadExport(a, pdfId);
          assert.equal(file.bytes.subarray(0, 5).toString(), "%PDF-");
          const pdfPath = join(temp, "synthetic.pdf");
          await writeFile(pdfPath, file.bytes);
          const { stdout: info } = await promisify(execFile)("pdfinfo", [pdfPath]);
          assert.match(info, /Page size:\s+[\d.]+\s+x\s+[\d.]+\s+pts \(A4\)/i);
          const dimensions = info.match(/Page size:\s+([\d.]+)\s+x\s+([\d.]+)/)!;
          // The renderer draws A4 at 595.28 by 841.89 points; the margin allows for a reader's rounding and
          // admits no other paper size.
          assert.ok(
            Math.abs(Number(dimensions[1]) - 595.28) < 1.5 && Math.abs(Number(dimensions[2]) - 841.89) < 1.5,
          );
          assert.ok(Number(info.match(/Pages:\s+(\d+)/)?.[1]) >= 2);
          await promisify(execFile)("pdftotext", [pdfPath, join(temp, "text.txt")]);
          const text = await readFile(join(temp, "text.txt"), "utf8");
          assert.ok(text.includes("₦12,345.67"));
          assert.ok(text.includes("ORIGINAL REVISION"));
          assert.ok(text.includes("Saved version 1"));
          assert.ok(text.includes("INCOMPLETE DRAFT"));
        },
      );
      await t.test("ready delivery is idempotent and suspended memberships cannot read files", async () => {
        await render(docxId);
        const events = await db
          .select()
          .from(valoEvents)
          .where(and(eq(valoEvents.entityId, docxId), eq(valoEvents.action, "export.ready")));
        assert.equal(events.length, 1);
        await db
          .update(valoMemberships)
          .set({ active: "no" })
          .where(eq(valoMemberships.workspaceId, a.workspaceId));
        await assert.rejects(() => downloadExport(a, docxId), { status: 404 });
        await assert.rejects(() => requestExport(a, doc.id, randomUUID(), request), { status: 404 });
        await db
          .update(valoMemberships)
          .set({ active: "yes" })
          .where(eq(valoMemberships.workspaceId, a.workspaceId));
      });
      await t.test(
        "failed integrity checks exhaust bounded attempts, never create ready files, and support explicit retry",
        async () => {
          const bad = await createDocument(a, syntheticDocument);
          const job = await requestExport(a, bad.id, randomUUID(), {
            ...request,
            revisionId: bad.revisionId,
          });
          await db
            .update(valoDocumentRevisions)
            .set({ contentHash: "corrupt-test-hash" })
            .where(eq(valoDocumentRevisions.id, bad.revisionId));
          for (let i = 0; i < 3; i++) await assert.rejects(() => render(job.id), /REVISION_INTEGRITY_FAILED/);
          assert.equal((await getExport(a, job.id)).job.status, "failed");
          await assert.rejects(() => downloadExport(a, job.id), { status: 404 });
          await db
            .update(valoDocumentRevisions)
            .set({ contentHash: bad.contentHash })
            .where(eq(valoDocumentRevisions.id, bad.revisionId));
          const oldQueueId = (await getExport(a, job.id)).job.queueId;
          assert.equal((await retryExport(a, job.id)).status, "queued");
          await executeExport(job.id, a.workspaceId, oldQueueId);
          assert.equal((await getExport(a, job.id)).job.attempts, 0, "obsolete retry generation did not run");
          await render(job.id);
          assert.equal((await getExport(a, job.id)).job.status, "ready");
        },
      );
      await t.test(
        "actual worker process can stop abruptly; jobs committed while it is absent survive restart",
        async () => {
          worker = spawn(process.execPath, [...workerImports, "src/workers/export-worker.ts"], {
            cwd: process.cwd(),
            env: { ...process.env, NODE_ENV: "development" },
            stdio: "ignore",
          });
          await new Promise((resolve) => setTimeout(resolve, 1800));
          assert.equal(worker.exitCode, null);
          await stopWorker();
          const pending = await createDocument(a, {
            ...syntheticDocument,
            title: "Synthetic worker restart proof",
          });
          const job = await requestExport(a, pending.id, randomUUID(), {
            revisionId: pending.revisionId,
            format: "docx",
            acknowledgeDraft: true,
          });
          assert.equal((await getExport(a, job.id)).job.status, "queued");
          worker = spawn(process.execPath, [...workerImports, "src/workers/export-worker.ts"], {
            cwd: process.cwd(),
            env: { ...process.env, NODE_ENV: "development" },
            stdio: "ignore",
          });
          const deadline = Date.now() + 30000;
          while (Date.now() < deadline && (await getExport(a, job.id)).job.status !== "ready")
            await new Promise((resolve) => setTimeout(resolve, 250));
          assert.equal((await getExport(a, job.id)).job.status, "ready");
          const queueRow = await db.execute(
            sql`select count(*)::int as n from valo_jobs.job where id = ${(await getExport(a, job.id)).job.queueId}::uuid`,
          );
          assert.equal(queueRow.rows[0]!.n, 1);
        },
      );
    } finally {
      await stopWorker();
      const files = await db
        .select()
        .from(valoFileAssets)
        .where(inArray(valoFileAssets.workspaceId, workspaces));
      for (const file of files) await deletePrivateFile(file.objectKey);
      const objects = await db
        .select()
        .from(valoExportObjects)
        .where(inArray(valoExportObjects.workspaceId, workspaces));
      for (const object of objects) await deletePrivateFile(object.objectKey);
      await db.delete(valoExportObjects).where(inArray(valoExportObjects.workspaceId, workspaces));
      await db.delete(valoFileAssets).where(inArray(valoFileAssets.workspaceId, workspaces));
      await db.delete(valoExportRequests).where(inArray(valoExportRequests.workspaceId, workspaces));
      await db.delete(valoExportJobs).where(inArray(valoExportJobs.workspaceId, workspaces));
      await db.delete(valoEvents).where(inArray(valoEvents.workspaceId, workspaces));
      await db.delete(valoDocumentRevisions).where(inArray(valoDocumentRevisions.workspaceId, workspaces));
      await db.delete(valoDocuments).where(inArray(valoDocuments.workspaceId, workspaces));
      await db.delete(valoProfileVersions).where(inArray(valoProfileVersions.workspaceId, workspaces));
      await db.delete(valoMemberships).where(inArray(valoMemberships.workspaceId, workspaces));
      await db.delete(valoWorkspaces).where(inArray(valoWorkspaces.id, workspaces));
      await rm(temp, { recursive: true, force: true });
      await pool.end();
    }
  },
);
