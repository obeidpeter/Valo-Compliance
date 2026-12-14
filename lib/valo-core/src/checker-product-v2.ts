import type { CandidateLabel } from "./checker-business-name";
import type { sourceCandidateFactsSchemas } from "./checker-source-candidates";

type Product = Partial<Record<keyof typeof sourceCandidateFactsSchemas.product.shape, unknown>>;
type Decision = {
  label: CandidateLabel;
  reason: string;
  questions?: (keyof Product)[];
  hold?: string;
  checkRecordOnly?: true;
  nextStep?: string;
};

/** Cap F33, sections 1 and 13. The original calculation still handles unclassified products,
 * live fish and service use. Only an identified activity can establish section 1(1) relevance.
 * A sample claim is assessed separately from ordinary supply, even if manufacture is known. */
export function productActivity(f: Product): Decision | undefined {
  const category = f.productCategory;
  const activity = f.activity;
  const manufacture = f.manufacturesInNigeria;
  const supply = f.commercialSupplyInNigeria;
  const sampleImport = activity === "import_sample_for_registration";
  const sample =
    sampleImport || activity === "sample_for_registration" || activity === "sample_for_registration_only";
  const named =
    typeof activity === "string" &&
    [
      "manufacture",
      "import",
      "export",
      "advertise",
      "sell",
      "resale_only",
      "distribute",
      "import_and_distribute",
    ].includes(activity);
  const uncertain = (reason: string, questions: (keyof Product)[], hold?: string): Decision => ({
    label: "More information needed",
    reason,
    questions,
    hold,
  });

  // After two explicit No answers the questionnaire hides this product. Previously entered
  // activity details are no longer part of the submission and must not affect the preview.
  if (f.commercialSupplyOfRegulatedProducts === false && manufacture === false) return;
  if (activity === "service_use_only") {
    if (manufacture === true || supply === true || f.ownBrandOrRepackaging === true)
      return uncertain(
        "Service use alone conflicts with the other activity reported. Check one activity at a time.",
        ["activity"],
      );
    if (manufacture !== false || f.ownBrandOrRepackaging !== false)
      return uncertain("Confirm that the service does not involve manufacture or repackaging.", [
        ...(manufacture !== false ? ["manufacturesInNigeria" as const] : []),
        ...(f.ownBrandOrRepackaging !== false ? ["ownBrandOrRepackaging" as const] : []),
      ]);
    return;
  }
  if (activity === "manufacture" && manufacture === false)
    return uncertain("The answers disagree about manufacture in Nigeria. Check the product and activity.", [
      "manufacturesInNigeria",
      "activity",
    ]);

  const listed =
    typeof category === "string" &&
    ["processed_food", "water", "cosmetic", "drug", "drug_product", "medical_device"].includes(category);
  const classification = category === "claimed_cosmetic" && f.therapeuticClaims === true;
  if (!listed && !classification) return;

  if (sample) {
    const hold =
      "Check the authority, product, activity and conditions with NAFDAC. A sample permit cannot establish permission for commercial supply.";
    if (category === "processed_food" || category === "water")
      return uncertain(
        "Section 1(2) does not list processed food or water. A sample permit claim cannot settle this activity.",
        [],
        hold,
      );
    if (classification)
      return uncertain(
        "Confirm the classification and the product the permit covers before relying on the sample provision.",
        [],
        hold,
      );
    if (supply !== false || (!sampleImport && manufacture !== true))
      return uncertain(
        "Confirm manufacture or import of a registration sample only. Check any commercial supply separately.",
        [
          ...(supply !== false ? ["commercialSupplyInNigeria" as const] : []),
          ...(!sampleImport && manufacture !== true
            ? ["activity" as const, "manufacturesInNigeria" as const]
            : []),
        ],
        hold,
      );
    if (
      f.specialSamplePermit !== "permit_held" ||
      f.permitScopeMatchesActivity !== true ||
      f.permitConditionsSatisfied !== true
    )
      return uncertain(
        "The stated permit, its coverage and compliance with its conditions must all be established before using the sample provision.",
        [
          ...(f.specialSamplePermit !== "permit_held" ? ["specialSamplePermit" as const] : []),
          ...(f.permitScopeMatchesActivity !== true ? ["permitScopeMatchesActivity" as const] : []),
          ...(f.permitConditionsSatisfied !== true ? ["permitConditionsSatisfied" as const] : []),
        ],
        hold,
      );
    return {
      label: "Not indicated by these answers",
      reason:
        "On the stated facts, section 1(2) covers only the permitted registration sample while all its conditions are met.",
      nextStep:
        "Check the actual permit with NAFDAC. Assess any sale, distribution or other activity separately.",
    };
  }

  if (manufacture !== true && !named) {
    if (activity === "own_brand_repackaging")
      return {
        label: "May apply",
        reason:
          "Repackaging or adding a brand alone does not establish manufacture or a sale. The original supplier’s registration may have a different scope.",
        questions: typeof manufacture === "boolean" ? ["activity"] : ["manufacturesInNigeria", "activity"],
        hold: "Confirm the activity and whether the registration covers the repackaged product with NAFDAC.",
      };
    return uncertain(
      "A general supply answer does not identify an activity in section 1(1). Check manufacture, import, export, advertising, sale or distribution in Nigeria.",
      typeof manufacture === "boolean" ? ["activity"] : ["manufacturesInNigeria", "activity"],
    );
  }
  if (classification)
    return {
      label: "May apply",
      reason:
        "Section 1(1) covers both cosmetics and drugs. The description and treatment claims raise a classification question under section 13.",
      hold: "Confirm the product category with NAFDAC before choosing a registration route.",
    };
  if (activity === "import_and_distribute" || activity === "import")
    return {
      label: "Likely relevant",
      reason: "Section 1(1) covers import of this product. Import does not establish local manufacture.",
      nextStep:
        "Check the product and manufacturer against any registration with NAFDAC. Confirm the import procedure separately and avoid a duplicate application.",
      checkRecordOnly: true,
    };
  if (activity === "resale_only" || activity === "sell" || activity === "distribute") {
    if (activity === "resale_only" && manufacture === true)
      return uncertain(
        "Resale only and manufacture are different activities. Check which one you are assessing.",
        ["manufacturesInNigeria", "activity"],
      );
    return {
      label: "Likely relevant",
      reason:
        "Section 1(1) includes sale and distribution of this product. A supplier's registration may already cover it. Local manufacture is a separate question.",
      nextStep:
        "Check the exact product and manufacturer against any existing registration with NAFDAC. Avoid a duplicate application.",
      checkRecordOnly: true,
    };
  }
  return {
    label: "Likely relevant",
    reason:
      "The stated product and activity are covered by section 1(1). This identifies a product registration question only. It does not select an application route.",
  };
}
