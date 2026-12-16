import { inferenceProposal, type BudgetLane } from "./inference-budget";
import type { ManagedRequest } from "./inference-types";
/**
 * Whether a request is the one the allocation prices: its model and output limit, one answer, no
 * stream, tools or automatic retries. The finite path and the standing daily allowance's path both
 * refuse any other before anything is reserved.
 */
export function approvedRequest(lane: BudgetLane, request: ManagedRequest, options: { maxRetries: 0 }) {
  const limits = inferenceProposal.lanes[lane];
  return !(
    !limits ||
    request.model !== inferenceProposal.model ||
    request.max_completion_tokens !== 8192 ||
    request.stream ||
    request.tools?.length ||
    request.tool_choice !== undefined ||
    (request.n !== undefined && request.n !== 1) ||
    options.maxRetries !== 0
  );
}
