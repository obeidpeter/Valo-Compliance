import { and, eq } from "drizzle-orm";
import { digest, sha256 } from "@workspace/valo-core";
import { FormTextError, parseFormText } from "@workspace/valo-core/form-text";
import { ActOnManualLibraryBody, SaveManualLibraryDraftBody } from "@workspace/api-zod";
import type { SourceStaffActor } from "../sources";
import { ValoProblem } from "../../platform/valo-problem";
import type { EditorialFile } from "./files";
import {
  conflict,
  isManualTemplate,
  metadataColumns,
  missing,
  registeredTemplate,
  sectors,
} from "./library-rows";
import { entryDetails, guidanceRecord, hasControlCharacters, normalize } from "./entry-checks";
import { recordChange } from "./library-currency";
import { detail, latestRevision, withEditor } from "./library-editor";

export async function saveManualDraft(actor: SourceStaffActor, itemId: string, value: unknown) {
  const { readEditorialUpload, wordFromText } = await import("./files");
  const input = SaveManualLibraryDraftBody.strict().parse(value);
  const title = input.title.trim();
  if (!title || hasControlCharacters(title)) throw new ValoProblem(422, "Enter a title on one line.");
  if (isManualTemplate(input.kind)) {
    const registered = registeredTemplate(title);
    if (registered && (registered.access === "premium") !== (input.kind === "premium_template"))
      throw new ValoProblem(422, "Choose the access level registered for this template.");
  }
  // A template's form text, for its fill-in form: read now, so that only text the forms can fill is
  // saved. Empty means the version has none.
  const formText = input.formText?.trim() ? normalize(input.formText) : null;
  if (formText !== null) {
    if (!isManualTemplate(input.kind))
      throw new ValoProblem(422, "Only a template has form text. Clear the form text to save this item.");
    try {
      parseFormText(formText);
    } catch (error) {
      if (!(error instanceof FormTextError)) throw error;
      throw new ValoProblem(
        422,
        `The form text cannot be read at line ${error.line}: ${error.reason}. Correct it, then save again.`,
      );
    }
  }
  const details = entryDetails(input);
  const record = guidanceRecord(input);
  const premium = input.kind === "premium_template";
  if (premium && (input.fileMode === "text" || !input.body.trim() || input.body.trim().length > 600))
    throw new ValoProblem(
      422,
      "Choose a template file and enter a separate public description of up to 600 characters.",
    );
  if (
    (input.industry !== null && !sectors.has(input.industry)) ||
    ((input.kind === "industry_introduction" || input.kind === "industry_pack") && !input.industry)
  )
    throw new ValoProblem(422, "Choose a listed industry for this item.");
  if (
    (input.fileMode === "upload") !== Boolean(input.upload) ||
    (input.fileMode === "keep" && !isManualTemplate(input.kind))
  )
    throw new ValoProblem(422, "Choose text, an uploaded file, or the saved template file.");
  const upload = input.upload
    ? await readEditorialUpload(input.upload.format, input.upload.base64)
    : undefined;
  const body = normalize(input.body || upload?.text || "");
  if (!body || body.length > 60000 || hasControlCharacters(body, true))
    throw new ValoProblem(
      422,
      "Provide readable text of up to 60,000 characters. For a scanned file, paste its text or a template description.",
    );
  return withEditor(
    actor,
    async (tx) => {
      const { valoManualLibrary: t } = await import("@workspace/db");
      const latest = await latestRevision(tx, itemId);
      if (latest && latest.kind !== input.kind)
        throw new ValoProblem(409, "The content type is fixed when the first draft is saved.");
      let file: EditorialFile | undefined;
      if (isManualTemplate(input.kind)) {
        if (input.fileMode === "keep") {
          const [base] = await tx
            .select({ bytes: t.fileBytes, format: t.fileFormat })
            .from(t)
            .where(and(eq(t.itemId, itemId), eq(t.version, input.baseVersion)));
          if (!base?.bytes || !base.format) throw new ValoProblem(422, "Choose a file for this template.");
          file = { bytes: base.bytes, format: base.format };
        } else file = upload?.file ?? wordFromText(title, body);
      }
      // Form text joins the digest only when present, so every earlier revision keeps its digest.
      const hash = digest({
        kind: input.kind,
        industry: input.industry,
        title,
        body,
        fileFormat: file?.format ?? null,
        fileHash: file ? sha256(file.bytes) : null,
        ...(formText === null ? {} : { formText }),
        // So do the entry details, each one only when given (docs/architecture/library-entries.md), and a
        // regulatory article's record (docs/architecture/guidance-record.md).
        ...Object.fromEntries(Object.entries(details).filter(([, detail]) => detail !== null)),
        ...Object.fromEntries(Object.entries(record).filter(([, field]) => field !== null)),
      });
      const [retry] = await tx.select(metadataColumns(t)).from(t).where(eq(t.id, input.requestId));
      if (retry) {
        if (
          retry.itemId !== itemId ||
          retry.version !== input.baseVersion + 1 ||
          retry.createdBy !== actor.identityId ||
          retry.digest !== hash ||
          latest?.id !== retry.id
        )
          throw conflict();
        return detail(tx, retry);
      }
      if ((latest?.version ?? 0) !== input.baseVersion) throw conflict();
      const [row] = await tx
        .insert(t)
        .values({
          id: input.requestId,
          itemId,
          version: input.baseVersion + 1,
          slug: "manual-" + itemId,
          kind: input.kind,
          industry: input.industry,
          title,
          body,
          digest: hash,
          fileFormat: file?.format ?? null,
          fileBytes: file?.bytes ?? null,
          formText,
          ...details,
          ...record,
          createdBy: actor.identityId,
        })
        .returning(metadataColumns(t));
      return detail(tx, row!);
    },
    itemId,
  );
}
export async function actOnManualRevision(actor: SourceStaffActor, itemId: string, value: unknown) {
  const input = ActOnManualLibraryBody.strict().parse(value);
  return withEditor(
    actor,
    async (tx) => {
      const { valoManualLibrary: t } = await import("@workspace/db");
      const latest = await latestRevision(tx, itemId);
      if (!latest) throw missing();
      if (latest.kind === "regulatory_article")
        throw new ValoProblem(
          409,
          "This regulatory article stays in draft until the owner checks its sources.",
        );
      const [target] = await tx
        .select(metadataColumns(t))
        .from(t)
        .where(and(eq(t.itemId, itemId), eq(t.version, input.version)));
      if (!target || target.digest !== input.digest) throw conflict();
      const closed = { closedBy: actor.identityId, closedAt: new Date() };
      if (input.action === "publish") {
        if (target.id !== latest.id) throw conflict();
        if (target.state === "published") return detail(tx, latest);
        if (target.state !== "draft") throw conflict();
        // The database releases a template only with these details; say so before it refuses.
        if (
          isManualTemplate(target.kind) &&
          (target.purpose === null || target.limits === null || target.aiDrafted === null)
        )
          throw new ValoProblem(
            422,
            "Say what this template is for, give its limits and say whether AI drafted it, then save it again before you publish it.",
          );
        // A version that follows an earlier release says what changed: the note is written first, so that
        // the release and the notices it writes carry it (docs/architecture/guidance-currency.md, slice 3).
        await recordChange(tx, target, input.change, actor.identityId);
        await tx
          .update(t)
          .set({ ...closed, state: "replaced" })
          .where(and(eq(t.itemId, itemId), eq(t.state, "published")));
        await tx
          .update(t)
          .set({ state: "published", publishedBy: actor.identityId, publishedAt: new Date() })
          .where(eq(t.id, target.id));
      } else {
        if (target.state === "withdrawn") return detail(tx, latest);
        if (target.state !== "published") throw conflict();
        // A withdrawal records why, and the customers who bought or used the version are told it: the
        // reason is written first, so that the notices the withdrawal writes carry it
        // (docs/architecture/editions.md, slice 3).
        const reason = input.reason?.trim() ?? "";
        if (reason.length < 20)
          throw new ValoProblem(
            422,
            "Say why this version is withdrawn, in 20 to 1,000 characters. The customers who bought or used it see this reason.",
          );
        const { valoManualWithdrawals } = await import("@workspace/db");
        await tx
          .insert(valoManualWithdrawals)
          .values({ edition: target.id, reason, recordedBy: actor.identityId });
        await tx
          .update(t)
          .set({ ...closed, state: "withdrawn" })
          .where(eq(t.id, target.id));
      }
      return detail(tx, (await latestRevision(tx, itemId))!);
    },
    itemId,
  );
}
