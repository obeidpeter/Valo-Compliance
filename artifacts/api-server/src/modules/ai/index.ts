/**
 * The AI module's public entry: the finite inference budget, its ledger and history, approved
 * manifests and allocation packages, and the dispatcher. Code outside
 * artifacts/api-server/src/modules/ai imports only this file (repository rule `module-boundary`).
 *
 * Importing this file must not load @workspace/db, the model SDK or the provider transport, and
 * inference-no-database.test.ts fails if it does. So the provider transport
 * (managed-sdk-transport.ts) is not re-exported: managed-inference.ts loads it, with the database
 * and the SDK, only when approved work runs. The customer AI and operational review lanes, which
 * call the dispatcher, and the work-binding checks, which the operator commands hand to it
 * (provideFiniteWorkBindings), are in modules/ai-lanes, which this module never imports. The standing
 * daily allowance's path (standing-drafting.ts, decision 0021) loads the transport and the SDK only
 * when the drafting service asks it for a draft.
 */
export * from "./inference-allocation-package";
export * from "./inference-batch-dispatch";
export * from "./inference-budget";
export * from "./inference-budget-inspection";
export * from "./inference-budget-store";
export * from "./inference-decision-packet";
export * from "./inference-history-classification";
export * from "./inference-history-reconciliation";
export * from "./inference-manifest";
export * from "./inference-price-evidence";
export * from "./inference-types";
export * from "./inference-work-shape";
export * from "./managed-inference";
export * from "./provider-output-budget";
export * from "./standing-drafting";
