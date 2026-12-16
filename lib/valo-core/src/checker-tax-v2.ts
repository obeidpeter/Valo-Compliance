/** The section 148 discrepancy is unresolved. Accounting dates alone cannot tell us which
 * assessment year is governed by section 11. This only limits the Nigerian-company branch. */
export function periodReview(f: Record<string, unknown>) {
  if (
    (f.legalForm !== "company" && f.legalForm !== "company_limited_by_guarantee") ||
    f.incorporatedInNigeria !== true
  )
    return;
  const start = typeof f.accountingPeriodStart === "string" ? f.accountingPeriodStart : undefined;
  const end = typeof f.accountingPeriodEnd === "string" ? f.accountingPeriodEnd : undefined;
  if ((start && start < "2026-01-01") || (end && end < "2026-01-01"))
    return {
      label: "May apply" as const,
      reason:
        "The company return question may be relevant. The accounting dates touch an earlier period and cannot establish the applicable assessment year.",
      questions: [...(!start ? ["accountingPeriodStart"] : []), ...(!end ? ["accountingPeriodEnd"] : [])],
      hold: "Check the relevant assessment year and transition provisions. This rule only assesses years from 1 January 2026 and does not determine the Act's commencement or a filing date.",
    };
  return;
}
