import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { sha256 } from "@workspace/valo-core";
import { LoadRetainedDraftsBody } from "@workspace/api-zod";
import type { SourceStaffActor } from "../sources";
import { ValoProblem } from "../../platform/valo-problem";
import type { Revision } from "./library-rows";
import { getManualRevision, withEditor } from "./library-editor";
import { saveManualDraft } from "./library-drafts";
import { releasedManualEntries } from "./released-entries";

/** How many retained drafts one request files. The screen asks again until none is left, so no
 * single request runs long. */
export const RETAINED_DRAFTS_PER_REQUEST = 20;
type RetainedState = "not_in_library" | Revision["state"];

/**
 * Where each draft kept in the repository stands in the library: not filed yet, or the state of the
 * library item it was filed as, or found under (the same kind and title, or for an introduction or a
 * pack the same industry), whether a published version is on the site now, and for a regulatory
 * guide its latest source check.
 */
export async function retainedDraftStatus(actor: SourceStaffActor) {
  const { retainedDrafts, retainedItemId } = await import("./retained");
  const { proposedFormText } = await import("./form-text-maps");
  const drafts = await retainedDrafts();
  // The form text proposed for each template that has a map, by its hash.
  const proposals = new Map<string, string>();
  for (const draft of drafts)
    if (draft.template) {
      const proposal = await proposedFormText(draft.retainedId);
      if (proposal !== null) proposals.set(draft.retainedId, sha256(proposal));
    }
  const { library, liveVersions, checks } = await withEditor(actor, async (tx, assignmentId) => {
    await tx.execute(
      sql`insert into valo_staff_access_audit(id,assignment_id,actor_id,area,object,reason) values(gen_random_uuid(),${assignmentId}::uuid,${actor.identityId},'content','manual_library:retained','Read retained draft status with active content role and recent MFA')`,
    );
    const { valoManualLibrary: t, valoManualRegulatoryChecks: c } = await import("@workspace/db");
    // Hash formText only on the latest revision per item (avoiding a full historical table scan).
    const library = await tx
      .selectDistinctOn([t.itemId], {
        itemId: t.itemId,
        version: t.version,
        kind: t.kind,
        title: t.title,
        industry: t.industry,
        state: t.state,
        formTextSha256: sql<string | null>`encode(sha256(convert_to(${t.formText}, 'UTF8')), 'hex')`,
        hasDetails: sql<boolean>`${t.purpose} IS NOT NULL`,
        hasRecord: sql<boolean>`${t.appliesTo} IS NOT NULL`,
      })
      .from(t)
      .orderBy(t.itemId, desc(t.version));
    const liveVersions = await tx
      .select({ itemId: t.itemId, version: t.version })
      .from(t)
      .where(eq(t.state, "published"));
    const checks = await tx
      .selectDistinctOn([c.candidateId], {
        candidateId: c.candidateId,
        checkedAt: c.checkedAt,
        holds: c.holds,
        sources: c.sources,
      })
      .from(c)
      .orderBy(c.candidateId, desc(c.checkedAt), desc(c.id));
    return { library, liveVersions, checks };
  });
  const liveByItem = new Map(liveVersions.map((row) => [row.itemId, row.version]));
  const items = new Map<string, { itemId: string; latest: (typeof library)[number]; live: number | null }>();
  for (const row of library) {
    items.set(row.itemId, { itemId: row.itemId, latest: row, live: liveByItem.get(row.itemId) ?? null });
  }
  const shownItems = new Set((await releasedManualEntries({ summaryOnly: true })).map((row) => row.itemId));
  const sameIndustry = (kind: string) => kind === "industry_introduction" || kind === "industry_pack";
  const status = drafts.map((draft) => {
    const own = items.get(retainedItemId(draft.retainedId));
    const found =
      own ??
      [...items.values()]
        .filter(
          ({ latest }) =>
            latest.kind === draft.kind &&
            (sameIndustry(draft.kind)
              ? latest.industry === draft.industry
              : latest.title.toLowerCase() === draft.title.toLowerCase()),
        )
        .sort((a, b) => Number(b.live !== null) - Number(a.live !== null))[0];
    const check = checks.find((row) => row.candidateId === draft.retainedId);
    const validThrough = check?.sources
      .map((source) => source.validThrough)
      .sort()
      .at(0);
    const state: RetainedState = !found
      ? "not_in_library"
      : found.live !== null
        ? "published"
        : found.latest.state;
    const proposal = proposals.get(draft.retainedId);
    return {
      retainedId: draft.retainedId,
      kind: draft.kind,
      title: draft.title,
      industry: draft.industry,
      itemId: found?.itemId ?? null,
      state,
      version: found?.latest.version ?? null,
      liveVersion: found?.live ?? null,
      shown: Boolean(found && shownItems.has(found.itemId)),
      // Whether the item's latest version carries the form text proposed for its fill-in form.
      formText: !proposal
        ? null
        : found?.latest.formTextSha256 === proposal
          ? ("filed" as const)
          : ("proposed" as const),
      // Whether the item's latest version says what it is for, its limits and how it was written.
      // A template without them waits for the details proposed for it.
      details: !draft.template ? null : found?.latest.hasDetails ? ("filed" as const) : ("proposed" as const),
      // Whether a regulatory guide's latest version says whom it applies to, and if not, whether its
      // draft does (docs/architecture/guidance-record.md). A Content editor writes it for the others.
      record:
        draft.kind !== "regulatory_article"
          ? null
          : found?.latest.hasRecord
            ? ("filed" as const)
            : draft.record?.appliesTo
              ? ("proposed" as const)
              : ("unwritten" as const),
      sourceCheck:
        draft.kind === "regulatory_article" && check
          ? {
              checkedAt: check.checkedAt.toISOString(),
              holds: check.holds.length,
              validThrough: validThrough ?? null,
            }
          : null,
    };
  });
  return {
    items: status,
    notInLibrary: status.filter((item) => item.state === "not_in_library").length,
    published: status.filter((item) => item.state === "published").length,
    shown: status.filter((item) => item.shown).length,
  };
}

/** The filed templates whose latest version lacks the form text proposed for them. */
const withoutFormText = (status: Awaited<ReturnType<typeof retainedDraftStatus>>) =>
  status.items.filter((item) => item.formText === "proposed" && item.itemId !== null);
/** The filed templates whose latest version lacks its entry details. */
const withoutDetails = (status: Awaited<ReturnType<typeof retainedDraftStatus>>) =>
  status.items.filter((item) => item.details === "proposed" && item.itemId !== null);
/** The filed regulatory guides whose latest version does not say whom it applies to, while their
 * draft does. */
const withoutRecord = (status: Awaited<ReturnType<typeof retainedDraftStatus>>) =>
  status.items.filter((item) => item.record === "proposed" && item.itemId !== null);
/** The entry details a template filed from its retained draft is given, as a draft gives them. */
async function proposedDetails(retainedId: string) {
  const { RETAINED_ENTRY_DETAILS } = await import("./retained-entry-details");
  const { retainedItemId } = await import("./retained");
  const proposal = RETAINED_ENTRY_DETAILS[retainedId];
  if (!proposal) return {};
  return {
    purpose: proposal.purpose,
    needs: proposal.needs.join("\n"),
    limits: proposal.limits,
    relatedItems: proposal.guides.map(retainedItemId),
    // The intake manifest records that the retained drafts were written in a ChatGPT conversation.
    aiDrafted: true,
  };
}
/** A revision's entry details and record, as a new draft version of it carries them forward. */
const keptDetails = (latest: Awaited<ReturnType<typeof getManualRevision>>) => ({
  purpose: latest.purpose,
  needs: latest.needs,
  limits: latest.limits,
  relatedItems: latest.relatedItems,
  aiDrafted: latest.aiDrafted,
});
const keptRecord = (latest: Awaited<ReturnType<typeof getManualRevision>>) => ({
  appliesTo: latest.appliesTo,
  actionEvidence: latest.actionEvidence,
  relatedTemplates: latest.relatedTemplates,
});

/**
 * Files the next retained drafts that are not in the library as private drafts, through the same
 * draft check as an editor's own (`saveManualDraft`), under the editor who asked. A template gets the
 * reviewed route's blank Word master, made from the same section, and the form text proposed for its
 * fill-in form, if a map is written for it, and the entry details proposed for it
 * (`retained-entry-details.ts`). With `form_text`, files instead a new draft version of each filed
 * template whose latest version lacks its proposed form text, keeping that version's title, text, file
 * and entry details; with `details`, one of each filed template whose latest version lacks its entry
 * details, with the details proposed for it; with `record`, one of each filed regulatory guide whose
 * latest version does not say whom it applies to, with the record its draft's editorial lines give
 * (`retained-guidance-record.ts`). A guide is filed with that record too. Nothing is published: each
 * draft waits for an editor to preview and publish it, and a regulatory guide for the owner's source
 * check and sign-off.
 */
export async function loadRetainedDrafts(actor: SourceStaffActor, value: unknown) {
  const { load } = LoadRetainedDraftsBody.strict().parse(value);
  const { retainedDrafts, retainedItemId, retainedTemplateFile } = await import("./retained");
  const { proposedFormText } = await import("./form-text-maps");
  const before = await retainedDraftStatus(actor);
  const loaded: string[] = [];
  const drafts = new Map((await retainedDrafts()).map((draft) => [draft.retainedId, draft]));
  if (load === "form_text" || load === "details" || load === "record") {
    const waiting =
      load === "form_text" ? withoutFormText : load === "details" ? withoutDetails : withoutRecord;
    for (const item of waiting(before).slice(0, RETAINED_DRAFTS_PER_REQUEST)) {
      const latest = await getManualRevision(actor, item.itemId!);
      try {
        // A new draft version keeps the latest one's title, text and file, and its form text, entry
        // details and record unless they are what this request files.
        await saveManualDraft(actor, latest.itemId, {
          requestId: randomUUID(),
          baseVersion: latest.version,
          title: latest.title,
          kind: latest.kind,
          industry: latest.industry,
          body: latest.body,
          fileMode: latest.fileFormat ? "keep" : "text",
          formText: load === "form_text" ? await proposedFormText(item.retainedId) : latest.formText,
          ...(load === "details" ? await proposedDetails(item.retainedId) : keptDetails(latest)),
          ...(load === "record" ? drafts.get(item.retainedId)!.record! : keptRecord(latest)),
        });
        loaded.push(item.retainedId);
      } catch (error) {
        // Another editor saved a version a moment ago: the next request sees it.
        if (!(error instanceof ValoProblem && error.status === 409)) throw error;
      }
    }
    const status = await retainedDraftStatus(actor);
    return { loaded, remaining: waiting(status).length, status };
  }
  for (const item of before.items
    .filter((entry) => entry.state === "not_in_library")
    .slice(0, RETAINED_DRAFTS_PER_REQUEST)) {
    const draft = drafts.get(item.retainedId)!;
    const file = draft.template ? await retainedTemplateFile(draft.template) : undefined;
    const formText = draft.template ? await proposedFormText(draft.retainedId) : null;
    try {
      await saveManualDraft(actor, retainedItemId(draft.retainedId), {
        requestId: randomUUID(),
        baseVersion: 0,
        title: draft.title,
        kind: draft.kind,
        industry: draft.industry,
        body: draft.body,
        fileMode: file ? "upload" : "text",
        ...(file ? { upload: { format: "docx", base64: file.toString("base64") } } : {}),
        ...(formText === null ? {} : { formText }),
        ...(draft.template ? await proposedDetails(draft.retainedId) : {}),
        ...draft.record,
      });
      loaded.push(draft.retainedId);
    } catch (error) {
      // Another editor filed the same draft a moment ago: it is in the library either way.
      if (!(error instanceof ValoProblem && error.status === 409)) throw error;
    }
  }
  const status = await retainedDraftStatus(actor);
  return { loaded, remaining: status.notInLibrary, status };
}
