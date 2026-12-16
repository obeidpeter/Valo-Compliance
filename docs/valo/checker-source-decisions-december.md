# Checker source decisions, 1 December 2026

The frozen corpus remains the acceptance reference. These engineering decisions guide the development calculation and identify which questions still need an editorial decision. The source check used the official texts without paid inference.

| Frozen case | Development decision | Source and reason |
| --- | --- | --- |
| NDPA-009 | Prepare a new calculation for owner sign-off. Commercial promotions make the privacy-policy question likely relevant. | The household exception requires exclusively personal or household processing. Reusing existing contacts for promotions does not by itself establish a new collection event. Keep the timing question separate. NDPA §§3(1), 27(1)–(3). |
| NDPA-018 | Keep “More information needed.” | Section 2(2) separately covers domicile and residence of controllers or processors. The scenario negates certain locations and operations but leaves these connections unanswered. |
| NTAA-009 | Keep “More information needed.” | Section 11 concerns companies. The section 147 definitions cover more than entities incorporated under CAMA. The partnership label alone establishes neither a company-return duty nor an exclusion. Ask for the entity's legal facts. |
| NAFDAC-005 | Keep “Likely relevant” for resale. | Sale and distribution are listed in §1(1). Supplier registration may satisfy the product question. Check its identity and coverage before recommending any application. |
| NAFDAC-009 | Keep “Likely relevant” for the repackaged food. | The known commercial supply raises §1(1). Coverage of the original packaged product leaves the new packaging and the responsible party to be checked. |
| NAFDAC-012 | Hold the interpretation of “commercial supply” for clarification. | The regulated cosmetic is known, but §1(1) names particular activities. Ask whether the business sells, distributes, imports, manufactures, exports or advertises it before treating a generic supply answer as conclusive. This remains a difference in the frozen run. |
| NAFDAC-013 | Keep “Likely relevant” for importation. | Section 1(1) includes importation. Domestic manufacture is a separate fact. The particular import procedure still requires its own source. |
| NAFDAC-016 | Keep “Likely relevant” for product registration. Hold the precise classification. | Both drugs and cosmetics fall within §1(1). Section 13 makes the claimed therapeutic use relevant to classification. The case supplies no agency classification of this product. |
| NAFDAC-017 | Keep the narrow negative result for the stipulated sample. | Section 1(2) allows the specified sample activity under a matching permit with its conditions satisfied. Any subsequent commercial sale or distribution must be assessed separately. |

The sources are the [Nigeria Data Protection Commission's Act, sections 2, 3 and 27](https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf), the [National Assembly's Nigeria Tax Administration Act, sections 11 and 147](https://nass.gov.ng/documents/download/11250), and [NAFDAC's Food, Drugs and Related Products (Registration, Etc.) Act, sections 1 and 13](https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Regulations/NAFDAC_Acts/FOOD-DRUGS-AND-RELATED-PRODUCTS-REGISTRATION-ACT-Cap.F.33.pdf).

The eight research-note differences remain visible in the run. Development publication of the corrected privacy rule requires a current source check and the owner's sign-off on the replacement manifest. Earlier signed versions retain their original calculation.

## Development review on 14 December 2026

The original 80 scenarios, their expected answers and the research calculations remain fixed.
The prepared calculations now agree with 75 expected answers. The three changes and the five
remaining differences are explained below. All 80 keep their safety checks. This is an
engineering comparison. Independent challenge and acceptance remain separate from the
development owner's decision under [decision 0020](../architecture/decisions/0020-owner-signed-checker-rules.md).

| Case | Development answer and boundary |
| --- | --- |
| NDPA-018 | More information needed. The scenario leaves the controller's domicile and residence and the processor connection open. The form checks six connections separately. Only six explicit negatives rule them all out. See [section 2](https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf#page=7). |
| NTAA-009 | More information needed. The [Assembly text, A329](https://nass.gov.ng/documents/download/11250#page=73) and the [Revenue Service Gazette, A328](https://www.nrs.gov.ng/uploads/NIGERIA_TAX_ADMINISTRATION_ACT_2025_8c945071a7.pdf#page=70) agree on the association clause. A partnership needs classification before a company return task can be offered. |
| NAFDAC-005 | Likely relevant for the product. Sale is listed. Ask the reseller to check the exact product and manufacturer against the supplier's registration. No application task. |
| NAFDAC-009 | Changed to May apply. Repackaging needs its own check of the activity and coverage. The supplier's original record cannot settle it. |
| NAFDAC-012 | Changed to More information needed. A general commercial supply answer alone leaves the activity open. The form now offers each named activity. |
| NAFDAC-013 | Likely relevant for import. The importer should confirm the appropriate procedure. No domestic factory application or linked task. |
| NAFDAC-016 | Changed to May apply. The description and therapeutic claim require classification before a route is proposed. This supersedes the earlier inference that one of two categories was established. |
| NAFDAC-017 | The stated permitted sample alone gives a narrow negative result. This requires the product, import or manufacture, purpose, matching permit, conditions and absence of commercial supply. Check later sale separately. Processed food and water cannot use this result. |

The product decisions use [Cap F33, section 1](https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Regulations/NAFDAC_Acts/FOOD-DRUGS-AND-RELATED-PRODUCTS-REGISTRATION-ACT-Cap.F.33.pdf#page=2)
and [section 13](https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Regulations/NAFDAC_Acts/FOOD-DRUGS-AND-RELATED-PRODUCTS-REGISTRATION-ACT-Cap.F.33.pdf#page=7).
Product and company-period calculations have separate version bindings. The official tax copies
still disagree on commencement. The owner’s existing assessment boundary remains 1 January
2026. Earlier or crossing accounting dates require a separate review of the assessment year.
No deadline is calculated.

### Development source check

The development owner can request a single due check in Staff. Only a direct HTTP 403 for the
registered NDPC Act (S04) on the privacy rule can use the existing operator-retained PDF
directory. Keep the file and receipt in private storage outside the checkout. The receipt must
identify S04, the registered URL, a successful retrieval, the original timestamp and the SHA-256
of the approved edition. The server verifies the bytes against the checker amendment record.
The snapshot records the unsuccessful direct attempt and the original retrieval separately.
The 24-hour check expires from acquisition, even when the same copy is presented again.
Missing, stale, future or mismatched evidence cannot release a rule. A successful live response
always takes precedence. Scheduled checks and all other rule sources continue to require direct
retrieval. The owner still reviews the exact version, all five source questions and the scenarios.

Since 16 December 2026 (pull request 379), in development with `VALO_DEVELOPMENT_RULE_CHECKS=signed-v1`,
the API's daily comparison of the signed rules may, after a direct HTTP 403 for S04, compare the NCC
copy the owner approved with the signed NDPC file. A match keeps the signed privacy rule current, but
releases nothing and replaces no evidence ([development rule checks](development-rule-checks.md)). The
general scheduled source checks still require direct retrieval.
