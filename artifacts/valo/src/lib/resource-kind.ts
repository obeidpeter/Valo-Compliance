import type { ReleasedResourceKind } from "@workspace/api-client-react";

export const KIND_LABEL: Record<ReleasedResourceKind, string> = {
  guidance: "Regulatory guidance",
  guide: "Practical guide",
  industry_introduction: "Industry introduction",
  industry_pack: "Industry walkthrough",
  location_pack: "Location pack",
};
