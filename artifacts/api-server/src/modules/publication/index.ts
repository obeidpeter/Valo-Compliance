/**
 * The publication module's public entry: the operational publication policy and its restrictions,
 * release artifacts, intake and content of original operational templates and the list of those whose
 * AI preparation is supported, a guide's document and its canonical content, its claim map, its own
 * policy, rights record, amendment records, mechanical checks and assembled bundle, the prepared
 * candidates awaiting their reviews, their mechanical, export, rights and final checks, a bundle's
 * export records and the hashes that bind its manifest, the check that drafting can log in, the
 * templates that state the law (their claim maps, candidate, policy and assembled bundle), the
 * sections of the retained content candidates, and the publisher that releases a reviewed version.
 * Code outside artifacts/api-server/src/modules/publication imports only this file (repository rule
 * `module-boundary`); tests may import the module's files directly.
 *
 * Used only inside the module, and not re-exported: claim-locator.ts, claim-scope-checks.ts,
 * claim-sentences.ts, operational-restrictions.ts, publication-final-check.ts,
 * reviewed-bundle-assembly.ts.
 */
export * from "./bundle-manifest";
export * from "./candidate-arithmetic";
export * from "./drafting-login";
export * from "./guidance-amendments";
export * from "./guidance-bundle";
export * from "./guidance-candidate";
export * from "./guidance-captures";
export * from "./guidance-claim-map";
export * from "./guidance-copying";
export * from "./guidance-document";
export * from "./guidance-mechanical";
export * from "./guidance-passages";
export * from "./guidance-policy";
export * from "./guidance-release";
export * from "./guidance-review-inputs";
export * from "./guidance-rights";
export * from "./inference-operational-coverage";
export * from "./industry-review-packet";
export * from "./operational-authoring-contract";
export * from "./operational-content";
export * from "./operational-export-inspection";
export * from "./operational-intake";
export * from "./operational-mechanical";
export * from "./operational-policy";
export * from "./operational-read-permission";
export * from "./operational-review-contract";
export * from "./prepared-candidate";
export * from "./practical-guide";
export * from "./original-content-adapter";
export * from "./publication-artifacts";
export * from "./publication-publisher";
export * from "./provider-terms-capture";
export * from "./retained-content-sections";
export * from "./reviewed-guide-check";
export * from "./rights-applicability";
export * from "./source-facts";
export * from "./template-law-candidate";
export * from "./template-law-maps";
export * from "./template-law-mechanical";
export * from "./template-law-policy";
export * from "./template-law-release";
export * from "./template-law-rights";
