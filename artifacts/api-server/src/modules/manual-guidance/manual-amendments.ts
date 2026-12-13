import { guideAmendmentRecords, type AmendmentRecord, type AmendmentSearch } from "../publication";

// December 2026 review of GUD-01 through GUD-30 only. Each observation is the time and SHA-256
// of a real response. See docs/architecture/guidance-currency.md for the review procedure.
// Nothing here changes the records used to assess rules or other publication routes.
const observations = {
  taxAdministration: {
    place: "National Assembly · Nigeria Tax Administration Act 2025",
    url: "https://nass.gov.ng/documents/download/11250",
    searchedAt: "2026-12-13T17:02:03.528Z",
    rawSha256: "eb3ea717052f48492cc6441ad23f9e7ac2ad4782395db1c391580cc1adef20e2",
    found:
      "The reference to CAMA defines company. Section 142 addresses data protection. Neither reference substitutes the passages used in the registration or privacy guides.",
  },
  micro: {
    place: "NAFDAC · NAFDAC-FSAN-GDL-004-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guidelines-for-Inspection-of-Micro-Scale-Enterprises-in-Nigeria.pdf",
    searchedAt: "2026-12-13T17:02:05.755Z",
    rawSha256: "e886bb426318c246fe0795fd3861e0c1b90f95629f6ac67aed4acb5c79f757d3",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Uncontrolled” and lists 12 October 2030. The row does not establish product approval.",
  },
  small: {
    place: "NAFDAC · NAFDAC-FSAN-GDL-005-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guidelines-for-Inspection-of-Small-Scale-Enterprises.pdf",
    searchedAt: "2026-12-13T17:02:08.935Z",
    rawSha256: "ed0eb2e3c7a93cefc8ceb7be1e49485c07f41d3b67bf5638c66e43649e71108b",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Uncontrolled” and lists 12 October 2030. The row does not establish product approval.",
  },
  prepacked: {
    place: "NAFDAC · NAFDAC-FSAN-GDL-001-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guideline-for-Inspection-and-Requirements-for-Pre-Packaged-Food-Facilities-in-Nigeria.pdf",
    searchedAt: "2026-12-13T17:02:12.331Z",
    rawSha256: "73d97cf33bce46abd7a49a0861a1d1b2d2882f641d2c2418855bec96c4e0a01e",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Uncontrolled” and lists 21 October 2030. The row does not establish product approval.",
  },
  local: {
    place: "NAFDAC · NAFDAC-FRRA-GDL-002-01",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FR_and_R/Guidelines-for-Registration-of-Food-Products-Made-in-Nigeria.pdf",
    searchedAt: "2026-12-13T17:02:15.197Z",
    rawSha256: "cd126bb61bd7593b35d1a1ea4ef4f2ee6ce294cbc538cd777a63b1c72bf8204a",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Published (Uncontrolled)” and lists 28 February 2031. The row does not establish product approval.",
  },
  recall: {
    place: "NAFDAC · NAFDAC-FSAN-GDL-006-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Current-Good-Manufacturing-Practice-Guidelines-for-Food-and-Food-Products.pdf",
    searchedAt: "2026-12-13T17:02:19.275Z",
    rawSha256: "c01d8664329296b37977144d5c1c224576e56e29d87a0e234e71912f430f0f42",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Uncontrolled” and lists 12 October 2030. The row does not establish product approval.",
  },
  hygiene: {
    place: "NAFDAC · NAFDAC-FSAN-GDL-008-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/NAFDAC-Guidelines-for-Food-Hygienic-Practices.pdf",
    searchedAt: "2026-12-13T17:02:23.231Z",
    rawSha256: "f65f8912782749003aa7a2d09ad934480f9f799de671fe5e94a1fbdf7e1d7974",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Uncontrolled” and lists 12 October 2030. The row does not establish product approval.",
  },
  disposal: {
    place: "NAFDAC · NAFDAC-IE-GDL-001-02",
    url: "https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/INVESTIGATION_ENFORCEMENT_GUIDELINES/Guidelines-for-Handling-and-Disposal-of-Unwholesome-Medicines-and-Other-NAFDAC-Regulated-Products.pdf",
    searchedAt: "2026-12-13T17:02:11.748Z",
    rawSha256: "5af7328e2d8b26dcaed2ddc493dce02d20b01b759dfb124a11ca2aed3ba4d239",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Published” and lists 25 November 2029. The row does not establish product approval.",
  },
  ads: {
    place: "NAFDAC · NAFDAC-FRR-GDL-003-01",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FR_and_R/Guidelines-for-Advertisement-Control-of-Food-Products-in-Nigeria-Revised.pdf",
    searchedAt: "2026-12-13T17:02:26.289Z",
    rawSha256: "31c5bb7228b000f51de736bcf9610fd5e2fa97b17a6b0d549083b958641f87ce",
    found:
      "The file matches the reviewed edition byte for byte. Its index row says “Published (Uncontrolled)” and lists 28 February 2031. The row does not establish product approval.",
  },
  acts: {
    place: "National Assembly · Acts and publications",
    url: "https://nass.gov.ng/documents/magazine_track/?draw=1&start=0&length=500&search%5Bvalue%5D=&search%5Bregex%5D=false",
    searchedAt: "2026-12-13T17:02:19.020Z",
    rawSha256: "25274f83bbd57258cfa1e835ff7ba50fbe14e22227b3c9f5c154bb5c5810872e",
    found:
      "Among 182 indexed items the tax administration Act appears once. No title identifies a later amendment to it, CAMA, the data protection or consumer Acts, or the Labour Act. The listing is incomplete. The four labour, union and wage results were checked separately.",
  },
  tax: {
    place: "National Assembly · Nigeria Tax Act 2025",
    url: "https://nass.gov.ng/documents/download/11249",
    searchedAt: "2026-12-13T17:02:22.163Z",
    rawSha256: "41abf6887bc58a3c97116fd9a048aa91ad49c1cab156f39065a58401c0fce94f",
    found:
      "No named change to CAMA. The repeals and consequential amendments in sections 195 and 196 do not amend the tax administration provisions cited here.",
  },
  cac: {
    place: "Corporate Affairs Commission · Resources",
    url: "https://www.cac.gov.ng/resources",
    searchedAt: "2026-12-13T17:02:20.312Z",
    rawSha256: "de2da3932cee3a9d7ad4ac308bdbc242c02de538e03d61451324d1c74ce43f0e",
    found:
      "Found procedure and fee material. No replacement CAMA text or later amendment to the cited provisions was identified here. A change in a portal or a fee is a separate question.",
  },
  finance2021: {
    place: "Budget Office · Finance Act 2021",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/budget-documents/finance-act-2021/download",
    searchedAt: "2026-12-13T17:02:33.113Z",
    rawSha256: "12fea86def009aade42b2cff875ee8f25b9b8fe2cfe2580b850cfc3003d28ba5",
    found:
      "Checked the arrangement of 13 Parts and the capital gains reference to CAMA. No change to the cited CAMA sections was identified.",
  },
  finance2023: {
    place: "Budget Office · Finance Act 2023",
    url: "https://budgetoffice.gov.ng/index.php/finance-act-2023/finance-act-2023-2/download",
    searchedAt: "2026-12-13T17:02:46.908Z",
    rawSha256: "9264789296e39bdd104480dec3e28a5c7170dbca97887f8b24586d0416baf11b",
    found:
      "Checked the arrangement in the scanned publication. None of the 12 Parts is headed as an amendment to CAMA.",
  },
  finance2019: {
    place: "Budget Office · Gazette of 14 January 2020",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/policy-documents/ogp/2020-finance-act/download",
    searchedAt: "2026-12-13T17:03:12.768Z",
    rawSha256: "7bcbccd05494fba233b0305167fc4302c12dcdf6249d027d968b549d311e9760",
    found:
      "The download labelled 2020 contains the Finance Act 2019. No amendment to the cited CAMA passages was identified. Checked the distinct Finance Act 2020 separately.",
  },
  revenue: {
    place: "National Assembly · Nigeria Revenue Service (Establishment) Act 2025",
    url: "https://nass.gov.ng/documents/download/11251",
    searchedAt: "2026-12-13T17:02:26.142Z",
    rawSha256: "c100f5f10b089ae9a162c0c05fe8ba425b0b79ae936065aa0788893a8ef2b2a8",
    found:
      "The director duties reference CAMA. The Act refers to tax administration and repeals the Federal Inland Revenue Service (Establishment) Act. No change to the passages used here was identified.",
  },
  jointBoard: {
    place: "National Assembly · Joint Revenue Board of Nigeria (Establishment) Act 2025",
    url: "https://nass.gov.ng/documents/download/11247",
    searchedAt: "2026-12-13T17:02:29.057Z",
    rawSha256: "97b648230dee2f6fc1e9f5248343dfb8d6c6d17b4c2d38abe661abee6201e458",
    found:
      "Found a reference to directors’ duties and a reference to the tax administration Act. The consequential change to section 86 concerns the Personal Income Tax Act.",
  },
  facilitation: {
    place: "Nigerian Investment Promotion Commission · Business Facilitation Act",
    url: "https://nipc.gov.ng/assets/resources/business-facilitation-miscellaneous-provisions-act-2022/business-facilitation-misc-provisions-act-2022.pdf",
    searchedAt: "2026-12-13T17:02:29.674Z",
    rawSha256: "c268648489af515bad45694197fa80d6ba8f5c0485a8cc0bf56cfa08b1417b14",
    found:
      "Rechecked section 21. The deletion in section 868 concerns the definition of insolvency practitioner and leaves the definitions cited for business names intact.",
  },
  finance2020: {
    place: "Budget Office · Finance Act 2020",
    url: "https://budgetoffice.gov.ng/index.php/resources/internal-resources/budget-documents/finance-act-2020/download",
    searchedAt: "2026-12-13T17:03:28.465Z",
    rawSha256: "9b9148fcc191df6f42738e6fe4f4280f7dd087a794f52682a529dbe7cdeb3633",
    found:
      "Section 60 substitutes section 432 of CAMA. The passages relied on here are outside that substitution.",
  },
  bills: {
    place: "National Assembly · Bill tracker",
    url: "https://nass.gov.ng/documents/bill_track/?draw=1&start=0&length=3000&search%5Bvalue%5D=&search%5Bregex%5D=false",
    searchedAt: "2026-12-13T17:02:33.182Z",
    rawSha256: "7b5d0c91b99792af3adde4395df027d64a1dd7090092d8ea8b73e569584c08f6",
    found:
      "Searched 2,660 entries. The data protection bill SB.648 lists two readings. Four Labour Act bills show no progress beyond a first reading. No consumer protection entry establishes an enacted change to Part XV. A bill alone cannot establish an amendment.",
  },
  privacy: {
    place: "Nigeria Data Protection Commission · Resources",
    url: "https://ndpc.gov.ng/resources/",
    searchedAt: "2026-12-13T17:02:37.281Z",
    rawSha256: "8cfbf8c5ec95caad8f27568ee3af6044dc38b066afe1b3dd1f6e85f15b37a3c2",
    found:
      "Checked the 25 listed PDF links. Both the Act and the implementation directive have the same addresses and editions. No superseding instrument was identified in this collection.",
  },
  commission: {
    place: "Nigeria Data Protection Commission · Home",
    url: "https://ndpc.gov.ng/",
    searchedAt: "2026-12-13T17:02:41.327Z",
    rawSha256: "345b049e41ba06538e07a15e1e4a1da599b485d8e06dde342bef7135494997f4",
    found:
      "The Commission continues to link the implementation directive. No replacement of the cited provisions was identified here.",
  },
  officers: {
    place: "Nigeria Data Protection Commission · Continuing professional development notice",
    url: "https://ndpc.gov.ng/wp-content/uploads/2026/06/Guidance-Notice-on-CPD-for-Data-Protection-Officers.pdf",
    searchedAt: "2026-12-13T17:02:44.500Z",
    rawSha256: "4ad25919d158653eb5037f3ebfafe83d80666161eeb7c40742cbdf73cc8bbc2d",
    found:
      "This notice addresses assessment of data protection officers under Article 14 and Schedule 3. It does not purport to replace the cited provisions.",
  },
  guidelines: {
    place: "NAFDAC · Guidelines index",
    url: "https://nafdac.gov.ng/regulatory-resources/guidelines/",
    searchedAt: "2026-12-13T17:02:45.076Z",
    rawSha256: "614550539f4e3b1b160439d77bffcd27353b59a8aa1d6caf41db935c1ea03f17",
    found:
      "The page loads a separate table. The table read on 13 December at 17:17 UTC has 172 entries. Its archived response has SHA-256 20c7daa6277429e0ad8ef0b5d71bfd60f6b618add61da5909f927a65fc49d522. Each of the eight cited addresses occurs once. The digest above identifies the page itself.",
  },
  unionBill: {
    place: "National Assembly · 2004 trade union bill",
    url: "https://nass.gov.ng/documents/download/806",
    searchedAt: "2026-12-13T17:02:48.263Z",
    rawSha256: "6b33d4daa691a15509ebebda6fe5b40077479910b4f5b0826648009f3af088aa",
    found: "The file ends mid-text and is a bill. It was not treated as the assented 2005 instrument.",
  },
  rights: {
    place: "Federal Competition and Consumer Protection Commission · Consumer rights",
    url: "https://fccpc.gov.ng/consumers/consumer-rights-responsibilities/rights-responsibilities/",
    searchedAt: "2026-12-13T17:02:50.200Z",
    rawSha256: "6aa45418fbefcccd6cf909cb7725d475484e39887515168e797cd74b1b17e74b",
    found:
      "The overview still cites Part XV. Its sales record summary adds a request condition absent from section 118. Rechecked the Gazette images and retained the statutory wording and impracticability exception.",
  },
  labourIndex: {
    place: "Nigerian Investment Promotion Commission · Labour Act listing",
    url: "https://nipc.gov.ng/external-resources/labour-act",
    searchedAt: "2026-12-13T17:03:42.358Z",
    rawSha256: "f23fde99b70081707ba7ea5e9b1f633699cc4426e68c13475176af7005577c13",
    found:
      "The main site lists the Labour Act. The mobile site did not supply a trusted TLS response. Checked the file on the approved main host instead.",
  },
  labourFile: {
    place: "Nigerian Investment Promotion Commission · Labour Act PDF",
    url: "https://nipc.gov.ng/assets/resources/labour-act/labour-act.pdf",
    searchedAt: "2026-12-13T17:03:45.932Z",
    rawSha256: "ee8bf3aa6607d6322327b51cc882f139d3e9a3c5bff9243b360dc122daae3eb6",
    found:
      "This is byte-identical to the registered edition. The five scoped passages also match the Ministry copy. No new section or broader interpretation of worker is approved by the comparison.",
  },
  taxGazette: {
    place: "Nigeria Revenue Service · Tax administration Gazette",
    url: "https://www.nrs.gov.ng/uploads/NIGERIA_TAX_ADMINISTRATION_ACT_2025_8c945071a7.pdf",
    searchedAt: "2026-12-13T17:22:33.915Z",
    rawSha256: "956092e5ec5aad8e8b9cda47d6dbb6bde4dacf1000e59df6fe73a5fc12abc403",
    found:
      "Compared the cited provisions and scoped definitions on printed pages A265–267, A269–270, A280–281, A330 and A332. This comparison does not resolve the separate section 148 commencement discrepancy.",
  },
  regulations: {
    place: "Federal Competition and Consumer Protection Commission · Regulations",
    url: "https://fccpc.gov.ng/resources-library/regulations/",
    searchedAt: "2026-12-13T17:20:51.313Z",
    rawSha256: "20c837d134c689f44cb2cda5a4c5c89051683ddd487f446d4aa0e51ecffd774b",
    found:
      "Checked the Commission’s list alongside the Gazette sections used in these three guides. No superseding text for those sections was identified on the list.",
  },
  exposure: {
    place: "Federal Competition and Consumer Protection Commission · Exposure notice",
    url: "https://fccpc.gov.ng/wp-content/uploads/2026/04/FCCPC-Consumer-Protection-Exposure-Notice.pdf",
    searchedAt: "2026-12-13T17:20:53.318Z",
    rawSha256: "7c270f62c75dbf2a62102046a3270d59980de7b40005153561c7de52ee288cea",
    found:
      "A consultation on draft consumer protection rules is not evidence of their enactment. No proposed wording was substituted for the Gazette.",
  },
  unionAct: {
    place: "National Assembly · Trade Union (Amendment) Act 2005 download",
    url: "https://nass.gov.ng/documents/download/5808",
    searchedAt: "2026-12-13T17:20:53.015Z",
    rawSha256: "8a5c968ed2c90a99754fdf0d412d4dda2b5c5c247d8913b0266e54d591ddf966",
    found:
      "Only a fragment could be extracted. The document was not relied on as a readable Act. The separate printed comparison and the limits on union dues remain necessary.",
  },
  wage2011: {
    place: "National Assembly · National Minimum Wage (Amendment) Act 2011",
    url: "https://nass.gov.ng/documents/download/5860",
    searchedAt: "2026-12-13T17:20:59.550Z",
    rawSha256: "499420d3be78d9835992bfe9b926b2f1be47189f1d6bd4b3337a7c1e0aa6597a",
    found:
      "The amendment concerns the National Minimum Wage Act. The title and text search identified no change to the Labour Act passages cited here.",
  },
  maritime: {
    place: "National Assembly · Nigerian Maritime Labour Act 2003",
    url: "https://nass.gov.ng/documents/download/5844",
    searchedAt: "2026-12-13T17:21:02.980Z",
    rawSha256: "742795727c940a91ad66cfd76992c3e0a7ebd14e2df2a67a7f6c974a7a159fc8",
    found:
      "This imperfect scan identifies the Dock Labour Act 1999 in the repeal provision. No change to the five cited Labour Act passages was identified in the text search.",
  },
  wage2000: {
    place: "National Assembly · National Minimum Wage (Amendment) Act 2000",
    url: "https://nass.gov.ng/documents/download/5809",
    searchedAt: "2026-12-13T17:21:05.451Z",
    rawSha256: "5bfd239d7c3a36ab4370e505f7067fcc8393fb1603bb499fb4b5622bf5095c7b",
    found:
      "This concerns the National Minimum Wage Act. No change to the cited Labour Act passages was identified in the text search.",
  },
} satisfies Record<string, AmendmentSearch>;

const reviewedEditions: ReadonlyArray<{
  instrument: string;
  url: string;
  rawSha256: string;
  places: readonly (keyof typeof observations)[];
}> = [
  {
    instrument: "CAC-CAMA-2020",
    url: "https://icrp.cac.gov.ng/assets/docs/CAMA-NOTE%20FINAL-FULL-VERSION.pdf",
    rawSha256: "d39745af4eaeceb8dbdc3678bb5d072b48ad5e022ead3b1cec7f94b88b01a2c8",
    places: [
      "acts",
      "tax",
      "taxAdministration",
      "cac",
      "finance2021",
      "finance2023",
      "finance2019",
      "revenue",
      "jointBoard",
      "facilitation",
      "finance2020",
    ],
  },
  {
    instrument: "NASS-NTAA-2025",
    url: "https://nass.gov.ng/documents/download/11250",
    rawSha256: "eb3ea717052f48492cc6441ad23f9e7ac2ad4782395db1c391580cc1adef20e2",
    places: ["acts", "tax", "revenue", "jointBoard", "taxGazette"],
  },
  {
    instrument: "NDPC-NDPA-2023",
    url: "https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf",
    rawSha256: "5bfb22cf7b344e92ecca9b80decf73db694a0d1000c4f42188f46e047d8df075",
    places: ["acts", "bills", "privacy", "taxAdministration"],
  },
  {
    instrument: "NDPC-GAID-2025",
    url: "https://ndpc.gov.ng/wp-content/uploads/2025/07/NDP-ACT-GAID-2025-MARCH-20TH.pdf",
    rawSha256: "e4359e90c9a11cd772f9605c797d6f36af000c58a27bfba251fa37a89824cc5a",
    places: ["privacy", "commission", "officers"],
  },
  {
    instrument: "NAFDAC-FSAN-GDL-004-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guidelines-for-Inspection-of-Micro-Scale-Enterprises-in-Nigeria.pdf",
    rawSha256: "e886bb426318c246fe0795fd3861e0c1b90f95629f6ac67aed4acb5c79f757d3",
    places: ["guidelines", "micro"],
  },
  {
    instrument: "NAFDAC-FSAN-GDL-005-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guidelines-for-Inspection-of-Small-Scale-Enterprises.pdf",
    rawSha256: "ed0eb2e3c7a93cefc8ceb7be1e49485c07f41d3b67bf5638c66e43649e71108b",
    places: ["guidelines", "small"],
  },
  {
    instrument: "NAFDAC-FSAN-GDL-001-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Guideline-for-Inspection-and-Requirements-for-Pre-Packaged-Food-Facilities-in-Nigeria.pdf",
    rawSha256: "73d97cf33bce46abd7a49a0861a1d1b2d2882f641d2c2418855bec96c4e0a01e",
    places: ["guidelines", "prepacked"],
  },
  {
    instrument: "NAFDAC-FRRA-GDL-002-01",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FR_and_R/Guidelines-for-Registration-of-Food-Products-Made-in-Nigeria.pdf",
    rawSha256: "cd126bb61bd7593b35d1a1ea4ef4f2ee6ce294cbc538cd777a63b1c72bf8204a",
    places: ["guidelines", "local"],
  },
  {
    instrument: "NAFDAC-FSAN-GDL-006-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/Current-Good-Manufacturing-Practice-Guidelines-for-Food-and-Food-Products.pdf",
    rawSha256: "c01d8664329296b37977144d5c1c224576e56e29d87a0e234e71912f430f0f42",
    places: ["guidelines", "recall"],
  },
  {
    instrument: "NAFDAC-FSAN-GDL-008-03",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FSAN/2025-2030/NAFDAC-Guidelines-for-Food-Hygienic-Practices.pdf",
    rawSha256: "f65f8912782749003aa7a2d09ad934480f9f799de671fe5e94a1fbdf7e1d7974",
    places: ["guidelines", "hygiene"],
  },
  {
    instrument: "NAFDAC-IE-GDL-001-02",
    url: "https://www.nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/INVESTIGATION_ENFORCEMENT_GUIDELINES/Guidelines-for-Handling-and-Disposal-of-Unwholesome-Medicines-and-Other-NAFDAC-Regulated-Products.pdf",
    rawSha256: "5af7328e2d8b26dcaed2ddc493dce02d20b01b759dfb124a11ca2aed3ba4d239",
    places: ["guidelines", "disposal"],
  },
  {
    instrument: "NAFDAC-FRR-GDL-003-01",
    url: "https://nafdac.gov.ng/wp-content/uploads/Files/Resources/Guidelines/FR_and_R/Guidelines-for-Advertisement-Control-of-Food-Products-in-Nigeria-Revised.pdf",
    rawSha256: "31c5bb7228b000f51de736bcf9610fd5e2fa97b17a6b0d549083b958641f87ce",
    places: ["guidelines", "ads"],
  },
  {
    instrument: "NIPC-LABOUR-ACT",
    url: "https://m.nipc.gov.ng/assets/resources/labour-act/labour-act.pdf",
    rawSha256: "ee8bf3aa6607d6322327b51cc882f139d3e9a3c5bff9243b360dc122daae3eb6",
    places: [
      "labourIndex",
      "labourFile",
      "acts",
      "bills",
      "unionBill",
      "unionAct",
      "wage2011",
      "maritime",
      "wage2000",
    ],
  },
  {
    instrument: "FCCPC-GAZETTE-2018",
    url: "https://fccpc.gov.ng/wp-content/uploads/2022/07/FCCPA-2018.pdf",
    rawSha256: "aa942cdef860387e8f984de52666e5683d12d6e2813cb47b10335e0bf82a07f5",
    places: ["acts", "bills", "rights", "regulations", "exposure"],
  },
];

/** Attach the later searches only to the precise text examined. Keep every constraint on
 * commencement, scope, unresolved amendments and conflicting copies from its original record. */
export function reviewedManualEdition(base: AmendmentRecord): AmendmentRecord {
  const edition = reviewedEditions.find(
    (e) => e.instrument === base.instrument && e.url === base.url && e.rawSha256 === base.rawSha256,
  );
  return { ...base, searches: edition?.places.map((id) => observations[id]) ?? [] };
}

export const manualGuideAmendmentRecords = guideAmendmentRecords
  .map(reviewedManualEdition)
  .filter((r) => r.searches.length > 0);
