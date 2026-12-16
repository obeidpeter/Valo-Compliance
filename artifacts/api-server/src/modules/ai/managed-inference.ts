import { AsyncLocalStorage } from "node:async_hooks";
import type { BudgetLane } from "./inference-budget";
import { approvedRequest } from "./approved-request";
import type { FiniteInferenceDispatcher } from "./inference-batch-dispatch";
import { assertCapability } from "../../platform/profile-capabilities";
import type { ManagedSDKClient } from "./managed-sdk-transport";
import type { ManagedCompletionResult, ManagedRequest } from "./inference-types";
export type { ManagedCompletionResult, ManagedRequest } from "./inference-types";
export class InferenceHeld extends Error {
  constructor(public readonly code = "INFERENCE_BUDGET_DISABLED") {
    super(code);
    this.name = "InferenceHeld";
  }
}
const finiteHolds = new Set([
  "RETRY_NOT_ALLOWLISTED",
  "RETRY_REQUIRES_SETTLED_PRIOR_ATTEMPT",
  "APPROVED_CUSTOMER_WORK_REQUIRED",
  "INFERENCE_BATCH_NOT_AUTHORIZED",
  "INFERENCE_BATCH_EXPIRED",
  "INFERENCE_MANIFEST_INVALID",
  "INFERENCE_MANIFEST_CHANGED",
  "ALLOCATION_PACKAGE_NOT_AUTHORIZED",
  "ALLOCATION_PACKAGE_EXPIRED_OR_CHANGED",
  "PRIOR_CHARGES_UNRECONCILED",
  "INFERENCE_ALLOCATION_EXHAUSTED",
  "LANE_SLOTS_EXHAUSTED",
  "INFERENCE_CONCURRENCY_EXHAUSTED",
  "BUDGET_POLICY_CHANGED_REVIEW_REQUIRED",
  "PROVIDER_RECEIPT_INVALID_OR_BOUND_EXCEEDED",
  "ATTEMPT_ALREADY_DISPATCHED_OR_UNKNOWN",
  "BOUND_ATTEMPT_COMPLETION_UNKNOWN",
  "WORK_NOT_ALLOWLISTED",
  "WORK_REQUEST_MISMATCH",
  "WORK_CHANGED_AFTER_BINDING_CHECK",
  "EVIDENCE_EXPIRED_NEW_ATTEMPT_REQUIRED",
  "RETAINED_PROVIDER_RECEIPT_INVALID",
  "BOUND_RESULT_UNAVAILABLE",
  "PARTIAL_REVIEW_PAIR_RESERVATION",
  "AI_SAFETY_SWITCH_PAUSED",
]);
function held(error: unknown) {
  return error instanceof Error && finiteHolds.has(error.message) ? new InferenceHeld(error.message) : error;
}
// A disabled/no-context request does not load a database, provider SDK or network
// configuration. Only server-owned finite-work entry points can create context.
const active = new AsyncLocalStorage<FiniteInferenceDispatcher>();
/** Server composition only. The dispatcher still loads real durable approval,
 * checks every exact work binding and reserves before invoking its transport.
 * No HTTP input or boolean can establish this context. */
export function withBoundInferenceDispatcher<T>(d: FiniteInferenceDispatcher, fn: () => Promise<T>) {
  return active.run(d, fn);
}
type WorkBindingChecks = ConstructorParameters<typeof FiniteInferenceDispatcher>[2];
let workBindings: WorkBindingChecks | undefined;
/**
 * Server composition only: the operator command that runs approved work hands the default
 * dispatcher the checks that compare each approved work with the current code
 * (`assertFiniteWorkBindings`). This module cannot import them, because those checks load the
 * callers that call it. Without them the default dispatcher holds every request. Only the
 * reviewed entries in FINITE_WORK_BINDING_ENTRIES may call this (repository rule
 * `inference-bindings`).
 */
export function provideFiniteWorkBindings(checks: WorkBindingChecks) {
  if (workBindings && workBindings !== checks) throw Error("FINITE_WORK_BINDINGS_ALREADY_PROVIDED");
  workBindings = checks;
}
let runtime: Promise<FiniteInferenceDispatcher> | undefined;
function requireDevelopment() {
  try {
    assertCapability("finite-ai");
  } catch {
    throw new InferenceHeld("INFERENCE_DEVELOPMENT_ONLY");
  }
}
async function dispatcher() {
  requireDevelopment();
  const composed = active.getStore();
  if (composed) return composed;
  const checks = workBindings;
  if (!checks) throw new InferenceHeld("INFERENCE_WORK_BINDINGS_UNAVAILABLE");
  if (!runtime) {
    const loading = (async () => {
      const [
        { pool },
        { InferenceBudgetStore },
        { FiniteInferenceDispatcher },
        { createManagedSDKTransport },
      ] = await Promise.all([
        import("@workspace/db"),
        import("./inference-budget-store"),
        import("./inference-batch-dispatch"),
        import("./managed-sdk-transport"),
      ]);
      return new FiniteInferenceDispatcher(
        new InferenceBudgetStore(pool, "public", "additional-new"),
        createManagedSDKTransport(async () => {
          const { openai } = await import("@workspace/integrations-openai-ai-server");
          return openai as unknown as ManagedSDKClient;
        }),
        checks,
      );
    })();
    runtime = loading;
    void loading.catch(() => {
      // Clear a rejected runtime load so a transient init error does not wedge the process.
      if (runtime === loading) runtime = undefined;
    });
  }
  return runtime;
}
export async function withApprovedInferenceWork<T>(batchId: string, key: string, fn: () => Promise<T>) {
  const d = await dispatcher();
  return withBoundInferenceDispatcher(d, () => d.withWork(batchId, key, fn));
}
export async function withApprovedInferencePair<T>(batchId: string, pairKey: string, fn: () => Promise<T>) {
  const d = await dispatcher();
  return withBoundInferenceDispatcher(d, () => d.withPair(batchId, pairKey, fn));
}
export async function withApprovedInferenceRole<T>(role: "factual" | "challenge", fn: () => Promise<T>) {
  const d = active.getStore();
  if (!d) throw new InferenceHeld();
  return d.withRole(role, fn);
}
export async function withApprovedInferenceAttempt<T>(attempt: number, fn: () => Promise<T>) {
  const d = active.getStore();
  if (!d) throw new InferenceHeld();
  try {
    return await d.withAttempt(attempt, fn);
  } catch (error) {
    throw held(error);
  }
}
export const managedInferenceLane = (fallback: BudgetLane) => active.getStore()?.current()?.lane ?? fallback;
export const hasApprovedInferenceContext = (lane?: BudgetLane) => {
  const ctx = active.getStore()?.current();
  return !!ctx && (!lane || ctx.lane === lane);
};
export const hasApprovedInferencePairContext = () => !!active.getStore()?.current()?.pair;
/** All provider paths require the same durable finite-work authorization. */
export async function managedCompletion(
  lane: BudgetLane,
  request: ManagedRequest,
  options: { timeout: number; maxRetries: 0; onOutbound?: () => void },
): Promise<ManagedCompletionResult> {
  if (!approvedRequest(lane, request, options)) throw new InferenceHeld("UNAPPROVED_INFERENCE_REQUEST");
  const d = active.getStore();
  if (!d?.current()) throw new InferenceHeld();
  requireDevelopment();
  // The AI safety pause is checked before reservation; nothing is held during the call.
  const { withSafetyDispatch } = await import("../sources");
  try {
    return await withSafetyDispatch("ai", () => d.complete(lane, request, options));
  } catch (error) {
    throw held(error);
  }
}
export function assertManagedInferenceAvailable(): void {
  if (!hasApprovedInferenceContext()) throw new InferenceHeld();
}
