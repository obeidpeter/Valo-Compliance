import type { Request } from "express";
import {
  ListOwnerPricesResponse,
  PreviewOwnerPriceResponse,
  RecordOwnerPriceResponse,
} from "@workspace/api-zod";
import { createOwnerTermsRouter } from "./valo-owner-terms";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { ownerPrices, previewOwnerPrice, recordOwnerPrice } from "../modules/commerce";
import type { StaffActor } from "../modules/staff";

/**
 * The owner's price screen (docs/architecture/commercial-settings.md, slice 1; ADM-006): the
 * published premium templates and their prices, a preview of a price's exact terms and their
 * checksum, and recording them. Only the recently verified development owner reaches the service.
 */
export function createOwnerPriceRouter(
  authenticate: (req: Request) => Promise<StaffActor> = verifiedStaffSession,
) {
  return createOwnerTermsRouter({
    path: "/admin/owner-prices",
    authenticate,
    list: ownerPrices,
    preview: previewOwnerPrice,
    record: recordOwnerPrice,
    ListResponse: ListOwnerPricesResponse,
    PreviewResponse: PreviewOwnerPriceResponse,
    RecordResponse: RecordOwnerPriceResponse,
    logged: (recorded) => ({
      event: "price.recorded",
      priceId: recorded.priceId,
      closed: recorded.closed.length,
    }),
  });
}
export const ownerPriceRouter = createOwnerPriceRouter();
