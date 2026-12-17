import type { Request } from "express";
import {
  ListOwnerRefundPolicyResponse,
  PreviewOwnerRefundPolicyResponse,
  RecordOwnerRefundPolicyResponse,
} from "@workspace/api-zod";
import { createOwnerTermsRouter } from "./valo-owner-terms";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { ownerRefundPolicy, previewOwnerRefundPolicy, recordOwnerRefundPolicy } from "../modules/commerce";
import type { StaffActor } from "../modules/staff";

/**
 * Valo's refund policy (docs/architecture/live-payments.md, slice 2c; PAY-008): its versions, a preview of a new
 * version's exact terms and their checksum, and recording them. Only the recently verified development owner
 * reaches the service.
 */
export function createOwnerRefundPolicyRouter(
  authenticate: (req: Request) => Promise<StaffActor> = verifiedStaffSession,
) {
  return createOwnerTermsRouter({
    path: "/admin/owner-refund-policy",
    authenticate,
    list: ownerRefundPolicy,
    preview: previewOwnerRefundPolicy,
    record: recordOwnerRefundPolicy,
    ListResponse: ListOwnerRefundPolicyResponse,
    PreviewResponse: PreviewOwnerRefundPolicyResponse,
    RecordResponse: RecordOwnerRefundPolicyResponse,
    logged: (recorded) => ({
      event: "refund_policy.recorded",
      policyId: recorded.policyId,
      closed: recorded.closed.length,
    }),
  });
}
export const ownerRefundPolicyRouter = createOwnerRefundPolicyRouter();
