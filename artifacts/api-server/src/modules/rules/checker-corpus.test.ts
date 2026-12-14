import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  ownerConfirmedChecks,
  evaluateReleasedSourceFamily,
  privacyV2Hash,
  productV2Hash,
  taxV2Hash,
  richCheckerFactsSchema,
  checkerFactsSchema,
  sourceFamilyAlgorithmHashes,
} from "@workspace/valo-core";
import {
  corpusDifferences,
  corpusDifferencesFor,
  mapCorpusCase,
  runCorpusCase,
  type CorpusCase,
} from "./checker-corpus";

// RUL-008 (docs/architecture/checker-scenarios.md): the frozen corpus of 80 scenarios, put to the live
// requirements check with the four rules prepared in the repository, as the owner's sign-off would
// release them (decision 0020), from copies of their official texts that hold their passages. Nothing
// is released, stored or reviewed, no model is called, and the corpus is not changed.
process.env.DATABASE_URL ??= "postgresql://unused@localhost/unused";
const signoff = await import("../editorial/owner-rule-signoff");
const { capturedGuidePassages, guidancePolicy } = await import("../publication");
const { ownerRuleTextCopies } = await import("../../test-support/owner-rule-texts");

const root = fileURLToPath(new URL("../../../../../", import.meta.url));
const corpusBytes = readFileSync(`${root}docs/evaluation-candidates/checker.json`);
const corpus = JSON.parse(corpusBytes.toString("utf8")) as {
  prioritySectors: string[];
  cases: (CorpusCase & { facts: { geography: { stateOrFCT: unknown } } })[];
};
const { now, captures, records } = await ownerRuleTextCopies(
  signoff.ownerRuleCandidates[0]!.scenarios[0]!.asOfDate,
);
const { policy } = await guidancePolicy();
const rules = signoff.ownerRuleCandidates.map((candidate) => {
  const prepared = signoff.prepareOwnerRule(candidate, {
    version: 1,
    captures,
    passages: capturedGuidePassages(captures),
    records,
    policy,
    confirmed: ownerConfirmedChecks,
    now,
  });
  assert.deepEqual(prepared.holds, [], candidate.rule.id);
  return prepared.rule;
});
const trusted = new Set(rules.map((r) => r.manifestHash));
const runs = corpus.cases.map((c) => runCorpusCase(c, rules, { now, trusted }));
const count = (values: unknown[]) =>
  Object.fromEntries(
    [...new Set(values.map((v) => JSON.stringify(v)))].map((v) => [
      v,
      values.filter((x) => JSON.stringify(x) === v).length,
    ]),
  );

test("the frozen corpus is unchanged and holds RUL-008's 80 scenarios across six sectors, the three checked places, other states, unknowns and date boundaries", () => {
  // The checksum the corpus was frozen with, which its challenge record and runner also pin.
  const challenge = JSON.parse(readFileSync(`${root}docs/valo/source-checker-challenges-v1.json`, "utf8"));
  assert.equal(createHash("sha256").update(corpusBytes).digest("hex"), challenge.originalCorpusSha256);
  assert.equal(corpus.cases.length, 80);
  assert.equal(new Set(corpus.cases.map((c) => c.caseID)).size, 80);
  assert.deepEqual(new Set(corpus.cases.map((c) => c.facts.sector)), new Set(corpus.prioritySectors));
  assert.equal(corpus.prioritySectors.length, 6);
  const places = count(corpus.cases.map((c) => c.facts.geography.stateOrFCT));
  assert.deepEqual([places['"Lagos"'], places['"FCT"'], places['"Bayelsa"']], [21, 21, 19]);
  const tagged = (tag: string) => corpus.cases.filter((c) => c.coverageTags.includes(tag)).length;
  assert.equal(tagged("other_state_gap"), 17);
  assert.equal(tagged("unknown") + tagged("unanswered"), 15);
  // Four dates other than the corpus's own: before each of three Acts took effect, and a future one.
  assert.deepEqual(
    corpus.cases
      .map((c) => c.assessmentDate)
      .filter((d) => d !== "2026-11-13")
      .sort(),
    ["2019-12-31", "2022-12-31", "2025-12-31", "2030-01-01"],
  );
  assert.equal(
    corpus.cases.filter((c) => c.executionPreconditions.intentionalEligibilityFailureScenario).length,
    6,
  );
});

test("each of the 80 scenarios is put to the live check as a business would answer it, and every result keeps the corpus's conditions: national only, no deadline or reminder, no certification, unknowns never an exemption, and holds kept", () => {
  assert.equal(runs.length, 80);
  for (const run of runs) assert.deepEqual(run.checks, allTrue, run.caseId);
  // The one answer a case implies without stating it: who carries on the business.
  assert.deepEqual(
    new Set(runs.flatMap((r) => r.mapping.assumed.map((a) => `${a.answer}=${String(a.value)}`))),
    new Set(["operatorRole=proprietor"]),
  );
  // A mapped case's answers are the check's own: they parse, and say only what the case says.
  for (const c of corpus.cases) {
    const { facts, notAsked, translated } = mapCorpusCase(c);
    const said = Object.keys(c.facts).filter((f) => !["sector", "geography", "sourceContext"].includes(f));
    const answered = new Set(Object.keys(Object.values(facts.rich ?? {})[0] ?? {}));
    for (const fact of said)
      assert.ok(
        answered.has(fact) || notAsked.includes(fact) || translated.some((t) => t.fact === fact),
        `${c.caseID}: ${fact}`,
      );
  }
  // A case that tests a hold meets it: its rule gives no result, or the check refuses the date.
  assert.deepEqual(
    Object.fromEntries(
      runs
        .filter((r) => r.expected.applicability === "held")
        .map((r) => [
          r.caseId,
          r.live.outcome === "held"
            ? r.live.hold
            : `refused: ${r.live.outcome === "refused" ? r.live.reason : ""}`,
        ]),
    ),
    {
      "CHK-CAND-CAMA-019": "cac-business-name-814: Outside effective period",
      "CHK-CAND-NDPA-019": "ndpa-27-collection-information: Outside effective period",
      "CHK-CAND-NDPA-020": "ndpa-27-collection-information: Evidence is stale or not yet checked",
      "CHK-CAND-NTAA-017": "ntaa-11-company-return: Outside effective period",
      "CHK-CAND-NTAA-020": "refused: Future assessments are not supported",
      "CHK-CAND-NAFDAC-020": "nafdac-f33-product-registration: No trusted eligible publication manifest",
    },
  );
});
const allTrue = {
  sameResultTwice: true,
  nationalOnly: true,
  noDeadlineOrReminder: true,
  noCertification: true,
  unknownsNotExemptions: true,
  heldWhenExpected: true,
  reviewHoldOffersNoTask: true,
};

test("the prepared rules give the frozen expectation for 75 cases and the recorded research result for the other five", () => {
  const differing = runs.filter((r) => !r.matchesExpected);
  assert.equal(runs.length - differing.length, 75);
  assert.deepEqual(corpusDifferencesFor(rules), corpusDifferences);
  assert.deepEqual(
    Object.fromEntries(
      differing.map((r) => [r.caseId, r.live.outcome === "result" ? r.live.label : r.live.outcome]),
    ),
    Object.fromEntries(Object.entries(corpusDifferences).map(([id, d]) => [id, d.live])),
  );
});

test("only the three recorded product calculations change the research note's answer", () => {
  const changed: Record<string, string> = {};
  for (const run of runs) {
    if (run.live.outcome !== "result" || run.live.label === run.noteLabel) continue;
    assert.equal(run.noteLabel, "Likely relevant");
    assert.equal(run.live.taskOffered, false);
    changed[run.caseId] = run.live.label;
  }
  assert.deepEqual(changed, {
    "CHK-CAND-NAFDAC-009": "May apply",
    "CHK-CAND-NAFDAC-012": "More information needed",
    "CHK-CAND-NAFDAC-016": "May apply",
  });
});

test("the product adapter binds the reviewed code and keeps the original 72/80 run reproducible", () => {
  const hash = createHash("sha256");
  for (const name of ["checker-source-candidates.ts", "checker-product-v2.ts"])
    hash.update(readFileSync(`${root}lib/valo-core/src/${name}`, "utf8").replaceAll("\r\n", "\n"));
  assert.equal(hash.digest("hex"), productV2Hash);
  const v1 = {
    family: "product",
    version: "source-family-v1",
    algorithmHash: sourceFamilyAlgorithmHashes.product,
  } as const;
  const candidate = signoff.ownerRuleCandidates.find((c) => c.rule.evaluator?.family === "product")!;
  const previous = signoff.prepareOwnerRule(
    { ...candidate, rule: { ...candidate.rule, evaluator: v1 } },
    {
      version: 1,
      captures,
      passages: capturedGuidePassages(captures),
      records,
      policy,
      confirmed: ownerConfirmedChecks,
      now,
    },
  ).rule;
  const original = rules.map((r) => (r.id === previous.id ? previous : r));
  const trusted = new Set(original.map((r) => r.manifestHash));
  const before = corpus.cases.map((c) => runCorpusCase(c, original, { now, trusted }));
  assert.equal(before.filter((r) => r.matchesExpected).length, 72);
  assert.deepEqual(
    before
      .filter((r) => !r.matchesExpected)
      .map((r) => r.caseId)
      .sort(),
    Object.keys(corpusDifferencesFor(original)).sort(),
  );
  for (const run of before) {
    assert.deepEqual(run.checks, allTrue, run.caseId);
    if (run.live.outcome === "result") assert.equal(run.live.label, run.noteLabel, run.caseId);
  }
  const context = { ...previous, asOfDate: "2026-11-13" };
  assert.throws(
    () => evaluateReleasedSourceFamily({ ...v1, algorithmHash: productV2Hash }, {}, context),
    /Unsupported/,
  );
  assert.throws(
    () =>
      evaluateReleasedSourceFamily(
        { ...v1, version: "product-activity-v2", family: "privacy", algorithmHash: productV2Hash },
        {},
        context,
      ),
    /Unsupported/,
  );
});

const evaluate = (family: "privacy" | "tax" | "product", details: Record<string, unknown>) => {
  const rule = rules.find((r) => r.evaluator?.family === family)!;
  return evaluateReleasedSourceFamily(rule.evaluator!, richCheckerFactsSchema.parse({ [family]: details }), {
    ...rule,
    asOfDate: "2026-12-14",
  });
};

test("a negative territorial result needs six explicit negatives, and every connection matters independently", () => {
  const keys = [
    "operatesInNigeria",
    "processingOccursInNigeria",
    "dataSubjectsInNigeria",
    "controllerDomiciledInNigeria",
    "controllerResidentInNigeria",
    "processorConnectionInNigeria",
  ];
  const facts = {
    processesPersonalData: true,
    controllerRole: "controller",
    collectionMethod: "direct",
    section3Exception: "none",
    ...Object.fromEntries(keys.map((k) => [k, false])),
  };
  assert.equal(evaluate("privacy", facts).label, "Not indicated by these answers");
  for (const key of keys) {
    assert.equal(evaluate("privacy", { ...facts, [key]: true }).label, "Likely relevant");
    for (const status of ["unanswered", "unknown", "not_applicable"]) {
      const result = evaluate("privacy", { ...facts, [key]: { status, value: null } });
      assert.equal(result.label, "More information needed");
      assert.deepEqual(result.missingAnswerStates, [{ field: "rich.privacy." + key, state: status }]);
      assert.equal(result.sourceLinkedTaskEligible, false);
    }
  }
});

test("partnerships and earlier assessment periods never create a company filing task", () => {
  const hash = createHash("sha256");
  for (const name of ["checker-source-candidates.ts", "checker-tax-v2.ts"])
    hash.update(readFileSync(`${root}lib/valo-core/src/${name}`, "utf8").replaceAll("\r\n", "\n"));
  assert.equal(hash.digest("hex"), taxV2Hash);
  const partnership = evaluate("tax", {
    legalForm: "ordinary_unincorporated_partnership",
    incorporatedAsCompany: false,
    nonresident: false,
  });
  assert.equal(partnership.label, "More information needed");
  assert.match(partnership.sourceReviewHold!, /classification/);
  assert.equal(partnership.sourceLinkedTaskEligible, false);
  const company = { legalForm: "company", incorporatedInNigeria: true };
  const earlier = { ...company, accountingPeriodStart: "2025-01-01", accountingPeriodEnd: "2025-12-31" };
  const tax = rules.find((r) => r.evaluator?.family === "tax")!;
  const v1 = {
    family: "tax",
    version: "source-family-v1",
    algorithmHash: sourceFamilyAlgorithmHashes.tax,
  } as const;
  const context = { ...tax, asOfDate: "2026-12-14" };
  assert.throws(
    () => evaluateReleasedSourceFamily({ ...v1, algorithmHash: taxV2Hash }, {}, context),
    /Unsupported/,
  );
  assert.equal(
    evaluateReleasedSourceFamily(v1, richCheckerFactsSchema.parse({ tax: earlier }), context).label,
    "Likely relevant",
  );
  for (const period of [
    earlier,
    { ...earlier, accountingPeriodEnd: "2026-01-01" },
    { ...company, accountingPeriodEnd: "2025-10-31" },
  ]) {
    const result = evaluate("tax", period);
    assert.match(result.sourceReviewHold!, /assessment year/);
    assert.equal(result.sourceLinkedTaskEligible, false);
  }
  const input = signoff.ownerRuleCandidates.find((c) => c.rule.evaluator?.family === "tax")!.scenarios[0]!
    .facts;
  assert.throws(
    () =>
      checkerFactsSchema.parse({
        ...input,
        rich: { tax: { ...earlier, accountingPeriodStart: "2026-01-01" } },
      }),
    /end must not precede/,
  );
  assert.equal(evaluate("tax", { ...company, accountingPeriodStart: "2026-01-01" }).label, "Likely relevant");
});

test("a named activity is distinct from a registration or an application route", () => {
  const product = { productCategory: "processed_food", commercialSupplyInNigeria: true };
  const general = evaluate("product", product);
  assert.equal(general.label, "More information needed");
  assert.deepEqual(general.missingFacts, ["rich.product.manufacturesInNigeria", "rich.product.activity"]);
  assert.equal(general.sourceLinkedTaskEligible, false);
  for (const activity of [
    "manufacture",
    "resale_only",
    "sell",
    "distribute",
    "export",
    "advertise",
    "import",
    "import_and_distribute",
  ]) {
    const result = evaluate("product", { ...product, activity });
    assert.equal(result.label, "Likely relevant", activity);
    if (["resale_only", "sell", "distribute", "import", "import_and_distribute"].includes(activity))
      assert.equal(result.sourceLinkedTaskEligible, false, activity);
    for (const productRegistration of [
      "supplier_registration_claimed",
      "current_for_product_and_manufacturer",
    ])
      assert.equal(
        evaluate("product", { ...product, activity, productRegistration }).sourceLinkedTaskEligible,
        false,
      );
  }
  assert.equal(
    evaluate("product", { ...product, activity: "manufacture", manufacturesInNigeria: false }).label,
    "More information needed",
  );
  assert.equal(
    evaluate("product", {
      ...product,
      activity: "service_use_only",
      manufacturesInNigeria: false,
      ownBrandOrRepackaging: false,
    }).label,
    "More information needed",
  );
  for (const result of [
    evaluate("product", { ...product, activity: "own_brand_repackaging" }),
    evaluate("product", {
      ...product,
      productCategory: "claimed_cosmetic",
      therapeuticClaims: true,
      activity: "sell",
    }),
  ]) {
    assert.equal(result.label, "May apply");
    assert.ok(result.sourceReviewHold);
    assert.equal(result.sourceLinkedTaskEligible, false);
  }
});

test("a sample permit is limited to the named classes, stated activity and conditions", () => {
  const sample = {
    activity: "sample_for_registration_only",
    productCategory: "cosmetic",
    manufacturesInNigeria: true,
    commercialSupplyInNigeria: false,
    specialSamplePermit: "permit_held",
    permitScopeMatchesActivity: true,
    permitConditionsSatisfied: true,
  };
  for (const productCategory of ["cosmetic", "drug", "drug_product", "medical_device"]) {
    for (const context of [
      sample,
      { ...sample, activity: "import_sample_for_registration", manufacturesInNigeria: false },
    ]) {
      const result = evaluate("product", { ...context, productCategory });
      assert.equal(result.label, "Not indicated by these answers");
      assert.equal(result.sourceLinkedTaskEligible, false);
      assert.match(result.nextStep, /separately/);
    }
  }
  for (const change of [
    { productCategory: "water" },
    { productCategory: "processed_food" },
    { manufacturesInNigeria: false },
    { commercialSupplyInNigeria: true },
    { specialSamplePermit: "none" },
    { permitScopeMatchesActivity: false },
    { permitConditionsSatisfied: false },
  ]) {
    const held = evaluate("product", { ...sample, ...change });
    assert.equal(held.label, "More information needed");
    assert.ok(held.sourceReviewHold);
    assert.equal(held.sourceLinkedTaskEligible, false);
  }
  assert.equal(
    evaluate("product", { ...sample, activity: "sell", commercialSupplyInNigeria: true }).label,
    "Likely relevant",
  );
});

test("the versioned household calculation keeps signed v1 results and binds the replacement to its own implementation", () => {
  const hash = createHash("sha256");
  for (const name of ["checker-source-candidates.ts", "checker-privacy-v2.ts"])
    hash.update(readFileSync(`${root}lib/valo-core/src/${name}`, "utf8").replaceAll("\r\n", "\n"));
  assert.equal(hash.digest("hex"), privacyV2Hash);
  const example = corpus.cases.find((c) => c.caseID === "CHK-CAND-NDPA-009")!;
  const { facts } = mapCorpusCase(example);
  const rule = rules.find((r) => r.evaluator?.family === "privacy")!;
  const context = {
    version: rule.version,
    manifestHash: rule.manifestHash,
    sources: rule.sources,
    asOfDate: example.assessmentDate,
  };
  const v1 = {
    family: "privacy",
    version: "source-family-v1",
    algorithmHash: sourceFamilyAlgorithmHashes.privacy,
  } as const;
  assert.equal(evaluateReleasedSourceFamily(v1, facts.rich, context).label, "More information needed");
  assert.equal(evaluateReleasedSourceFamily(rule.evaluator!, facts.rich, context).label, "Likely relevant");
  assert.throws(
    () => evaluateReleasedSourceFamily({ ...v1, algorithmHash: privacyV2Hash }, facts.rich, context),
    /Unsupported/,
  );
});

test("the run's report names, for each scenario, the live result, the research note's, the corpus's expected one, the checks and how its facts were put", () => {
  const report = {
    corpus: {
      path: "docs/evaluation-candidates/checker.json",
      sha256: createHash("sha256").update(corpusBytes).digest("hex"),
    },
    rules: rules.map((r) => ({
      id: r.id,
      version: r.version,
      manifestHash: r.manifestHash,
      evaluator: r.evaluator,
    })),
    evaluatedAt: now.toISOString(),
    summary: {
      cases: runs.length,
      matchingExpected: runs.filter((r) => r.matchesExpected).length,
      differing: Object.keys(corpusDifferences).length,
      checksKept: runs.filter((r) => Object.values(r.checks).every(Boolean)).length,
      accepted: 0,
    },
    notice:
      "A run of the frozen scenarios through the requirements check with rules prepared as the owner signs them. It accepts no requirement and no expected result, and no person or model reviewed it.",
    differences: corpusDifferences,
    runs,
  };
  assert.deepEqual(report.summary, {
    cases: 80,
    matchingExpected: 75,
    differing: 5,
    checksKept: 80,
    accepted: 0,
  });
  const path = process.env.VALO_CHECKER_CORPUS_RUN;
  if (path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
  }
});

test("against the rule versions a registry releases, each case whose rule is released is run as before, and each other case is reported as not released", async () => {
  const { runCorpusAgainstReleased } = await import("./checker-corpus");
  const label = (r: (typeof runs)[number]) => (r.live.outcome === "result" ? r.live.label : r.live.outcome);
  const all = runCorpusAgainstReleased(corpus.cases, rules, { now, trusted });
  assert.deepEqual(
    all.map((r) => ("notReleased" in r ? null : label(r))),
    runs.map(label),
  );
  const businessName = rules.filter((r) => r.id === "cac-business-name-814");
  const one = runCorpusAgainstReleased(corpus.cases, businessName, { now, trusted });
  const ran = one.flatMap((r) => ("notReleased" in r ? [] : [r]));
  assert.equal(ran.length, 20);
  assert.deepEqual(ran.map(label), runs.filter((r) => r.ruleId === "cac-business-name-814").map(label));
  assert.deepEqual(
    new Set(one.flatMap((r) => ("notReleased" in r ? [r.ruleId] : []))),
    new Set(["ndpa-27-collection-information", "ntaa-11-company-return", "nafdac-f33-product-registration"]),
  );
});
