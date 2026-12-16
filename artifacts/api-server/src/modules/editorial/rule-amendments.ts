import { guideAmendmentRecords, type AmendmentRecord, type AmendmentSearch } from "../publication";

// Owner sign-off only (decision 0020). These are retrieval dates, independent of the
// under-one-day capture the owner still needs for the exact version. An unavailable
// index keeps the date of its last successful observation. No rule is signed here.
const checked = {
  cama: {
    place: "Corporate Affairs Commission · CAMA 2020",
    url: "https://icrp.cac.gov.ng/assets/docs/CAMA-NOTE%20FINAL-FULL-VERSION.pdf",
    searchedAt: "2026-12-14T06:28:22.382Z",
    rawSha256: "d39745af4eaeceb8dbdc3678bb5d072b48ad5e022ead3b1cec7f94b88b01a2c8",
    found:
      "The official PDF matches the retained edition for section 814. I checked the business name exceptions and the definitions used with them.",
  },
  administration: {
    place: "National Assembly · Nigeria Tax Administration Act 2025",
    url: "https://nass.gov.ng/documents/download/11250",
    searchedAt: "2026-12-14T06:28:21.992Z",
    rawSha256: "eb3ea717052f48492cc6441ad23f9e7ac2ad4782395db1c391580cc1adef20e2",
    found:
      "The registered copy is unchanged. Checked section 11 and both Company and Nigerian Company in section 147. The cross-references to CAMA and data protection leave the passages relied on here intact.",
  },
  protection: {
    place: "Nigeria Data Protection Commission · Data Protection Act 2023",
    url: "https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf",
    searchedAt: "2026-12-14T06:28:21.890Z",
    rawSha256: "5bfb22cf7b344e92ecca9b80decf73db694a0d1000c4f42188f46e047d8df075",
    found:
      "The registered file is unchanged. Reviewed territorial reach, exemptions and collection information in sections 2, 3 and 27.",
  },
  directive: {
    place: "Nigeria Data Protection Commission · Implementation directive",
    url: "https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf",
    searchedAt: "2026-12-14T06:28:26.012Z",
    rawSha256: "e4359e90c9a11cd772f9605c797d6f36af000c58a27bfba251fa37a89824cc5a",
    found:
      "The Commission serves the same directive. It is distinct from the statutory text in sections 2, 3 and 27.",
  },
  acts: {
    place: "National Assembly · Acts and publications",
    url: "https://nass.gov.ng/documents/magazine_track/?draw=1&start=0&length=500&search%5Bvalue%5D=&search%5Bregex%5D=false",
    searchedAt: "2026-12-14T06:28:24.613Z",
    rawSha256: "25274f83bbd57258cfa1e835ff7ba50fbe14e22227b3c9f5c154bb5c5810872e",
    found:
      "Checked all 182 results. None is titled as a later amendment to the four Acts. The listing is incomplete and 136 entries are undated.",
  },
  tax: {
    place: "National Assembly · Nigeria Tax Act 2025",
    url: "https://nass.gov.ng/documents/download/11249",
    searchedAt: "2026-12-14T06:28:28.473Z",
    rawSha256: "41abf6887bc58a3c97116fd9a048aa91ad49c1cab156f39065a58401c0fce94f",
    found:
      "Checked the repeals and consequential amendments in sections 195 and 196. Found no amendment to the passages relied on here.",
  },
  cac: {
    place: "Corporate Affairs Commission · Resources",
    url: "https://www.cac.gov.ng/resources",
    searchedAt: "2026-12-14T06:28:24.195Z",
    rawSha256: "e260a7f7c6f91be28ae90ae657d3be62f864884f86993a8d71ff20f7805d2da6",
    found:
      "The page text is unchanged. Its procedure and fee material identifies no subsequent amendment to the business name provisions.",
  },
  finance21: {
    place: "Budget Office · Finance Act 2021",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/budget-documents/finance-act-2021/download",
    searchedAt: "2026-12-14T06:28:37.977Z",
    rawSha256: "12fea86def009aade42b2cff875ee8f25b9b8fe2cfe2580b850cfc3003d28ba5",
    found:
      "Checked the arrangement of the 13 Parts and the reference to CAMA in the capital gains material. No change to business name registration was identified there.",
  },
  finance23: {
    place: "Budget Office · Finance Act 2023",
    url: "https://budgetoffice.gov.ng/index.php/finance-act-2023/finance-act-2023-2/download",
    searchedAt: "2026-12-14T06:28:51.661Z",
    rawSha256: "9264789296e39bdd104480dec3e28a5c7170dbca97887f8b24586d0416baf11b",
    found: "The scanned arrangement lists 12 Parts. None is headed as a change to CAMA.",
  },
  finance19: {
    place: "Budget Office · Gazette of 14 January 2020",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/policy-documents/ogp/2020-finance-act/download",
    searchedAt: "2026-12-14T06:29:17.709Z",
    rawSha256: "7bcbccd05494fba233b0305167fc4302c12dcdf6249d027d968b549d311e9760",
    found:
      "The file labelled 2020 contains the 2019 Finance Act. The 2020 Finance Act was checked separately.",
  },
  revenue: {
    place: "National Assembly · Nigeria Revenue Service (Establishment) Act 2025",
    url: "https://nass.gov.ng/documents/download/11251",
    searchedAt: "2026-12-14T06:28:31.626Z",
    rawSha256: "c100f5f10b089ae9a162c0c05fe8ba425b0b79ae936065aa0788893a8ef2b2a8",
    found:
      "Checked the reference to directors’ duties, the tax administration reference and the repeal of the earlier revenue service Act. No amendment to the quoted provisions was identified there.",
  },
  board: {
    place: "National Assembly · Joint Revenue Board (Establishment) Act 2025",
    url: "https://nass.gov.ng/documents/download/11247",
    searchedAt: "2026-12-14T06:28:34.408Z",
    rawSha256: "97b648230dee2f6fc1e9f5248343dfb8d6c6d17b4c2d38abe661abee6201e458",
    found:
      "Checked the references to directors’ duties and tax administration. The consequential change to section 86 concerns the Personal Income Tax Act.",
  },
  facilitation: {
    place: "Nigerian Investment Promotion Commission · Business Facilitation Act",
    url: "https://nipc.gov.ng/assets/resources/business-facilitation-miscellaneous-provisions-act-2022/business-facilitation-misc-provisions-act-2022.pdf",
    searchedAt: "2026-12-14T06:28:37.678Z",
    rawSha256: "c268648489af515bad45694197fa80d6ba8f5c0485a8cc0bf56cfa08b1417b14",
    found:
      "Section 21 changes the definition material in section 868 concerning insolvency practitioners. The quoted business name terms are outside that deletion.",
  },
  finance20: {
    place: "Budget Office · Finance Act 2020",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/budget-documents/finance-act-2020/download",
    searchedAt: "2026-12-14T06:29:33.114Z",
    rawSha256: "9b9148fcc191df6f42738e6fe4f4280f7dd087a794f52682a529dbe7cdeb3633",
    found: "The substitution in section 60 concerns CAMA section 432. It does not substitute section 814.",
  },
  bills: {
    place: "National Assembly · Bill tracker",
    url: "https://nass.gov.ng/documents/bill_track/?draw=1&start=0&length=3000&search%5Bvalue%5D=&search%5Bregex%5D=false",
    searchedAt: "2026-12-14T06:28:41.628Z",
    rawSha256: "7b5d0c91b99792af3adde4395df027d64a1dd7090092d8ea8b73e569584c08f6",
    found:
      "Searched all 2,660 results. The tracker lists two readings for SB.648 and one for HB.283 on related products. Those entries do not establish an enacted amendment.",
  },
  resources: {
    place: "Nigeria Data Protection Commission · Resources",
    url: "https://ndpc.gov.ng/resources/",
    searchedAt: "2026-12-14T06:28:45.522Z",
    rawSha256: "476d88a61ad4d0765a60ee20b477c6cc6a50fab4315a4918e65265d51ffb4b3b",
    found:
      "The resources text changes concern news items. The listed Act and implementation directive still link to the checked editions.",
  },
  commission: {
    place: "Nigeria Data Protection Commission · Home",
    url: "https://ndpc.gov.ng/",
    searchedAt: "2026-12-14T06:28:49.850Z",
    rawSha256: "07f4716297ca803aa53d377e8d0f1a09b8795e77718891b676f5fbbb3571f0df",
    found:
      "The Commission continues to link the implementation directive. The news items do not identify a replacement for these sections.",
  },
  notice: {
    place: "Nigeria Data Protection Commission · Professional development notice",
    url: "https://ndpc.gov.ng/wp-content/uploads/2026/06/Guidance-Notice-on-CPD-for-Data-Protection-Officers.pdf",
    searchedAt: "2026-12-14T06:28:52.821Z",
    rawSha256: "4ad25919d158653eb5037f3ebfafe83d80666161eeb7c40742cbdf73cc8bbc2d",
    found:
      "This notice concerns assessment of data protection officers under Article 14 and Schedule 3. No replacement text for the cited statutory sections was identified.",
  },
  product: {
    place: "NAFDAC · Food, Drugs and Related Products (Registration, etc.) Act",
    url: "https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Regulations/NAFDAC_Acts/FOOD-DRUGS-AND-RELATED-PRODUCTS-REGISTRATION-ACT-Cap.F.33.pdf",
    searchedAt: "2026-12-14T06:29:23.790Z",
    rawSha256: "3099b153d913872ef0d839110a65c8451f758d145eeadd54ebc2f049ff663f07",
    found:
      "The Cap F33 PDF is byte-identical to the registered edition. Checked the listed activities, the limited permit provision and the two definitions relied on.",
  },
  laws: {
    place: "NAFDAC · Laws",
    url: "https://nafdac.gov.ng/about-nafdac/nafdac-laws/",
    searchedAt: "2026-12-13T17:02:50.883Z",
    rawSha256: "a882b74eae739c61a5f9e66f4aeb4cdfa3998408f2dd37d80d399e8daa860ea9",
    found:
      "The 13 December index lists four Acts, including Cap F33. The page names no later amendment to that Act. The 14 December retry timed out.",
  },
  regulations: {
    place: "NAFDAC · Regulations",
    url: "https://nafdac.gov.ng/regulatory-resources/nafdac-regulations/",
    searchedAt: "2026-12-13T17:02:57.924Z",
    rawSha256: "42b61a9c641c96271a54abdf6cf1d99c2346de3a53fa8a99fa75481bd7c4421f",
    found:
      "The page loads a separate table. None of the 49 titles names an amendment of Cap F33. Table retrieved 2026-12-13T17:17:44.777Z, SHA-256 647bed7396369ccab181904c458e6bc958e3ae5f30ef9ce1acd332681b879f22. The 14 December retry timed out.",
  },
  gazette: {
    place: "Nigeria Revenue Service · Gazette copy",
    url: "https://www.nrs.gov.ng/uploads/NIGERIA_TAX_ADMINISTRATION_ACT_2025_8c945071a7.pdf",
    searchedAt: "2026-12-13T17:22:33.915Z",
    rawSha256: "956092e5ec5aad8e8b9cda47d6dbb6bde4dacf1000e59df6fe73a5fc12abc403",
    found:
      "The 13 December comparison covered the return provision on A269–270 and Nigerian company on A330. On 14 December the same scan was also compared for company on A328. Section 148 remains open.",
  },
} as const satisfies Record<string, AmendmentSearch>;

function reviewed(
  instrument: string,
  original: AmendmentSearch,
  searches: readonly AmendmentSearch[],
  limits: string,
) {
  return { instrument, original, searches: [original, checked.acts, checked.bills, ...searches], limits };
}

// Preserve commencement, amendment history and outstanding questions. The additional
// section 147 comparison below belongs only to the owner's checker review.
const reviews = [
  reviewed(
    "CAC-CAMA-2020",
    checked.cama,
    [
      checked.cac,
      checked.tax,
      checked.administration,
      checked.finance21,
      checked.finance23,
      checked.finance19,
      checked.revenue,
      checked.board,
      checked.facilitation,
      checked.finance20,
    ],
    "On 14 December the Business Facilitation Act was accessible at the main NIPC address. This review covers business names under section 814 and the definitions used with that section. It makes no finding on current portal steps or fees.",
  ),
  reviewed(
    "NDPC-NDPA-2023",
    checked.protection,
    [checked.resources, checked.commission, checked.directive, checked.notice, checked.administration],
    "This review covers sections 2, 3 and 27. The tracker is not an exhaustive legislative history. Recheck any enacted change to the provisions before using the rule.",
  ),
  reviewed(
    "NASS-NTAA-2025",
    checked.administration,
    [checked.tax, checked.revenue, checked.board, checked.gazette],
    "On 14 December the checker comparison also covered Company on National Assembly A329 and Gazette A328. Only Company and Nigerian Company in section 147 are used here. Section 148 remains disputed. No assessment before 1 January 2026 or filing date is decided.",
  ),
  reviewed(
    "NAFDAC-CAP-F33",
    checked.product,
    [checked.laws, checked.regulations],
    "The 14 December Act check is separate from the 13 December index checks. The index retrievals timed out on 14 December. Only titles were checked in the regulations table.",
  ),
];

export function reviewedRuleEdition(base: AmendmentRecord): AmendmentRecord {
  const review = reviews.find(
    ({ instrument, original }) =>
      instrument === base.instrument && original.url === base.url && original.rawSha256 === base.rawSha256,
  );
  if (!review) return { ...base, searches: [] };
  const edition = { ...base, searches: review.searches, limits: base.limits + " " + review.limits };
  if (review.instrument !== "NASS-NTAA-2025") return edition;
  const previous = base.comparedSections?.["147"];
  if (!previous?.only) return { ...base, searches: [] };
  return {
    ...edition,
    comparedSections: {
      ...base.comparedSections,
      "147": {
        on: "2026-12-14",
        method:
          previous.method +
          " On 14 December an AI assistant also compared Company, including its association clause, on National Assembly A329 and Gazette A328. The wording agrees apart from capitalisation.",
        only: [
          ...previous.only,
          '"Company" means',
          "written law and includes any association, whether incorporated in or outside Nigeria",
        ],
      },
    },
  };
}

export const ruleAmendmentRecords = guideAmendmentRecords
  .map(reviewedRuleEdition)
  .filter((record) => record.searches.length > 0);
