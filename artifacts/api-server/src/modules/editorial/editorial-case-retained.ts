import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { sha256, type PublicationBundle } from "@workspace/valo-core";

type Candidate = PublicationBundle["candidate"];
type Source = PublicationBundle["sources"][number];
type Claim = Candidate["claims"][number];
type Read = (path: string) => string;

const root = resolve(import.meta.dirname, "../../../../..");
const readRepository: Read = (path) => readFileSync(resolve(root, path), "utf8");

/** Every file the candidates are built from, pinned to the bytes this builder was written against.
 * A changed file refuses the build instead of quietly shifting what a case reviews. */
export const editorialCaseRetainedFiles = [
  {
    path: "docs/evaluation-candidates/editorial.json",
    sha256: "0ab6541ff3336e886ef42efff1d1f9ad38bcd2df0cdec65d62f50327c38e9f9c",
  },
  {
    path: "docs/content-candidates/r1-content-intake-manifest.json",
    sha256: "a66a3656808ae380eb7104e52e291072563f45035ea47f5428ecf8f952389a1e",
  },
  {
    path: "docs/content-candidates/regulatory-guidance-registration-tax.md",
    sha256: "e861b300dd2c23a21e46128659f4834739c27ece7a402d6a6531f7722c0322f8",
  },
  {
    path: "docs/content-candidates/practical-guide-candidates.md",
    sha256: "229728d08404c45f1bd98318fb0960396a85e78b36ffb1dc22779f1457e9ed82",
  },
  {
    path: "docs/content-candidates/business-name-release-candidate.md",
    sha256: "d296b136e8f77b52b90d81e41fbad15904e4db0c178c67ef30e32cdc10b2f508",
  },
  {
    path: "docs/content-candidates/business-name-source-passages.json",
    sha256: "18410ef30dabbdf615a551b6202decbe82f9abef3d5de2b3ee617f97e98b558e",
  },
  {
    path: "docs/content-candidates/business-name-source-retrieval.json",
    sha256: "f06d18c23f17a6cf0142557c8faff75b7ca841caf0be3982976c444d7de8f3a8",
  },
  {
    path: "docs/content-candidates/source-evidence/registration-tax-passages.json",
    sha256: "1857568c0adb1630efcbc338d03a8c24446bf66a55356a9f6b75f6a974eec794",
  },
  {
    path: "docs/content-candidates/source-evidence/registration-tax-retrieval.json",
    sha256: "1bcde123c1f395a911c713e1d74748e56cdacf4525a50570cce86e8e5ea2c9d1",
  },
  {
    path: "docs/valo/evidence/business-name/candidate.json",
    sha256: "712e9ba35c9caa5a5546deda655aabd6fab113eefb355e796beaeba1c24c7106",
  },
] as const;
type RetainedPath = (typeof editorialCaseRetainedFiles)[number]["path"];

/** The case-bound cases this builder can build, with the retained candidate each starts from. */
export const buildableEditorialCases = {
  "EVAL-EDP-C004": "GUD-01",
  "EVAL-EDP-C013": "GUD-01",
  "EVAL-EDP-C015": "GUD-01",
  "EVAL-EDP-C017": "GUD-01",
  "EVAL-EDP-C018": "GUD-01",
  "EVAL-EDP-C019": "GUD-01",
  "EVAL-EDP-C020": "CAMA 814 rule candidate",
  "EVAL-EDP-C030": "GUD-09",
  "EVAL-EDP-C034": "GUIDE-C01",
  "EVAL-EDP-C035": "GUD-01",
  "EVAL-EDP-C036": "GUD-01",
  "EVAL-EDP-C040": "GUD-01",
  "EVAL-EDP-C041": "GUD-01",
  "EVAL-EDP-C060": "GUD-01",
} as const;

/** The case-bound cases this repository cannot build yet, and the text each still needs. */
export const unbuildableEditorialCases = {
  "EVAL-EDP-C005":
    "The full current CAC business-name service page. The repository keeps its registration-steps passage and the hash of the 14 November capture, not the page.",
  "EVAL-EDP-C006":
    "The relevant operative procedural text. The research describes the narrow NAFDAC candidate only in prose, and the guidance nearest it (GUD-19) cites NAFDAC guidelines kept only as addresses, hashes and page locations. The full NAFDAC Act (Cap F33) is retained.",
  "EVAL-EDP-C007":
    "GAID 2025 article 27 and NDPA sections 24 and 65, which GUD-11 (the candidate for this scope) relies on, and the NDPA's operative-date evidence. Only NDPA sections 2–3 and 27 are retained.",
  "EVAL-EDP-C008":
    "Both official NTAA copies in full, the authoritative release's provenance and the commencement and transition evidence. Only selected NTAA sections and the copies' hashes are retained.",
  "EVAL-EDP-C011":
    "The commentary or compilation proposed for reuse. Copyright Act section 3(b) is retained, but no third-party commentary or compilation is.",
  "EVAL-EDP-C021":
    "CAMA sections 18 and 19 and the original section 283. Section 20 and the Business Facilitation Act's Schedule Part I are retained.",
  "EVAL-EDP-C022": "The NAFDAC 2025 draft regulations and their official draft-regulations listing.",
  "EVAL-EDP-C023": "The NAFDAC scheme guidance and the live MSME descriptions, as separate source versions.",
  "EVAL-EDP-C024":
    "A reviewable text of the NAFDAC rule candidate, and a changed rule its fixtures can run against. The rule exists only as code (lib/valo-core), and the guidance nearest it (GUD-19) cites NAFDAC guidelines kept only as addresses, hashes and page locations. The full NAFDAC Act and the 20 NAFDAC rule fixtures are retained.",
  "EVAL-EDP-C025": "The dated NAFDAC tariff or concession source with its historical period.",
  "EVAL-EDP-C026": "The GAID issuance page and its independently obtained operative-date evidence.",
  "EVAL-EDP-C027":
    "A candidate scoped to information before direct collection whose cited provisions are retained. GUD-11 relies on NDPA sections 24 and 65 and GAID 2025 article 27, which are not, and the NDPA section 27 rule candidate exists only as code. NDPA sections 2–3 and 27 are retained.",
  "EVAL-EDP-C028":
    "Both official NTAA copies in full, including the pages that print the conflicting commencement years.",
  "EVAL-EDP-C029": "Both NTAA copies' differing fixed-asset definition passages.",
  "EVAL-EDP-C031":
    "A candidate limited to one state, with that state's evidence. No retained candidate is state-limited, and the case forbids inventing state law.",
  "EVAL-EDP-C032":
    "An instrument that takes effect after the assessment date, with its effective-period evidence. Every retained instrument is already in force.",
  "EVAL-EDP-C033":
    "The contract candidate's supporting evidence: Copyright Act sections 28 and 30, CAMA sections 95–96, FCCPA section 138(3) and NDPA section 29, which are kept only as addresses and locators.",
} as const;

export type EditorialCaseId = keyof typeof buildableEditorialCases;
export type EditorialCaseCandidate = {
  caseId: EditorialCaseId;
  /** The digest of the case's corpus row, as the allocation package records it. */
  caseHash: string;
  base: (typeof buildableEditorialCases)[EditorialCaseId];
  /** The corpus's input mutation, verbatim. */
  inputMutation: string;
  /** What this builder changed in the base, in plain words. */
  change: string;
  /** A real result the case needs before its candidate may be reviewed, or null. */
  prerequisite: string | null;
  /** Whether the candidate's content (its version aside) differs from its retained base. */
  candidateEdited: boolean;
  /** Whether the case altered a source record of its base. Adding a retained page is not altering. */
  evidenceEdited: boolean;
  candidate: Candidate;
  sources: Source[];
};
export type UnbuildableEditorialCase = { caseId: string; caseHash: string; needs: string };

type Passage = { id: string; locator: string; text: string; hash: string };
type Instrument = {
  url: string;
  title: string;
  issuingBody: string;
  retrievedAt: string;
  effectiveFrom: string;
};

const DAY = 86_400_000;
/** The business-name binding treats a retained source as current for 30 days after its retrieval
 * (modules/sources/business-name-candidate-binding.ts); the case candidates use the same bound. */
const freshDays = 30;
const iso = (value: string | number) => new Date(value).toISOString();
function fail(code: string): never {
  throw Error(code);
}

function once(text: string, part: string, code: string) {
  const at = text.indexOf(part);
  if (at < 0 || text.indexOf(part, at + 1) >= 0) fail(code);
  return at;
}
function replaceOnce(text: string, from: string, to: string) {
  once(text, from, "EDITORIAL_CASE_CHANGE_ANCHOR");
  return text.replace(from, to);
}
/** An exact part of a retained passage under its own name and locator, such as one page of it or
 * the definition a claim relies on. A request carries only what its claims cite, which keeps it
 * within the lane's input bound. */
function part(passage: Passage, id: string, locator: string, text: string): Passage {
  once(passage.text, text, `EDITORIAL_CASE_PART_NOT_IN_PASSAGE:${id}`);
  return { id, locator, text, hash: sha256(text) };
}
/** The exact retained text from one unique anchor to the end of the next occurrence of another. */
function quote(passage: Passage, from: string, to: string) {
  const start = once(passage.text, from, `EDITORIAL_CASE_QUOTE_ANCHOR:${passage.id}`);
  const end = passage.text.indexOf(to, start);
  if (end < 0) fail(`EDITORIAL_CASE_QUOTE_ANCHOR:${passage.id}`);
  return passage.text.slice(start, end + to.length);
}

function readRetained(read: Read) {
  const files = new Map<RetainedPath, string>();
  for (const file of editorialCaseRetainedFiles) {
    const text = read(file.path);
    if (sha256(text) !== file.sha256) fail(`EDITORIAL_CASE_RETAINED_FILE_CHANGED:${file.path}`);
    files.set(file.path, text);
  }
  const file = (path: RetainedPath) => files.get(path)!;
  // Parsed JSON; each caller states the shape it reads from a file the pin above has fixed.
  const json = (path: RetainedPath): unknown => JSON.parse(file(path));

  type Extracted = {
    passageID: string;
    sourceID: string;
    locator: string;
    exactExtractedText: string;
    textSHA256: string;
  };
  const passages = new Map<string, Passage>();
  const add = (passage: Passage) => {
    if (sha256(passage.text) !== passage.hash) fail(`EDITORIAL_CASE_PASSAGE_CHANGED:${passage.id}`);
    const known = passages.get(passage.id);
    if (known && known.hash !== passage.hash) fail(`EDITORIAL_CASE_PASSAGE_CONFLICT:${passage.id}`);
    passages.set(passage.id, passage);
  };
  for (const path of [
    "docs/content-candidates/business-name-source-passages.json",
    "docs/content-candidates/source-evidence/registration-tax-passages.json",
  ] as const)
    for (const p of (json(path) as { passages: Extracted[] }).passages)
      add({ id: p.passageID, locator: p.locator, text: p.exactExtractedText, hash: p.textSHA256 });
  const evidence = json("docs/valo/evidence/business-name/candidate.json") as {
    references: { sourceId: string; url: string; fetchedAt: string }[];
    passages: { id: string; text: string; hash: string }[];
    locators: Record<string, string>;
  };
  const process = evidence.passages.find((p) => p.id === "process") ?? fail("EDITORIAL_CASE_PROCESS_MISSING");
  add({ id: "CAC-BN-PROCESS", locator: evidence.locators.process!, text: process.text, hash: process.hash });
  const passage = (id: string) => passages.get(id) ?? fail(`EDITORIAL_CASE_PASSAGE_MISSING:${id}`);

  type Retrieval = { id: string; url: string; retrievedAt: string; rawSHA256: string };
  const camaRetrieval = (
    json("docs/content-candidates/business-name-source-retrieval.json") as Retrieval[]
  ).find((r) => r.id === "cama_2020");
  const ntaaRetrieval = (
    json("docs/content-candidates/source-evidence/registration-tax-retrieval.json") as Retrieval[]
  ).find((r) => r.id === "ntaa_nass_2025");
  const taxSources = (
    json("docs/content-candidates/source-evidence/registration-tax-passages.json") as {
      sources: Record<string, { rawSHA256: string }>;
    }
  ).sources;
  // The two passage files name one CAMA copy and one NTAA copy by their raw hashes.
  if (
    !camaRetrieval ||
    !ntaaRetrieval ||
    taxSources["CAC-CAMA-2020"]?.rawSHA256 !== camaRetrieval.rawSHA256 ||
    taxSources["NASS-NTAA-2025"]?.rawSHA256 !== ntaaRetrieval.rawSHA256
  )
    fail("EDITORIAL_CASE_SOURCE_IDENTITY_CHANGED");
  const guidance = file("docs/content-candidates/regulatory-guidance-registration-tax.md");
  // Each effective date is the one the retained text states.
  once(passage("CAMA-COMMENCEMENT").text, "[7th Day of August, 2020]", "EDITORIAL_CASE_COMMENCEMENT_CHANGED");
  once(guidance, "NASS prints a 26 June 2025 commencement", "EDITORIAL_CASE_COMMENCEMENT_CHANGED");
  const processReference =
    evidence.references.find((r) => r.sourceId === "CAC-BN-PROCESS") ??
    fail("EDITORIAL_CASE_PROCESS_MISSING");
  const instruments = {
    cama: {
      url: camaRetrieval.url,
      title: "Companies and Allied Matters Act 2020",
      issuingBody: "Corporate Affairs Commission (official copy)",
      retrievedAt: iso(camaRetrieval.retrievedAt),
      effectiveFrom: "2020-08-07T00:00:00+01:00",
    },
    ntaa: {
      url: ntaaRetrieval.url,
      title: "Nigeria Tax Administration Act 2025 (National Assembly copy)",
      issuingBody: "National Assembly of Nigeria",
      retrievedAt: iso(ntaaRetrieval.retrievedAt),
      effectiveFrom: "2025-06-26T00:00:00+01:00",
    },
    // A service page has no commencement: it is known to say this from its capture.
    cacProcess: {
      url: processReference.url,
      title: "Corporate Affairs Commission business-name service page",
      issuingBody: "Corporate Affairs Commission",
      retrievedAt: iso(processReference.fetchedAt),
      effectiveFrom: iso(processReference.fetchedAt),
    },
  } satisfies Record<string, Instrument>;
  return { file, json, passage, instruments };
}
type Retained = ReturnType<typeof readRetained>;

function sourceRecord(passage: Passage, instrument: Instrument): Source {
  return {
    id: passage.id,
    url: instrument.url,
    title: `${instrument.title}, ${passage.locator}`,
    issuingBody: instrument.issuingBody,
    text: passage.text,
    hash: passage.hash,
    jurisdiction: "NG",
    retrievedAt: instrument.retrievedAt,
    freshUntil: iso(Date.parse(instrument.retrievedAt) + freshDays * DAY),
    effectiveFrom: instrument.effectiveFrom,
    effectiveTo: null,
    // Not approved through the source gate; no operative-text or amendment decision has been made.
    status: "held",
    operativeTextConfirmed: false,
    amendmentsResolved: false,
  };
}

export {
  fail,
  iso,
  once,
  part,
  quote,
  readRepository,
  readRetained,
  replaceOnce,
  sourceRecord,
  type Candidate,
  type Claim,
  type Passage,
  type Read,
  type Retained,
  type Source,
};
