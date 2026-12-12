import type { CheckerFacts } from "@workspace/api-client-react";
import { INDUSTRIES } from "@workspace/valo-core/checker-questionnaire";

export type CheckerExample = {
  id: string;
  title: string;
  summary: string;
  answers: Partial<CheckerFacts>;
};

export type CheckerSectorPrefill = {
  slug: string;
  activity: (typeof INDUSTRIES)[number];
  label: string;
};

/** Synthetic questionnaire inputs only. The API evaluates them against the same released rules as any check. */
export const checkerExamples: readonly CheckerExample[] = [
  {
    id: "lagos-food",
    title: "Lagos packaged-food manufacturer",
    summary: "A limited company with 12 staff, a factory and customer records.",
    answers: {
      state: "Lagos",
      legalForm: "limited_company",
      registrationStatus: "registered",
      activities: ["packaged-food manufacturing"],
      employees: "12",
      premises: "yes",
      manufacturing: "yes",
      productTypes: ["processed_food"],
      personalData: "yes",
    },
  },
  {
    id: "fct-software",
    title: "FCT software company",
    summary: "A limited company with a remote team that handles user data and makes software.",
    answers: {
      state: "FCT",
      legalForm: "limited_company",
      registrationStatus: "registered",
      activities: ["technology/software"],
      premises: "no",
      manufacturing: "no",
      importing: "no",
      personalData: "yes",
    },
  },
  {
    id: "kano-retail",
    title: "Kano retail sole proprietor",
    summary: "A registered business name with one shop, no employees and locally sourced goods for resale.",
    answers: {
      state: "Kano",
      legalForm: "sole_proprietor",
      registrationStatus: "registered",
      activities: ["retail/wholesale"],
      employees: "0",
      premises: "yes",
      manufacturing: "no",
      importing: "no",
    },
  },
];

/** Workspace and saved-assessment entry points always retain their own answers. */
export function checkerExampleForPage(path: string, search: string): CheckerExample | undefined {
  if (path !== "/checker") return;
  const params = new URLSearchParams(search);
  if (params.has("prefill") || params.has("fromAssessment")) return;
  const ids = params.getAll("example");
  return ids.length === 1 ? checkerExamples.find((example) => example.id === ids[0]) : undefined;
}

/** Matches an industry page slug (?sector=...) to the questionnaire's exact business activity value. */
export function checkerSectorForPage(search: string): CheckerSectorPrefill | undefined {
  const params = new URLSearchParams(search);
  if (params.has("example") || params.has("prefill") || params.has("fromAssessment")) return;
  const slug = params.get("sector")?.trim().toLowerCase();
  if (!slug) return;
  const activity = INDUSTRIES.find((entry) => entry.toLowerCase().replace(/[^a-z0-9]+/g, "-") === slug);
  if (!activity) return;
  return {
    slug,
    activity,
    label: activity.charAt(0).toUpperCase() + activity.slice(1),
  };
}
