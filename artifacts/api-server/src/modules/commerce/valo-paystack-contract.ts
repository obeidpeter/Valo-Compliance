import { assertRecoveryEffectsAllowed } from "../../platform/valo-recovery-effects";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ValoProblem } from "../../platform/valo-problem";
import { environment, setting } from "../../platform/settings";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import {
  LIVE_PAYMENTS_APPROVAL,
  type LivePaymentsApproval,
} from "@workspace/valo-core/live-payments-approval";
import {
  allows,
  LIVE_PAYMENTS_WORD,
  livePayments,
  profileHasTestOrders,
} from "../../platform/profile-capabilities";

/** The webhook's signature mode, and for the legacy one the key of the payment mode the event must be in. */
export type WebhookConfiguration =
  { mode: "timestamped"; secrets: string[] } | { mode: "legacy"; apiSecret: string; payments: PaymentsMode };
/** The merchant's configured mode is explicit. A bad new signature never downgrades. */
export function authenticPaystackBody(
  raw: Buffer,
  header: string | undefined,
  config: WebhookConfiguration,
  now = Math.floor(Date.now() / 1000),
) {
  if (!Buffer.isBuffer(raw) || !header || header.length > 4096) return false;
  const compare = (expected: Buffer, hex: string) =>
    /^[a-f0-9]{128}$/.test(hex) && timingSafeEqual(expected, Buffer.from(hex, "hex"));
  if (config.mode === "legacy")
    return (
      config.apiSecret.startsWith(PAYMENTS_KEY_PREFIX[config.payments]) &&
      compare(createHmac("sha512", config.apiSecret).update(raw).digest(), header)
    );
  if (config.secrets.length === 0 || config.secrets.some((s) => !s.startsWith("whsec_"))) return false;
  let timestamp: string | undefined;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim(),
      value = part.slice(at + 1).trim();
    if (name === "t") {
      if (timestamp !== undefined || !/^[0-9]{1,12}$/.test(value)) return false;
      timestamp = value;
    }
    if (name === "v1") {
      const match = /^whk_[A-Za-z0-9]+:([a-f0-9]{128})$/.exec(value);
      if (match) signatures.push(match[1]!);
    }
  }
  if (!timestamp || Math.abs(now - Number(timestamp)) > 300 || !signatures.length) return false;
  return config.secrets.some((secret) => {
    const expected = createHmac("sha512", secret)
      .update(timestamp + ".")
      .update(raw)
      .digest();
    return signatures.some((hex) => compare(expected, hex));
  });
}
export const verifiedTransaction = z.object({
  id: z
    .union([z.string().regex(/^\d{1,40}$/), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)])
    .transform(String),
  domain: z.enum(["test", "live"]),
  reference: z.string().min(1).max(150),
  status: z.enum([
    "abandoned",
    "failed",
    "ongoing",
    "pending",
    "processing",
    "queued",
    "reversed",
    "success",
  ]),
  amount: z.number().int().positive().max(2147483647),
  currency: z.literal("NGN"),
  metadata: z.object({ valoOrderId: z.string().uuid(), workspaceId: z.string().uuid() }),
});
export type VerifiedTransaction = z.infer<typeof verifiedTransaction>;
/**
 * One page of Paystack's list of transactions (`GET /transaction`), as far as Valo reads it
 * (docs/architecture/reconciliation.md, slice 3b, and "What was read about the provider"): each
 * transaction's id, its domain, its status and its reference, and the page count the list's `meta`
 * gives. Anything else the provider sends is not read. A page that names a transaction outside the mode
 * payments are taken in is not used (`paystackAnswer`).
 */
export const listedTransactions = z.object({
  data: z
    .array(
      z.object({
        id: z
          .union([
            z.string().regex(/^\d{1,40}$/),
            z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
          ])
          .transform(String),
        domain: z.enum(["test", "live"]),
        status: z.string().min(1).max(40),
        reference: z.string().min(1).max(150),
      }),
    )
    .max(1000),
  meta: z.object({ page: z.number().int().min(1), pageCount: z.number().int().min(0).max(100000) }),
});
export type ListedTransactions = z.infer<typeof listedTransactions>;
/** The query for one page of a UTC day's successful transactions. The page size is Paystack's own: the
 * name of its parameter is not confirmed, so none is sent. */
export function listedDayPath(day: string, page: number) {
  const from = new Date(`${day}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    Number.isNaN(from.getTime()) ||
    from.toISOString().slice(0, 10) !== day
  )
    throw new ValoProblem(400, "A day is written as YYYY-MM-DD.");
  if (!Number.isInteger(page) || page < 1) throw new ValoProblem(400, "A page is a whole number from one.");
  const to = new Date(from.getTime() + 86_400_000);
  const query = new URLSearchParams({
    status: "success",
    from: from.toISOString(),
    to: to.toISOString(),
    page: String(page),
  });
  return `/transaction?${query.toString()}`;
}
export function assertOrderMatch(
  order: { id: string; workspaceId: string; reference: string; amountKobo: number; currency: string },
  data: VerifiedTransaction,
) {
  if (
    data.reference !== order.reference ||
    data.amount !== order.amountKobo ||
    data.currency !== order.currency ||
    data.metadata.valoOrderId !== order.id ||
    data.metadata.workspaceId !== order.workspaceId
  )
    throw new ValoProblem(
      409,
      "The payment verification does not match this order. No purchase was granted; staff reconciliation is required.",
    );
}
/** What the provider's answer for an order's reference says differently from the order
 * (docs/architecture/reconciliation.md, slice 1). `settleVerifiedOrder` refuses each of them; the daily
 * check names them, so that finance reads which it is. */
export function orderDifferences(
  order: {
    id: string;
    workspaceId: string;
    reference: string;
    amountKobo: number;
    currency: string;
    status: string;
    providerTransactionId: string | null;
  },
  data: VerifiedTransaction,
) {
  return [
    ...(data.amount !== order.amountKobo || data.currency !== order.currency ? ["AMOUNT_DIFFERENCE"] : []),
    ...(data.reference !== order.reference ||
    data.metadata.valoOrderId !== order.id ||
    data.metadata.workspaceId !== order.workspaceId ||
    (order.providerTransactionId !== null && order.providerTransactionId !== data.id)
      ? ["TRANSACTION_DIFFERENCE"]
      : []),
    ...(order.status === "reversed" && data.status !== "reversed" ? ["REVERSAL_DIFFERENCE"] : []),
  ];
}
/**
 * The Paystack events Valo processes: one-time charges, refunds and disputes. Any other event,
 * such as a subscription, invoice, transfer or payment request, is stored as ignored and never
 * processed: R1 keeps recurring billing, wallets, split settlements and collections off (PAY-010).
 */
/**
 * A provider event that names nothing of Valo's: no reference, or a reference that no order or refund
 * request holds (docs/architecture/reconciliation.md, slice 3a). The event worker ends it at once for
 * finance, as it does any refusal, and names it `UNMATCHED_REFERENCE`.
 */
export class UnmatchedPaymentEvent extends ValoProblem {
  constructor(message: string) {
    super(409, message);
  }
}
/** Why the event worker left a provider event for finance (docs/architecture/reconciliation.md, slice 3a):
 * it names nothing of Valo's; what the provider says differs from Valo's record; or no answer that could
 * be used came, five times. Events from before slice 3 keep `SERVER_VERIFICATION_REQUIRED`, and an
 * erasure writes `PRIVACY_ERASURE_FINANCE_REVIEW`. */
export function paymentEventFinding(error: unknown) {
  if (error instanceof UnmatchedPaymentEvent) return "UNMATCHED_REFERENCE";
  if (error instanceof ValoProblem && error.status === 409) return "RECORD_DIFFERENCE";
  return "NO_ANSWER";
}
export function paystackEventFamily(event: string): "charge" | "refund" | "dispute" | undefined {
  if (event === "charge.success") return "charge";
  if (/^refund\.(pending|processing|needs-attention|failed|processed)$/.test(event)) return "refund";
  if (/^charge\.dispute\.(create|remind|resolve)$/.test(event)) return "dispute";
  return undefined;
}
export { LIVE_PAYMENTS_WORD };
export type PaymentsMode = "test" | "live";
/** Each mode's key: a live key never takes a test payment, nor a test key a live one (PAY-002). */
export const PAYMENTS_KEY_PREFIX: Record<PaymentsMode, string> = { test: "sk_test_", live: "sk_live_" };

/**
 * The mode payments are switched on in (docs/architecture/live-payments.md), whether or not a key is set: Paystack's
 * test mode where the profile has test payments (development and staging) and the sandbox switch is on; its live mode
 * in a launched production whose code holds the owner's approval of live payments, with VALO_LIVE_PAYMENTS set to its
 * word; otherwise none. No process has both. The webhook takes events in this mode, since an event's timestamped
 * signature is checked with the webhook's own secret. Only a test passes settings or an approval; everything else
 * reads its own and the ones in the code.
 */
export function paymentsSwitchedOn(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
): PaymentsMode | null {
  if (allows("test-payments", env, approval, payments))
    return env.VALO_SANDBOX_CHECKOUT_ENABLED === "true" ? "test" : null;
  if (livePayments(env, approval, payments))
    return env.VALO_LIVE_PAYMENTS === LIVE_PAYMENTS_WORD ? "live" : null;
  return null;
}
/**
 * The mode this process takes payments in, or none: the mode payments are switched on in, with that mode's key, a
 * test key for test payments and a live key for live ones. Without a mode Paystack is asked nothing.
 */
export function paymentsMode(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
): PaymentsMode | null {
  const mode = paymentsSwitchedOn(env, approval, payments);
  return mode !== null && (env.PAYSTACK_SECRET_KEY ?? "").startsWith(PAYMENTS_KEY_PREFIX[mode]) ? mode : null;
}
export function paymentsConfigured() {
  return paymentsMode() !== null;
}
/**
 * The mode of the orders this process holds (docs/architecture/live-payments.md): Paystack's test mode wherever test
 * payments are taken, in development and staging, and its live mode in production, which never takes a test
 * payment, whether live payments are on now or not. A transaction, refund or dispute Paystack names in the other mode
 * is never used for them (PAY-002).
 */
export function ordersMode(env: Record<string, string | undefined> = environment()): PaymentsMode {
  return profileHasTestOrders(env) ? "test" : "live";
}
/** The refusal of a transaction, refund or dispute of another payment mode than this process's orders. */
export const OTHER_MODE =
  "Paystack's answer is about another payment mode's records. No successful payment is assumed.";
/**
 * What a request is told while payments are not switched on with their key (docs/architecture/live-payments.md,
 * slice 3): a checkout, a payment page made before, a status check or a refund. Test mode's words where test payments
 * are taken; in a launched production, words that name no test. Paystack is not asked.
 */
export function paymentsClosed(env: Record<string, string | undefined> = environment()): string {
  return ordersMode(env) === "test"
    ? "Sandbox checkout needs a configured Paystack test merchant and explicit enablement. No charge or entitlement was created."
    : "Payments are not open at the moment. Paystack was not asked, and nothing was charged or changed.";
}
function modeSecret(): { mode: PaymentsMode; key: string } {
  const mode = paymentsMode();
  if (mode === null) throw new ValoProblem(503, paymentsClosed());
  return { mode, key: setting("PAYSTACK_SECRET_KEY") ?? "" };
}

/**
 * The requests Valo makes of Paystack, and no other (PAY-010): a checkout, a transaction's verification, a day's list
 * of successful payments, a refund and its look-up, and a dispute, its evidence, an upload address for it and its
 * answer. Subscriptions, plans, transfers, split payments, sub-accounts and every other endpoint are refused before
 * a request is sent.
 */
const PAYSTACK_REQUESTS: readonly { method: "GET" | "POST" | "PUT"; path: RegExp }[] = [
  { method: "POST", path: /^\/transaction\/initialize$/ },
  { method: "GET", path: /^\/transaction\/verify\/[^/?#]+$/ },
  { method: "GET", path: /^\/transaction\?status=success&from=[^&#]+&to=[^&#]+&page=\d+$/ },
  { method: "POST", path: /^\/refund$/ },
  { method: "GET", path: /^\/refund\?reference=[^&#]+$/ },
  { method: "GET", path: /^\/dispute\/[^/?#]+$/ },
  { method: "GET", path: /^\/dispute\/[^/?#]+\/upload_url\?upload_filename=[^&#]+$/ },
  { method: "POST", path: /^\/dispute\/[^/?#]+\/evidence$/ },
  { method: "PUT", path: /^\/dispute\/[^/?#]+\/resolve$/ },
];
export function allowedPaystackRequest(method: "GET" | "POST" | "PUT", path: string): boolean {
  return PAYSTACK_REQUESTS.some((request) => request.method === method && request.path.test(path));
}

/** Whether every `domain` Paystack names in an answer, at any depth, is the mode's own: an answer about another
 * mode's transactions, refunds or disputes is never used (PAY-002). */
export function answerInMode(value: unknown, mode: PaymentsMode, depth = 0): boolean {
  if (depth > 8) return false;
  if (value === null || typeof value !== "object") return true;
  if (Array.isArray(value)) return value.every((item) => answerInMode(item, mode, depth + 1));
  return Object.entries(value).every(([name, inner]) =>
    name === "domain" ? inner === mode : answerInMode(inner, mode, depth + 1),
  );
}
/** Only the fixed provider host is reachable; discard all instrument/customer data. */
/** Paystack's API, the only address a Paystack request goes to. Tests that stand in for Paystack
 * match requests against it, so no other file names the address. */
export const PAYSTACK_API = "https://api.paystack.co";
export async function paystackRequest(
  path: string,
  body?: unknown,
  method: "GET" | "POST" | "PUT" = body ? "POST" : "GET",
): Promise<unknown> {
  return (await paystackAnswer(path, body, method)).data;
}
/** Paystack's whole answer to one request, once it is known to have succeeded: its `data`, and whatever
 * else it carries beside it, such as the `meta` of a list. Every Paystack request goes through here. */
export async function paystackAnswer(
  path: string,
  body?: unknown,
  method: "GET" | "POST" | "PUT" = body ? "POST" : "GET",
): Promise<{ status: true; data?: unknown; meta?: unknown }> {
  assertRecoveryEffectsAllowed();
  if (!allowedPaystackRequest(method, path))
    throw new ValoProblem(503, "Valo does not make this request of the payment provider. Nothing was sent.");
  const { mode, key } = modeSecret();
  let response: Response;
  try {
    response = await fetch(PAYSTACK_API + path, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ValoProblem(
      503,
      "Paystack did not respond. Keep this order and refresh its status before starting another payment.",
    );
  }
  if (!response.ok)
    throw new ValoProblem(503, "Paystack could not complete this request. No successful payment is assumed.");
  let result: { status?: unknown; data?: unknown; meta?: unknown };
  try {
    const parsed: unknown = await response.json();
    if (!parsed || typeof parsed !== "object")
      throw new ValoProblem(
        503,
        "Paystack returned an unreadable response. No successful payment is assumed.",
      );
    result = parsed as { status?: unknown; data?: unknown; meta?: unknown };
  } catch (error) {
    if (error instanceof ValoProblem) throw error;
    throw new ValoProblem(503, "Paystack returned an unreadable response. No successful payment is assumed.");
  }
  if (result.status !== true) throw new ValoProblem(503, "Paystack has not confirmed this request.");
  if (!answerInMode(result.data, mode)) throw new ValoProblem(503, OTHER_MODE);
  return { status: true, data: result.data, meta: result.meta };
}
export const paystack = {
  /** One page of Paystack's own list of a UTC day's successful transactions. */
  async listSuccessful(day: string, page: number) {
    return listedTransactions.parse(await paystackAnswer(listedDayPath(day, page)));
  },
  async verify(reference: string) {
    return verifiedTransaction.parse(
      await paystackRequest("/transaction/verify/" + encodeURIComponent(reference)),
    );
  },
  async initialise(
    order: { reference: string; amountKobo: number; id: string; workspaceId: string },
    email: string,
    callbackUrl: string,
  ) {
    const data = await paystackRequest("/transaction/initialize", {
      reference: order.reference,
      amount: order.amountKobo,
      currency: "NGN",
      email,
      callback_url: callbackUrl,
      metadata: { valoOrderId: order.id, workspaceId: order.workspaceId },
    });
    const parsed = z.object({ authorization_url: z.string().url(), reference: z.string() }).parse(data);
    const url = new URL(parsed.authorization_url);
    if (
      url.protocol !== "https:" ||
      url.hostname !== "checkout.paystack.com" ||
      url.username ||
      url.password ||
      parsed.reference !== order.reference
    )
      throw new ValoProblem(503, "The checkout response could not be validated.");
    return parsed.authorization_url;
  },
};
