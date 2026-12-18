import type { GuidedTemplateId } from "@workspace/valo-core/guided";

/**
 * Lightweight template metadata for public pages so anonymous visitors on /library/[slug]
 * do not download the full guided form specs or compiler bundle.
 */
export const GUIDED_TEMPLATE_META: Readonly<
  Record<GuidedTemplateId, { title: string; preview: readonly string[] }>
> = {
  "TPL-01": {
    title: "Invoice",
    preview: [
      "Issuing business legal name",
      "Issuing business contact/address",
      "Customer legal name",
      "Customer contact/address",
    ],
  },
  "TPL-02": {
    title: "Quotation",
    preview: [
      "Issuing business legal name",
      "Issuing business contact/address",
      "Customer legal name",
      "Customer contact/address",
    ],
  },
  "TPL-03": {
    title: "Receipt",
    preview: [
      "Issuing business legal name",
      "Issuing business contact/address",
      "Payer's name",
      "Customer contact/address",
    ],
  },
  "TPL-04": {
    title: "Purchase order",
    preview: [
      "Purchasing business legal name",
      "Issuing business contact/address",
      "Supplier legal name",
      "Customer contact/address",
    ],
  },
  "TPL-05": {
    title: "Delivery note",
    preview: [
      "Issuing business legal name",
      "Issuing business contact/address",
      "Customer legal name",
      "Customer contact/address",
    ],
  },
  "TPL-08": {
    title: "Meeting minutes",
    preview: [
      "Business/organisation name",
      "Meeting title and purpose",
      "Meeting date",
      "Actual meeting location/channel",
    ],
  },
  "TPL-12": {
    title: "Payment reminder letter",
    preview: [
      "Issuing business legal name",
      "Issuing business contact/address",
      "Customer legal name",
      "Customer contact/address",
    ],
  },
  "TPL-13": {
    title: "Service agreement",
    preview: [
      "First party's full legal name",
      "First party's address",
      "First party's legal form and authority assumptions",
      "First party's registration reference, if actually known",
    ],
  },
  "TPL-14": {
    title: "Consultancy agreement",
    preview: [
      "First party's full legal name",
      "First party's address",
      "First party's legal form and authority assumptions",
      "First party's registration reference, if actually known",
    ],
  },
  "TPL-15": {
    title: "Non-disclosure agreement",
    preview: [
      "First party's full legal name",
      "First party's address",
      "First party's legal form and authority assumptions",
      "First party's registration reference, if actually known",
    ],
  },
  "TPL-16": {
    title: "Employment contract",
    preview: [
      "Employer's full legal name",
      "Employer's address",
      "Employee/candidate's full name",
      "Employee/candidate's address",
    ],
  },
  "TPL-17": {
    title: "Offer letter",
    preview: [
      "Employer's full legal name",
      "Employer's address",
      "Employee/candidate's full name",
      "Employee/candidate's address",
    ],
  },
};

const GUIDED_IDS = Object.keys(GUIDED_TEMPLATE_META) as GuidedTemplateId[];

/**
 * The document a template's page can start with its questions, if any: by the template's own ID for a
 * reviewed release, or by its registered title for a staff-library edition, which is filed under it.
 */
export function guidedTemplateFor(templateId: string, title: string): GuidedTemplateId | null {
  const byId = GUIDED_IDS.find((id) => id === templateId);
  if (byId) return byId;
  const named = title.trim().toLowerCase();
  return GUIDED_IDS.find((id) => GUIDED_TEMPLATE_META[id].title.toLowerCase() === named) ?? null;
}

export function guidedPreviewQuestions(id: GuidedTemplateId): readonly string[] {
  return GUIDED_TEMPLATE_META[id].preview;
}
