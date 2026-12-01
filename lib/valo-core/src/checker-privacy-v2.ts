/** NDPA s.3(1). The questionnaire records a household claim and asks separately about actual use.
 * A stated commercial purpose defeats sole household use. Incomplete or contradictory answers
 * still need clarification. The candidate checks interference with privacy independently. */
export function householdUse(facts: Record<string, unknown>) {
  const purpose = facts.processingPurpose;
  if (purpose === "solely_personal_household" && facts.commercialUse === false)
    return "solely_household_confirmed";
  if (
    (purpose === "household_and_commercial_promotions" || purpose === "commercial") &&
    facts.commercialUse !== false
  )
    return "household_claim";
  return "unresolved_household_claim";
}

/** The household clarification belongs only to processing within the rule's controller scope. */
export function needsHouseholdClarification(facts: Record<string, unknown>) {
  return (
    facts.section3Exception === "unresolved_household_claim" &&
    facts.processesPersonalData === true &&
    facts.controllerRole === "controller" &&
    [
      "operatesInNigeria",
      "processingOccursInNigeria",
      "dataSubjectsInNigeria",
      "controllerDomiciledInNigeria",
      "controllerResidentInNigeria",
      "processorConnectionInNigeria",
    ].some((key) => facts[key] === true)
  );
}
