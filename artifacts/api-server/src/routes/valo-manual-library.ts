import express, { Router, type Request, type Response } from "express";
import { z } from "zod";
import {
  CreatePremiumManualTemplateDraftResponse,
  DecideOwnerGuidanceResponse,
  RefreshOwnerGuidanceResponse,
  GetManualLibraryRevisionResponse,
  ListManualLibraryQueryParams,
  RecordManualLibraryReviewResponse,
  HoldManualLibraryEntryResponse,
  LiftOwnerGuidanceHoldResponse,
  ListManualLibraryResponse,
  ListOwnerGuidanceResponse,
  ListRetainedDraftsResponse,
  LoadRetainedDraftsResponse,
} from "@workspace/api-zod";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { mutationOriginFor, sameOriginMutation } from "../middlewares/valo-identity";
import { requestComplexityLimit } from "../platform/request-complexity";
import { exportMime } from "../lib/valo-render";
import { safeAttachmentDisposition } from "../lib/safe-attachment";
import { consumeQuota, quotaSubjectHash } from "../lib/valo-quota";
import { setting } from "../platform/settings";
import { createPurchasedManualTemplateDraft } from "../modules/documents";
import type { SourceStaffActor } from "../modules/sources";
import {
  listOwnerGuidance,
  decideOwnerGuidance,
  liftOwnerGuidanceHold,
  refreshOwnerSources,
} from "../modules/manual-guidance";
import {
  authorizeManualEditor,
  listManualLibrary,
  getManualRevision,
  saveManualDraft,
  actOnManualRevision,
  recordManualReview,
  holdManualEntry,
  privateManualFile,
  releasedManualFile,
  purchasedManualFile,
  purchasedManualPdf,
  retainedDraftStatus,
  loadRetainedDrafts,
} from "../modules/manual-library";

const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
function sendManualFile(res: Response, file: Awaited<ReturnType<typeof releasedManualFile>>) {
  res.set({
    "Content-Type": exportMime[file.format],
    "Content-Disposition": safeAttachmentDisposition(file.filename),
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  });
  res.send(file.bytes);
}
/** Mounted after workspace identity resolution, on the scoped customer connection. */
export const premiumManualTemplateRouter = Router()
  .get("/workspace/manual-premium-templates/:id/download", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    sendManualFile(res, await purchasedManualFile(res.locals.valoActor, uuid.parse(req.params.id)));
  })
  .get("/workspace/manual-premium-templates/:id/files/pdf", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    const quota = await consumeQuota(
      "export-create",
      quotaSubjectHash(setting("SESSION_SECRET"), "user", res.locals.valoActor.identityId),
    );
    if (!quota.allowed) {
      res.setHeader("Retry-After", String(quota.retryAfter));
      res.status(429).json({
        code: "EXPORT_RATE_LIMIT",
        retryAfter: quota.retryAfter,
        error: "Too many files asked for in a short time. Wait a moment and try again.",
      });
      return;
    }
    sendManualFile(res, await purchasedManualPdf(res.locals.valoActor, uuid.parse(req.params.id)));
  })
  .post("/workspace/manual-premium-templates/:id/draft", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    res
      .status(201)
      .json(
        CreatePremiumManualTemplateDraftResponse.parse(
          await createPurchasedManualTemplateDraft(res.locals.valoActor, uuid.parse(req.params.id)),
        ),
      );
  });
export function createManualLibraryRouter(
  authenticate: (req: Request) => Promise<SourceStaffActor> = verifiedStaffSession,
) {
  const router = Router();
  router.use("/admin/owner-guidance", async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.locals.guidanceOwner = res.locals.verifiedStaff ?? (await authenticate(req));
    next();
  });
  router.get("/admin/owner-guidance", async (req, res) => {
    const page = z.coerce.number().int().min(1).max(10000).default(1).parse(req.query.page);
    res.json(ListOwnerGuidanceResponse.parse(await listOwnerGuidance(res.locals.guidanceOwner, page)));
  });
  router.post("/admin/owner-guidance/:id/source-check", sameOriginMutation, async (req, res) => {
    res.json(
      RefreshOwnerGuidanceResponse.parse(
        await refreshOwnerSources(res.locals.guidanceOwner, uuid.parse(req.params.id), req.body),
      ),
    );
  });
  router.post("/admin/owner-guidance/:id/decisions", sameOriginMutation, async (req, res) => {
    const result = await decideOwnerGuidance(res.locals.guidanceOwner, uuid.parse(req.params.id), req.body);
    res.json(DecideOwnerGuidanceResponse.parse(result));
  });
  router.post("/admin/owner-guidance/:id/hold-lifts", sameOriginMutation, async (req, res) => {
    const result = await liftOwnerGuidanceHold(res.locals.guidanceOwner, uuid.parse(req.params.id), req.body);
    res.json(LiftOwnerGuidanceHoldResponse.parse(result));
  });
  router.use("/admin/manual-library", async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    res.locals.manualEditor = res.locals.verifiedStaff ?? (await authenticate(req));
    next();
  });
  router.get("/admin/manual-library", async (req, res) => {
    const query = ListManualLibraryQueryParams.parse(req.query);
    res.json(ListManualLibraryResponse.parse(await listManualLibrary(res.locals.manualEditor, query)));
  });
  // The drafts kept in the repository, before the item routes so their name is not read as an item.
  router.get("/admin/manual-library/retained", async (_req, res) => {
    res.json(ListRetainedDraftsResponse.parse(await retainedDraftStatus(res.locals.manualEditor)));
  });
  router.post("/admin/manual-library/retained", sameOriginMutation, async (req, res) => {
    res.json(LoadRetainedDraftsResponse.parse(await loadRetainedDrafts(res.locals.manualEditor, req.body)));
  });
  router.get("/admin/manual-library/:id", async (req, res) => {
    res.json(
      GetManualLibraryRevisionResponse.parse(
        await getManualRevision(res.locals.manualEditor, uuid.parse(req.params.id)),
      ),
    );
  });
  // Only verified content staff can reach the larger parser. All other JSON routes keep their normal limit.
  const draftMedia = "application/vnd.valo.manual-draft+json";
  router.post(
    "/admin/manual-library/:id/drafts",
    mutationOriginFor(draftMedia),
    async (_req, res, next) => {
      await authorizeManualEditor(res.locals.manualEditor);
      next();
    },
    express.json({ type: draftMedia, limit: "3mb", inflate: false }),
    requestComplexityLimit,
    async (req, res) => {
      res.json(
        GetManualLibraryRevisionResponse.parse(
          await saveManualDraft(res.locals.manualEditor, uuid.parse(req.params.id), req.body),
        ),
      );
    },
  );
  router.post("/admin/manual-library/:id/actions", sameOriginMutation, async (req, res) => {
    res.json(
      GetManualLibraryRevisionResponse.parse(
        await actOnManualRevision(res.locals.manualEditor, uuid.parse(req.params.id), req.body),
      ),
    );
  });
  router.post("/admin/manual-library/:id/editorial-reviews", sameOriginMutation, async (req, res) => {
    res.json(
      RecordManualLibraryReviewResponse.parse(
        await recordManualReview(res.locals.manualEditor, uuid.parse(req.params.id), req.body),
      ),
    );
  });
  router.post("/admin/manual-library/:id/holds", sameOriginMutation, async (req, res) => {
    res.json(
      HoldManualLibraryEntryResponse.parse(
        await holdManualEntry(res.locals.manualEditor, uuid.parse(req.params.id), req.body),
      ),
    );
  });
  router.get("/admin/manual-library/:id/revisions/:version/file", async (req, res) => {
    sendManualFile(
      res,
      await privateManualFile(
        res.locals.manualEditor,
        uuid.parse(req.params.id),
        z.coerce.number().int().positive().parse(req.params.version),
      ),
    );
  });
  router.get("/account/manual-templates/:id/download", async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    // This route serves only released free templates. Premium editions require a workspace purchase.
    const account = await authenticate(req);
    sendManualFile(res, await releasedManualFile(uuid.parse(req.params.id), account.identityId));
  });
  return router;
}
