/**
 * Decision 0021's path: the drafting assistant's call under the owner's standing daily allowance, apart
 * from the finite allocation and its dispatcher. It is in a file of its own so that the tests that stand
 * in for managed-inference.ts keep the drafting service's imports whole.
 */
import { assertCapability } from "../../platform/profile-capabilities";
import { approvedRequest } from "./approved-request";
import { tokenCost } from "./inference-budget";
import { InferenceHeld } from "./managed-inference";
import type { ManagedSDKClient } from "./managed-sdk-transport";
import type { CompletionTransport, ManagedCompletionResult, ManagedRequest } from "./inference-types";

/**
 * Decision 0021: what the standing daily allowance's ledger does for one of the drafting assistant's
 * attempts. The drafting service provides it, each step in a short transaction of the customer's own
 * workspace scope, through the ledger's database functions (migration drafting_allowance_functions).
 */
export type StandingDraftingLedger = {
  /** Reserves the attempt just before its call, or refuses with the ledger's reason. */
  reserve(attempt: 1 | 2, inputBound: number): Promise<{ attemptId: string; reservedNano: number }>;
  /** Settles it with its receipt: `settled`, or `exceeded` when the receipt halts the allowance. */
  settle(
    attemptId: string,
    receipt: { id: string; model: string; inputTokens: number; outputTokens: number },
  ): Promise<string>;
  /** Marks it unknown: the request may have gone out, and no receipt settles it. */
  unknown(attemptId: string): Promise<string>;
};
/** The ledger's refusals before a call that the drafting service tells the customer about. */
const STANDING_HOLDS = new Set([
  "DRAFTING_ALLOWANCE_NOT_SET",
  "DRAFTING_ALLOWANCE_HALTED",
  "DRAFTING_DAILY_ALLOWANCE_REACHED",
  "DRAFTING_CONCURRENCY_EXHAUSTED",
  "DRAFTING_PAUSED",
  "DRAFTING_RETRY_NOT_ALLOWED",
]);
/**
 * A reservation that fails holds the attempt, as a finite hold does: nothing was sent. The database's
 * refusal is the message of the error or of one it wraps; any other failure is held as unreserved.
 */
function standingHold(error: unknown) {
  for (let cause = error, depth = 0; cause instanceof Error && depth < 4; cause = cause.cause, depth++)
    if (STANDING_HOLDS.has(cause.message)) return new InferenceHeld(cause.message);
  return new InferenceHeld("DRAFTING_RESERVATION_FAILED");
}
/**
 * The most an attempt's input can be, in tokens (decision 0021): one for each byte of the request as it
 * is sent, since a token stands for at least one byte, plus 4,096 for what the provider adds; never less
 * than 4,096 and never more than the model's whole context.
 */
export function standingInputBound(request: ManagedRequest) {
  return Math.min(400000, Math.max(4096, Buffer.byteLength(JSON.stringify(request), "utf8") + 4096));
}
/**
 * What tokens cost under the standing allowance, in nano-dollars: the managed route's prices (750 an
 * input token and 4,500 an output token) with its 10% uplift, rounded up, as the finite allocation prices
 * them and as valo_drafting_cost reckons.
 */
export function standingCostNano(inputTokens: number, outputTokens: number) {
  return Number(tokenCost(inputTokens, outputTokens));
}
let standingTransport: Promise<CompletionTransport> | undefined;
/**
 * The managed transport for the standing path, with the provider's client loaded: it loads before any
 * reservation, so a provider that cannot load spends none of the day's allowance.
 */
function standingProvider() {
  if (!standingTransport) {
    const loading = (async () => {
      const [{ createManagedSDKTransport }, { openai }] = await Promise.all([
        import("./managed-sdk-transport"),
        import("@workspace/integrations-openai-ai-server"),
      ]);
      return createManagedSDKTransport(async () => openai as unknown as ManagedSDKClient);
    })();
    standingTransport = loading;
    void loading.catch(() => {
      // Clear a rejected provider load so a transient init error does not wedge the process.
      if (standingTransport === loading) standingTransport = undefined;
    });
  }
  return standingTransport;
}
/**
 * The drafting assistant's call under the standing daily allowance (decision 0021): the request the
 * finite path sends, checked the same way; the provider loaded; its reservation just before the call; the
 * call, with nothing held; and its receipt settled, or the attempt marked unknown. Development only. Only
 * the drafting service calls it (repository rule `drafting-allowance`).
 */
export async function standingDraftingCompletion(
  ledger: StandingDraftingLedger,
  attempt: 1 | 2,
  request: ManagedRequest,
  options: { timeout: number; maxRetries: 0; onOutbound?: () => void },
): Promise<ManagedCompletionResult> {
  if (!approvedRequest("customer", request, options)) throw new InferenceHeld("UNAPPROVED_INFERENCE_REQUEST");
  try {
    assertCapability("customer-ai");
  } catch {
    throw new InferenceHeld("INFERENCE_DEVELOPMENT_ONLY");
  }
  // A provider that cannot load is unavailable, and nothing is reserved or sent.
  const send = await standingProvider();
  let attemptId: string;
  try {
    ({ attemptId } = await ledger.reserve(attempt, standingInputBound(request)));
  } catch (error) {
    throw standingHold(error);
  }
  // An attempt that cannot be marked unknown keeps its reservation against its day all the same, and
  // stops counting as in flight after two minutes; the error that stopped the attempt is the one to report.
  const abandon = () => ledger.unknown(attemptId).catch((error: unknown) => void error);
  let response: ManagedCompletionResult;
  try {
    response = await send(request, {
      timeout: options.timeout,
      maxRetries: 0,
      onOutbound: options.onOutbound,
    });
  } catch (error) {
    await abandon();
    throw error;
  }
  const usage = response.usage;
  const validId =
    typeof response.id === "string" && response.id.trim().length > 0 && response.id.length <= 200;
  const validModel =
    typeof response.model === "string" && response.model.trim().length > 0 && response.model.length <= 200;
  const validUsage =
    !!usage &&
    [usage.prompt_tokens, usage.completion_tokens, usage.total_tokens].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) &&
    Number.isSafeInteger(usage.prompt_tokens + usage.completion_tokens) &&
    usage.total_tokens === usage.prompt_tokens + usage.completion_tokens;
  if (!validId || !validModel || !validUsage) {
    await abandon();
    throw new InferenceHeld("DRAFTING_RECEIPT_UNREADABLE");
  }
  let status: string;
  try {
    status = await ledger.settle(attemptId, {
      id: response.id,
      model: response.model,
      inputTokens: usage.prompt_tokens,
      outputTokens: usage.completion_tokens,
    });
  } catch {
    await abandon();
    throw new InferenceHeld("DRAFTING_RECEIPT_UNREADABLE");
  }
  if (status !== "settled") throw new InferenceHeld("DRAFTING_RECEIPT_EXCEEDED");
  return response;
}
