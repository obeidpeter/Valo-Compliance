const invoiceJourney = {
  task: "invoice",
  number: "TPL-01",
  label: "Make an invoice",
  sections: [
    ["Collect the seller", "Gather the details"],
    ["For each line", "Calculate the total"],
    ["Before sending", "Check before sending"],
  ],
} as const;
const quotationJourney = {
  task: "quotation",
  number: "TPL-02",
  label: "Prepare a quotation",
  sections: [
    ["Begin with the customer", "Agree the scope"],
    ["List each priced item", "Set out the price"],
    ["Review before sharing", "Check before sending"],
  ],
} as const;
/** The reviewed and retained editions of the two starting guides have stable public addresses. */
export function practicalGuideJourney(slug: string) {
  if (slug === "prepare-an-invoice" || slug === "manual-527a7b95-209e-579a-bc71-9673c22094a3")
    return invoiceJourney;
  if (slug === "write-a-quotation" || slug === "manual-dd9f63f5-d055-5e72-b347-815560d635eb")
    return quotationJourney;
  return undefined;
}
export type PracticalJourney = NonNullable<ReturnType<typeof practicalGuideJourney>>;
export const guideFileParams = (journey: PracticalJourney) => ({
  templateIds: journey.number,
  type: "template" as const,
  access: "free" as const,
  sort: "recently_checked" as const,
});
