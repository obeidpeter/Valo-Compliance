import type { Request } from "express";
import {
  ListOwnerSettingsResponse,
  PreviewOwnerSettingResponse,
  RecordOwnerSettingResponse,
} from "@workspace/api-zod";
import { createOwnerTermsRouter } from "./valo-owner-terms";
import { verifiedStaffSession } from "../platform/valo-managed-session";
import { ownerSettings, previewOwnerSetting, recordOwnerSetting } from "../modules/commerce";
import type { StaffActor } from "../modules/staff";

/**
 * The owner's commercial settings (docs/architecture/commercial-settings.md, slice 3; ADM-006): each
 * setting with its default and its values, a preview of a value's exact terms and their checksum, and
 * recording them. Only the recently verified development owner reaches the service.
 */
export function createOwnerSettingRouter(
  authenticate: (req: Request) => Promise<StaffActor> = verifiedStaffSession,
) {
  return createOwnerTermsRouter({
    path: "/admin/owner-settings",
    authenticate,
    list: ownerSettings,
    preview: previewOwnerSetting,
    record: recordOwnerSetting,
    ListResponse: ListOwnerSettingsResponse,
    PreviewResponse: PreviewOwnerSettingResponse,
    RecordResponse: RecordOwnerSettingResponse,
    logged: (recorded) => ({
      event: "commercial_setting.recorded",
      settingId: recorded.settingId,
      key: recorded.key,
      closed: recorded.closed.length,
    }),
  });
}
export const ownerSettingRouter = createOwnerSettingRouter();
