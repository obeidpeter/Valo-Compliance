import { randomUUID } from "node:crypto";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { valoAIDrafts as AIDrafts } from "@workspace/db";
import {
  AcceptCustomerAIDraftBody,
  CreateCustomerAIDraftResponse,
  GetCustomerAIUsageResponse,
  ListCustomerAIDraftsResponse,
} from "@workspace/api-zod";
import {
  customerAIInput,
  customerNoticeVersion,
  customerPromptVersion,
  customerPreview,
  customerProviderPayload,
  hashAI,
  missingCustomerFields,
  unsupportedCustomerInput,
  unsupportedLimitations,
  type CustomerAIInput,
  type CustomerPreview,
} from "./valo-customer-ai-domain";
import {
  customerAttemptTimeout,
  customerCompletionRequest,
  organizeCustomerDraft,
  type CustomerStillOn,
} from "./valo-customer-ai-model";
import type { WorkspaceTx } from "../rules";
import { createDocumentInTransaction, getDocument } from "../documents";
import type { WorkspaceActor } from "../workspaces";
import { ValoProblem } from "../../platform/valo-problem";
import { documentInput } from "../../lib/valo-validation";
import {
  hasApprovedInferenceContext,
  standingCostNano,
  standingDraftingCompletion,
  standingInputBound,
  type StandingDraftingLedger,
} from "../ai";
import { assertCapability } from "../../platform/profile-capabilities";
import { COMMERCIAL_SETTINGS, commercialSettingValue } from "../commercial-settings";
/** The database schema and the workspace transaction load when a customer AI request runs, not
 * with every reader of this file: both load the database client. */
async function runtime() {
  const [
    { currentWorkspaceScope, valoAIDrafts, valoSafetySwitches },
    { workspaceReadTransaction, workspaceTransaction, workspaceEvent },
  ] = await Promise.all([import("@workspace/db"), import("../rules")]);
  return {
    currentWorkspaceScope,
    valoAIDrafts,
    valoSafetySwitches,
    workspaceReadTransaction,
    workspaceTransaction,
    workspaceEvent,
  };
}
/**
 * Customer AI reservations allowed per day across every workspace while the owner has recorded no
 * other value (docs/architecture/commercial-settings.md, slice 3).
 */
export const globalDailyLimit = COMMERCIAL_SETTINGS.drafting_daily_in_all.defaultValue;
/**
 * The drafting assistant's two daily allowances in effect, in the request's own transaction: the
 * owner's commercial settings, or their defaults. They limit how many drafts are asked for; spending
 * stays bounded by the approved inference budget, which they never change.
 */
async function allowances(tx: WorkspaceTx) {
  return {
    workspaceDailyLimit: await commercialSettingValue(tx, "drafting_workspace_daily"),
    globalDailyLimit: await commercialSettingValue(tx, "drafting_daily_in_all"),
  };
}
/** The standing daily allowance's totals for today (decision 0021), and nothing about any workspace. */
type StandingSpend = { allowanceNano: number; committedNano: number; inFlight: number; halted: boolean };
async function standingSpend(tx: WorkspaceTx): Promise<StandingSpend> {
  const [row] = (await tx.execute<{ value: StandingSpend }>(sql`select valo_drafting_spend_today() as value`))
    .rows;
  return row!.value;
}
/**
 * Which way the drafting assistant may be asked for this workspace now: within an approved finite
 * package (an operator command's), under the owner's standing daily allowance (decision 0021), or not at
 * all. No customer or model input can open either; production keeps both shut whatever a switch says,
 * and a pause of all AI, of the assistant or of the workspace shuts both. The standing allowance is open
 * only to a customer's own request, which runs in its workspace's database scope, as its ledger needs,
 * and only while the owner has recorded an amount and it is not halted.
 */
async function draftingLane(
  tx: WorkspaceTx,
  workspaceId: string,
): Promise<{ lane: "finite" | "standing" | "off"; spend: StandingSpend | null }> {
  try {
    assertCapability("customer-ai");
  } catch {
    return { lane: "off", spend: null };
  }
  if (!(await unpaused(tx, workspaceId))) return { lane: "off", spend: null };
  if (hasApprovedInferenceContext("customer")) return { lane: "finite", spend: null };
  if ((await runtime()).currentWorkspaceScope() !== workspaceId.toLowerCase())
    return { lane: "off", spend: null };
  const spend = await standingSpend(tx);
  return { lane: spend.allowanceNano > 0 && !spend.halted ? "standing" : "off", spend };
}
/** The least a standing attempt reserves, for a request of no more than 4,096 tokens. */
const smallestReservation = standingCostNano(4096, 8192);
/**
 * Whether no pause stops the drafting assistant for this workspace: all AI, the assistant itself, or
 * the workspace alone. A workspace may be additionally paused; it can never override a global or
 * production pause. Resolving this key uses the authorised server workspace.
 */
async function unpaused(tx: WorkspaceTx, workspaceId: string) {
  const { valoSafetySwitches } = await runtime();
  const flags = await tx
    .select()
    .from(valoSafetySwitches)
    .where(
      inArray(valoSafetySwitches.key, ["all_ai", "customer_ai", `customer_ai_workspace:${workspaceId}`]),
    );
  return flags.every((flag) => flag.enabled);
}
/** Said when the day's standing allowance has no room for this request's reservation. */
export const dailyAllowanceReachedNotice =
  "Today's AI drafting allowance is used up, so this draft is made from your own fields. The independent manual editor remains available, and the assistant can be asked again after midnight UTC (1:00 in Lagos).";
/** Said while a receipt above its reservation has halted the standing allowance. */
export const dailyAllowanceHaltedNotice =
  "AI drafting is stopped while Valo checks what it has cost, so this draft is made from your own fields. The independent manual editor remains available.";
/** Said when two attempts, from any workspace, are already with the assistant. */
export const draftingBusyNotice =
  "The drafting assistant is busy with other drafts just now, so this draft is made from your own fields. The independent manual editor remains available, and you can ask the assistant again in a minute.";
/**
 * What a draft says when the standing allowance's ledger refused its attempt just before the call: the
 * day's room was taken meanwhile, a receipt halted the allowance, or two attempts were already in flight.
 */
const standingNotices: Partial<Record<string, string>> = {
  AI_DAILY_ALLOWANCE_REACHED: dailyAllowanceReachedNotice,
  AI_DAILY_ALLOWANCE_HALTED: dailyAllowanceHaltedNotice,
  AI_DRAFTING_BUSY: draftingBusyNotice,
};
/** What the editor's usage says while the day's allowance has no room for another draft. */
export const allowanceUsedUpUsageNotice =
  "Today's AI drafting allowance is used up. The independent manual editor remains available, and the assistant can be asked again after midnight UTC (1:00 in Lagos).";
/** What the editor's usage says while the allowance is halted. */
export const allowanceHaltedUsageNotice =
  "AI drafting is stopped while Valo checks what it has cost. The independent manual editor remains available.";
/** Said when a pause began while the draft was with the assistant, so nothing from it is used. */
export const pausedDuringDraftNotice =
  "AI was paused while this draft was being prepared, so nothing from AI is used in it. Supplied fields remain editable; no successful AI completion is claimed.";
async function budget(tx: WorkspaceTx, workspaceId: string, identityId: string, now = new Date()) {
  const { valoAIDrafts } = await runtime();
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  // The shared daily ceiling and each person's per-minute limit count every workspace's
  // reservations. A customer request sees only its own workspace's drafts, so those two
  // totals come from a database function that returns nothing else.
  const shared = await tx.execute<{ global_today: number; identity_last_minute: number }>(
    sql`select global_today, identity_last_minute
      from valo_customer_ai_reservations(${start}, ${new Date(now.getTime() - 60000)}, ${identityId})`,
  );
  const [own] = await tx
    .select({ n: count() })
    .from(valoAIDrafts)
    .where(
      and(
        eq(valoAIDrafts.budgetReserved, true),
        eq(valoAIDrafts.workspaceId, workspaceId),
        gte(valoAIDrafts.createdAt, start),
      ),
    );
  const totals = shared.rows[0]!;
  return {
    workspaceUsed: own!.n,
    globalUsed: totals.global_today,
    userMinuteUsed: totals.identity_last_minute,
  };
}
export function serializeAIPreview(row: typeof AIDrafts.$inferSelect) {
  const p = CreateCustomerAIDraftResponse.parse(row.preview);
  if (p.id !== row.id || hashAI({ title: p.title, content: p.content }) !== p.previewHash)
    throw new ValoProblem(
      503,
      "AI preview integrity check failed. Your existing documents remain available.",
    );
  return { ...p, acceptedDocumentId: row.acceptedDocumentId };
}
export async function customerAIUsage(actor: WorkspaceActor) {
  const { workspaceReadTransaction } = await runtime();
  return workspaceReadTransaction(actor, async (tx) => {
    const b = await budget(tx, actor.workspaceId, actor.identityId),
      limits = await allowances(tx);
    const { lane, spend } = await draftingLane(tx, actor.workspaceId);
    const room = lane === "standing" && spend!.committedNano + smallestReservation <= spend!.allowanceNano;
    return GetCustomerAIUsageResponse.parse({
      enabled: lane === "finite" || room,
      workspaceUsed: b.workspaceUsed,
      workspaceDailyLimit: limits.workspaceDailyLimit,
      minuteLimit: 5,
      globalAvailable: b.globalUsed < limits.globalDailyLimit,
      manualFallbackAvailable: true,
      policyNotice:
        "AI drafting runs within your workspace's daily allowance while available. Your saved documents and the independent manual editor are always available.",
      // The standing allowance's own reason, when it is the one that stops the assistant today.
      allowanceNotice:
        lane === "standing" && !room
          ? allowanceUsedUpUsageNotice
          : lane === "off" && !!spend?.halted && spend.allowanceNano > 0
            ? allowanceHaltedUsageNotice
            : null,
    });
  });
}
/** How the drafting service asks for a draft: the request, and a check that no pause has begun since. */
export type CustomerDraftAdapter = (
  input: CustomerAIInput,
  stillOn: CustomerStillOn,
) => ReturnType<typeof organizeCustomerDraft>;
/** The finite path: an operator command's approved work, through the inference dispatcher. */
const finiteAdapter: CustomerDraftAdapter = (input, stillOn) =>
  organizeCustomerDraft(input, undefined, stillOn);
/**
 * The standing path (decision 0021): each attempt reserves, settles or is abandoned through the
 * allowance's ledger, each step in a short transaction of the customer's own workspace, with nothing
 * held while the model is asked.
 */
function standingAdapter(actor: WorkspaceActor, draftId: string): CustomerDraftAdapter {
  const step = async <T>(statement: ReturnType<typeof sql>) => {
    const { workspaceTransaction } = await runtime();
    return workspaceTransaction(
      actor,
      async (tx) => (await tx.execute<{ value: T }>(statement)).rows[0]!.value,
    );
  };
  const ledger: StandingDraftingLedger = {
    reserve: (attempt, inputBound) =>
      step(sql`select valo_drafting_reserve(${draftId}::uuid, ${attempt}, ${inputBound}) as value`),
    settle: (attemptId, receipt) =>
      step(
        sql`select valo_drafting_settle(${attemptId}::uuid, ${receipt.id}, ${receipt.model}, ${receipt.inputTokens}, ${receipt.outputTokens}) as value`,
      ),
    unknown: (attemptId) => step(sql`select valo_drafting_unknown(${attemptId}::uuid) as value`),
  };
  return (input, stillOn) => {
    let attempts = 0;
    return organizeCustomerDraft(
      input,
      (payload, onOutbound) =>
        standingDraftingCompletion(ledger, ++attempts === 1 ? 1 : 2, customerCompletionRequest(payload), {
          timeout: customerAttemptTimeout,
          maxRetries: 0,
          onOutbound,
        }),
      stillOn,
    );
  };
}
export async function createCustomerAIDraft(
  actor: WorkspaceActor,
  raw: unknown,
  adapter?: CustomerDraftAdapter,
) {
  const input = customerAIInput.parse(raw);
  const { idempotencyKey, ...facts } = input,
    inputHash = hashAI(facts);
  const { valoAIDrafts, workspaceReadTransaction, workspaceTransaction, workspaceEvent } = await runtime();
  const reserved = await workspaceTransaction(actor, async (tx) => {
    const [old] = await tx
      .select()
      .from(valoAIDrafts)
      .where(
        and(eq(valoAIDrafts.workspaceId, actor.workspaceId), eq(valoAIDrafts.idempotencyKey, idempotencyKey)),
      );
    if (old) {
      if (old.inputHash !== inputHash)
        throw new ValoProblem(
          409,
          "This request key was already used for different inputs. Start a new request.",
        );
      return { row: old, call: false, lane: "off" as const };
    }
    const unsupported = unsupportedCustomerInput(input),
      missing = missingCustomerFields(input);
    const needsLock = !unsupported && !missing.length;
    // A single cross-workspace budget lock prevents concurrent reservations exceeding the global cost ceiling.
    // Unsupported or incomplete inputs never call AI, so they avoid contending on the global lock.
    if (needsLock) await tx.execute(sql`select pg_advisory_xact_lock(760214032)`);
    const b = needsLock
        ? await budget(tx, actor.workspaceId, actor.identityId)
        : { workspaceUsed: 0, globalUsed: 0, userMinuteUsed: 0 },
      limits = needsLock ? await allowances(tx) : { workspaceDailyLimit: 0, globalDailyLimit: 0 },
      { lane, spend } = needsLock
        ? await draftingLane(tx, actor.workspaceId)
        : { lane: "off" as const, spend: null };
    // Under the standing allowance, the day must have room for this request's own reservation, which
    // the ledger takes again just before the call.
    const standingReached =
      lane === "standing" &&
      spend!.committedNano +
        standingCostNano(
          standingInputBound(customerCompletionRequest(customerProviderPayload(input))),
          8192,
        ) >
        spend!.allowanceNano;
    const standingBusy = lane === "standing" && !standingReached && spend!.inFlight >= 2;
    const standingHalted = lane === "off" && !!spend?.halted && spend.allowanceNano > 0;
    const canCall =
      lane !== "off" &&
      !standingReached &&
      !standingBusy &&
      !unsupported &&
      !missing.length &&
      b.userMinuteUsed < 5 &&
      b.workspaceUsed < limits.workspaceDailyLimit &&
      b.globalUsed < limits.globalDailyLimit;
    const status: CustomerPreview["status"] = unsupported
      ? "unsupported"
      : missing.length
        ? "needs_information"
        : canCall
          ? "running"
          : "manual_fallback";
    const id = randomUUID();
    const extra = unsupported
      ? unsupportedLimitations(input)
      : standingReached
        ? [dailyAllowanceReachedNotice]
        : standingBusy
          ? [draftingBusyNotice]
          : standingHalted
            ? [dailyAllowanceHaltedNotice]
            : lane === "off"
              ? ["AI is disabled. The independent manual editor remains available."]
              : b.userMinuteUsed >= 5
                ? [
                    "The existing five-requests-per-minute AI limit has been reached. Retry after a minute or continue manually.",
                  ]
                : !canCall && !missing.length
                  ? [
                      "Today's AI drafting limit has been reached. Continue in the manual editor or try again tomorrow.",
                    ]
                  : [];
    const preview = customerPreview(id, input, status, null, inputHash, canCall ? null : 0, null, extra);
    const [row] = await tx
      .insert(valoAIDrafts)
      .values({
        id,
        workspaceId: actor.workspaceId,
        actorId: actor.identityId,
        idempotencyKey,
        inputHash,
        task: input.task,
        status,
        promptVersion: `${customerPromptVersion}/${customerNoticeVersion}`,
        budgetReserved: canCall,
        preview,
        providerRuns: [],
        failureCode: canCall
          ? null
          : status === "manual_fallback"
            ? standingReached
              ? "AI_DAILY_ALLOWANCE_REACHED"
              : standingBusy
                ? "AI_DRAFTING_BUSY"
                : standingHalted
                  ? "AI_DAILY_ALLOWANCE_HALTED"
                  : lane === "off" && !hasApprovedInferenceContext("customer")
                    ? "AI_MANAGED_BUDGET_HELD"
                    : b.userMinuteUsed >= 5
                      ? "AI_MINUTE_QUOTA"
                      : "AI_DISABLED_OR_DAILY_QUOTA"
            : null,
      })
      .returning();
    await workspaceEvent(tx, actor, "customer_ai.preview_created", id);
    return { row: row!, call: canCall, lane };
  });
  if (!reserved.call) return serializeAIPreview(reserved.row);
  // An adapter given by an operator command or a test is used as given; otherwise the lane chooses.
  const organize =
    adapter ?? (reserved.lane === "standing" ? standingAdapter(actor, reserved.row.id) : finiteAdapter);
  let result: Awaited<ReturnType<typeof organizeCustomerDraft>>;
  // A short read of the three pauses for the assistant's next attempt; nothing is held during a call.
  const stillOn = () => workspaceReadTransaction(actor, (tx) => unpaused(tx, actor.workspaceId));
  try {
    result = await organize(input, stillOn);
  } catch {
    result = { plan: null, runs: [], providerInputHash: "", failureCode: "AI_PROVIDER_UNAVAILABLE" };
  }
  return workspaceTransaction(actor, async (tx) => {
    const [row] = await tx
      .select()
      .from(valoAIDrafts)
      .where(and(eq(valoAIDrafts.workspaceId, actor.workspaceId), eq(valoAIDrafts.id, reserved.row.id)))
      .for("update");
    if (!row) throw new ValoProblem(404, "AI preview not found");
    if (row.status !== "running") return serializeAIPreview(row);
    const calls = result.runs.filter((r) => r.outboundAttempted).length;
    const model = [...result.runs].reverse().find((r) => r.outboundAttempted && r.model)?.model ?? null;
    // Pauses are rechecked in the transaction that saves the answer (AGENTS.md): a pause that began
    // while the draft was with the assistant keeps its answer out. The attempts made are still recorded.
    const paused = result.failureCode === "AI_PAUSED" || !(await unpaused(tx, actor.workspaceId));
    const plan = paused ? null : result.plan;
    const failureCode = paused ? "AI_PAUSED" : result.failureCode;
    const preview = customerPreview(
      row.id,
      input,
      plan ? "ready" : "manual_fallback",
      plan,
      inputHash,
      calls,
      model,
      paused
        ? [pausedDuringDraftNotice]
        : result.failureCode
          ? [
              standingNotices[result.failureCode] ??
                (result.failureCode === "AI_TIMEOUT"
                  ? "The drafting assistant timed out before completing a suggestion. Your supplied details remain editable in the manual editor."
                  : result.failureCode === "AI_PROVIDER_UNAVAILABLE"
                    ? "The drafting assistant is temporarily unavailable. Your supplied details remain editable in the manual editor."
                    : "The drafting assistant could not produce a usable draft this time. Your supplied details remain editable in the manual editor."),
            ]
          : [],
    );
    const releaseReservation =
      calls === 0 && result.runs.length > 0 && result.runs.every((r) => !r.outboundAttempted);
    const [updated] = await tx
      .update(valoAIDrafts)
      .set({
        status: preview.status,
        ...(releaseReservation ? { budgetReserved: false } : {}),
        preview,
        plan,
        providerRuns: result.runs,
        providerCalls: calls,
        providerInputHash: result.providerInputHash || null,
        failureCode,
        updatedAt: new Date(),
      })
      .where(eq(valoAIDrafts.id, row.id))
      .returning();
    await workspaceEvent(tx, actor, "customer_ai.preview_finished", row.id);
    return serializeAIPreview(updated!);
  });
}
export async function listCustomerAIDrafts(actor: WorkspaceActor) {
  const { valoAIDrafts, workspaceReadTransaction } = await runtime();
  return workspaceReadTransaction(actor, async (tx) => {
    const rows = await tx
      .select({
        id: valoAIDrafts.id,
        task: valoAIDrafts.task,
        status: valoAIDrafts.status,
        preview: valoAIDrafts.preview,
        createdAt: valoAIDrafts.createdAt,
        updatedAt: valoAIDrafts.updatedAt,
        acceptedDocumentId: valoAIDrafts.acceptedDocumentId,
      })
      .from(valoAIDrafts)
      .where(eq(valoAIDrafts.workspaceId, actor.workspaceId))
      .orderBy(desc(valoAIDrafts.updatedAt), desc(valoAIDrafts.id))
      .limit(20);
    return ListCustomerAIDraftsResponse.parse(
      rows.map((row) => {
        const preview = row.preview as { title?: unknown; missingFields?: unknown } | null;
        const title = typeof preview?.title === "string" && preview.title.trim() ? preview.title : row.task;
        const missingCount = Array.isArray(preview?.missingFields) ? preview.missingFields.length : 0;
        return {
          id: row.id,
          task: row.task,
          status: row.status,
          title,
          createdAt: row.createdAt.toISOString(),
          updatedAt: row.updatedAt.toISOString(),
          acceptedDocumentId: row.acceptedDocumentId,
          missingCount,
        };
      }),
    );
  });
}
export async function getCustomerAIDraft(actor: WorkspaceActor, id: string) {
  const { valoAIDrafts, workspaceReadTransaction, workspaceTransaction } = await runtime();
  const initial = await workspaceReadTransaction(actor, async (tx) => {
    const [row] = await tx
      .select()
      .from(valoAIDrafts)
      .where(and(eq(valoAIDrafts.workspaceId, actor.workspaceId), eq(valoAIDrafts.id, id)));
    if (!row) throw new ValoProblem(404, "AI preview not found");
    return row;
  });
  if (initial.status !== "running" || Date.now() - initial.createdAt.getTime() <= 90000)
    return serializeAIPreview(initial);
  return workspaceTransaction(actor, async (tx) => {
    const [row] = await tx
      .select()
      .from(valoAIDrafts)
      .where(and(eq(valoAIDrafts.workspaceId, actor.workspaceId), eq(valoAIDrafts.id, id)))
      .for("update");
    if (!row) throw new ValoProblem(404, "AI preview not found");
    if (row.status === "running" && Date.now() - row.createdAt.getTime() > 90000) {
      const p = serializeAIPreview(row);
      const preview = {
        ...p,
        status: "manual_fallback",
        providerCalls: null,
        limitations: [
          ...p.limitations,
          "AI request was interrupted. Provider completion is unknown; it was not automatically retried. Continue from supplied fields.",
        ],
      };
      const [updated] = await tx
        .update(valoAIDrafts)
        .set({
          status: "manual_fallback",
          preview,
          failureCode: "AI_INTERRUPTED_COMPLETION_UNKNOWN",
          updatedAt: new Date(),
        })
        .where(eq(valoAIDrafts.id, id))
        .returning();
      return serializeAIPreview(updated!);
    }
    return serializeAIPreview(row);
  });
}
export async function acceptCustomerAIDraft(actor: WorkspaceActor, id: string, raw: unknown) {
  const selection = AcceptCustomerAIDraftBody.strict().parse(raw);
  if (!selection.confirmBusinessDraft)
    throw new ValoProblem(
      422,
      "Confirm that this is your business draft, not verified legal or payment evidence.",
    );
  const input = documentInput.parse({ title: selection.title, content: selection.content }),
    selectionHash = hashAI(input);
  const { valoAIDrafts, workspaceTransaction, workspaceEvent } = await runtime();
  const documentId = await workspaceTransaction(actor, async (tx) => {
    const [row] = await tx
      .select()
      .from(valoAIDrafts)
      .where(and(eq(valoAIDrafts.workspaceId, actor.workspaceId), eq(valoAIDrafts.id, id)))
      .for("update");
    if (!row) throw new ValoProblem(404, "AI preview not found");
    let currentRow = row;
    if (currentRow.status === "running" && Date.now() - currentRow.createdAt.getTime() > 90000) {
      const p = serializeAIPreview(currentRow);
      const fallbackPreview = {
        ...p,
        status: "manual_fallback",
        providerCalls: null,
        limitations: [
          ...p.limitations,
          "AI request was interrupted. Provider completion is unknown; it was not automatically retried. Continue from supplied fields.",
        ],
      };
      const [recovered] = await tx
        .update(valoAIDrafts)
        .set({
          status: "manual_fallback",
          preview: fallbackPreview,
          failureCode: "AI_INTERRUPTED_COMPLETION_UNKNOWN",
          updatedAt: new Date(),
        })
        .where(eq(valoAIDrafts.id, id))
        .returning();
      currentRow = recovered!;
    }
    const preview = serializeAIPreview(currentRow);
    if (currentRow.acceptedDocumentId) {
      if ((currentRow.preview as Record<string, unknown>).acceptedSelectionHash !== selectionHash)
        throw new ValoProblem(
          409,
          "This preview is already saved. Open its existing document to edit, rather than silently replacing it.",
        );
      return currentRow.acceptedDocumentId;
    }
    if (["running", "unsupported"].includes(currentRow.status))
      throw new ValoProblem(
        422,
        "This preview cannot be saved yet. Continue in the independent manual editor.",
      );
    if (input.content.financialInput?.kind !== currentRow.task)
      throw new ValoProblem(422, "Keep the matching structured financial model.");
    const docId = await createDocumentInTransaction(
      tx,
      actor,
      input,
      currentRow.status === "ready" ? "customer_ai" : "manual",
    );
    await tx
      .update(valoAIDrafts)
      .set({
        acceptedDocumentId: docId,
        preview: { ...preview, acceptedSelectionHash: selectionHash, acceptedDocumentId: docId },
        updatedAt: new Date(),
      })
      .where(eq(valoAIDrafts.id, id));
    await workspaceEvent(tx, actor, "customer_ai.accepted_into_private_document", docId, 1);
    return docId;
  });
  return getDocument(actor, documentId);
}
