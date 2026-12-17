import type { Request } from "express";
import {
  ListOwnerBundlesResponse,
  PreviewOwnerBundleResponse,
  RecordOwnerBundleResponse,
} from "@workspace/api-zod";
import { createOwnerTermsRouter } from "./valo-owner-terms";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { ownerBundles, previewOwnerBundle, recordOwnerBundle } from "../modules/commerce";
import type { StaffActor } from "../modules/staff";

/**
 * The owner's bundles (docs/architecture/commercial-settings.md, slice 4b; ADM-006): each bundle's open and
 * scheduled versions and the premium templates a bundle may hold, a preview of a version's exact terms and
 * their checksum, and recording them. Only the recently verified development owner reaches the service.
 */
export function createOwnerBundleRouter(
  authenticate: (req: Request) => Promise<StaffActor> = verifiedStaffSession,
) {
  return createOwnerTermsRouter({
    path: "/admin/owner-bundles",
    authenticate,
    list: ownerBundles,
    preview: previewOwnerBundle,
    record: recordOwnerBundle,
    ListResponse: ListOwnerBundlesResponse,
    PreviewResponse: PreviewOwnerBundleResponse,
    RecordResponse: RecordOwnerBundleResponse,
    logged: (recorded) => ({
      event: "bundle.recorded",
      bundleId: recorded.bundleId,
      closed: recorded.closed.length,
    }),
  });
}
export const ownerBundleRouter = createOwnerBundleRouter();
