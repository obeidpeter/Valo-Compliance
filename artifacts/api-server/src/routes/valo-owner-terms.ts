import { Router, type Request } from "express";
import type { z } from "zod";
import { sameOriginMutation } from "../middlewares/valo-identity";
import type { StaffActor } from "../modules/staff";

/**
 * The owner's screens for Valo's commercial terms: the prices, the bundles, the commercial settings and
 * the refund policy. Each lists what is recorded, previews a new version's exact terms and their checksum,
 * and records them. Each screen's router is built here, so that all four keep the same layers: no cache
 * may store a reply, a preview or a recording is taken only from Valo's own pages, and the services, which
 * let only the recently verified development owner through, are given the staff session the gate verified.
 */
type OwnerTermsScreen<Recorded> = {
  /** Where the screen's routes start, such as /admin/owner-prices. */
  path: string;
  /** Verifies the staff session where the staff gate has not, as on a test's router. */
  authenticate: (req: Request) => Promise<StaffActor>;
  list: (actor: StaffActor) => Promise<unknown>;
  preview: (actor: StaffActor, raw: unknown) => Promise<unknown>;
  record: (actor: StaffActor, raw: unknown) => Promise<Recorded>;
  /** The screen's response schemas, from @workspace/api-zod, which every reply passes through. */
  ListResponse: z.ZodType;
  PreviewResponse: z.ZodType;
  RecordResponse: z.ZodType;
  /** What a recording logs: its event and its fields. */
  logged: (recorded: Recorded) => { event: string; [field: string]: unknown };
};

export function createOwnerTermsRouter<Recorded>({
  path,
  authenticate,
  list,
  preview,
  record,
  ListResponse,
  PreviewResponse,
  RecordResponse,
  logged,
}: OwnerTermsScreen<Recorded>) {
  const router = Router();
  // The staff gate has already verified the session on Valo's own routes; a test router has none.
  const owner = async (req: Request, locals: Record<string, unknown>) =>
    (locals.verifiedStaff as StaffActor | undefined) ?? (await authenticate(req));
  router.use(path, (_req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    next();
  });
  router.get(path, async (req, res) => {
    res.json(ListResponse.parse(await list(await owner(req, res.locals))));
  });
  router.post(`${path}/previews`, sameOriginMutation, async (req, res) => {
    res.json(PreviewResponse.parse(await preview(await owner(req, res.locals), req.body)));
  });
  router.post(path, sameOriginMutation, async (req, res) => {
    const recorded = await record(await owner(req, res.locals), req.body);
    req.log?.info(logged(recorded));
    res.json(RecordResponse.parse(recorded));
  });
  return router;
}
