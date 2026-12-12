import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import {
  authenticPaystackBody,
  verifiedTransaction,
  assertOrderMatch,
  listedDayPath,
  listedTransactions,
  orderDifferences,
  PAYSTACK_API,
  paystack,
  paystackEventFamily,
  paymentsConfigured,
  allowedPaystackRequest,
  answerInMode,
  LIVE_PAYMENTS_WORD,
  ordersMode,
  PAYMENTS_KEY_PREFIX,
  paymentsMode,
  paymentsSwitchedOn,
  paystackAnswer,
  paymentsClosed,
} from "./valo-paystack-contract";
// What a request is told while payments are not switched on with their key (live payments, slice 3).
const TEST_PAYMENTS_CLOSED =
  "Sandbox checkout needs a configured Paystack test merchant and explicit enablement. No charge or entitlement was created.";
const LIVE_PAYMENTS_CLOSED =
  "Payments are not open at the moment. Paystack was not asked, and nothing was charged or changed.";
const raw = Buffer.from('{"event":"charge.success","data":{"id":123, "amount":1.50}}'),
  secret = "whsec_synthetic_control_not_a_credential";
const signature = (t: number, body = raw, key = secret) =>
  `t=${t},v1=whk_control:${createHmac("sha512", key)
    .update(t + ".")
    .update(body)
    .digest("hex")}`;
test("timestamped raw-body authentication, replay bounds and rotation", () => {
  const config = { mode: "timestamped" as const, secrets: [secret] },
    now = 1794600000;
  assert.equal(authenticPaystackBody(raw, signature(now), config, now), true);
  for (const skew of [-301, 301])
    assert.equal(authenticPaystackBody(raw, signature(now + skew), config, now), false);
  for (const skew of [-300, 300])
    assert.equal(authenticPaystackBody(raw, signature(now + skew), config, now), true);
  assert.equal(
    authenticPaystackBody(Buffer.from(raw.toString().replace("1.50", "1.5")), signature(now), config, now),
    false,
  );
  assert.equal(authenticPaystackBody(raw, signature(now) + `,t=${now}`, config, now), false);
  assert.equal(authenticPaystackBody(raw, signature(now).replace("v1=", "v2="), config, now), false);
  assert.equal(
    authenticPaystackBody(raw, signature(now).replace("whk_control:", "bad:"), config, now),
    false,
  );
  assert.equal(authenticPaystackBody(raw, "t=NaN,v1=whk_a:00", config, now), false);
  assert.equal(authenticPaystackBody(raw, signature(now), { mode: "timestamped", secrets: [] }, now), false);
  const second = "whsec_rotated_synthetic_control";
  assert.equal(
    authenticPaystackBody(
      raw,
      `${signature(now, raw, second)},v1=whk_old:00`,
      { mode: "timestamped", secrets: [secret, second] },
      now,
    ),
    true,
  );
  const legacy = "sk_test_synthetic_control_not_a_credential";
  const legacySig = createHmac("sha512", legacy).update(raw).digest("hex");
  assert.equal(
    authenticPaystackBody(raw, legacySig, { mode: "legacy", apiSecret: legacy, payments: "test" }),
    true,
  );
  assert.equal(
    authenticPaystackBody(raw, legacySig, config, now),
    false,
    "new mode never downgrades to legacy",
  );
  assert.equal(
    authenticPaystackBody(raw, legacySig, {
      mode: "legacy",
      apiSecret: "sk_live_not_allowed",
      payments: "test",
    }),
    false,
  );
  // A live key signs only live mode's events, and a test key only test mode's (docs/architecture/live-payments.md).
  const live = "sk_live_synthetic_control_not_a_credential";
  const liveSig = createHmac("sha512", live).update(raw).digest("hex");
  assert.equal(
    authenticPaystackBody(raw, liveSig, { mode: "legacy", apiSecret: live, payments: "test" }),
    false,
  );
  assert.equal(
    authenticPaystackBody(raw, liveSig, { mode: "legacy", apiSecret: live, payments: "live" }),
    true,
  );
  assert.equal(
    authenticPaystackBody(raw, legacySig, { mode: "legacy", apiSecret: legacy, payments: "live" }),
    false,
  );
});
test("server verification rejects a domain of no mode, unsafe amounts and mismatched immutable order facts", () => {
  const order = {
    id: randomUUID(),
    workspaceId: randomUUID(),
    reference: "valo-test-control",
    amountKobo: 12345,
    currency: "NGN",
  };
  const input = {
    id: 123,
    domain: "test",
    reference: order.reference,
    status: "success",
    amount: 12345,
    currency: "NGN",
    metadata: { valoOrderId: order.id, workspaceId: order.workspaceId },
  };
  const valid = verifiedTransaction.parse(input);
  assert.doesNotThrow(() => assertOrderMatch(order, valid));
  // Either mode's transaction is read; which one is used is the mode payments are taken in (paystackAnswer, below).
  assert.equal(verifiedTransaction.parse({ ...input, domain: "live" }).domain, "live");
  for (const bad of [
    { domain: "sandbox" },
    { domain: null },
    { amount: 123.45 },
    { amount: 0 },
    { amount: 2147483648 },
    { currency: "USD" },
    { status: "successful" },
    { metadata: {} },
  ])
    assert.equal(verifiedTransaction.safeParse({ ...input, ...bad }).success, false);
  for (const bad of [
    { amount: 12346 },
    { reference: "another-order" },
    { metadata: { ...input.metadata, workspaceId: randomUUID() } },
    { metadata: { ...input.metadata, valoOrderId: randomUUID() } },
  ])
    assert.throws(() => assertOrderMatch(order, verifiedTransaction.parse({ ...input, ...bad })), {
      status: 409,
    });
});
// PAY-007 (docs/architecture/reconciliation.md, slice 1): "alert on unmatched amounts". The daily check
// names what the provider's answer says differently from the order, so that finance reads which it is.
test("what the provider's answer says differently from an order is named: the amount, the transaction, or a reversal the provider does not hold", () => {
  const order = {
    id: randomUUID(),
    workspaceId: randomUUID(),
    reference: "valo-test-control",
    amountKobo: 12345,
    currency: "NGN",
    status: "pending",
    providerTransactionId: null as string | null,
  };
  const input = {
    id: 123,
    domain: "test",
    reference: order.reference,
    status: "success",
    amount: 12345,
    currency: "NGN",
    metadata: { valoOrderId: order.id, workspaceId: order.workspaceId },
  };
  const answer = (patch: Record<string, unknown> = {}) => verifiedTransaction.parse({ ...input, ...patch });
  // Nothing differs: whatever the provider says became of the payment, and for an order that already
  // holds this transaction.
  for (const status of ["success", "abandoned", "failed", "pending", "reversed"])
    assert.deepEqual(orderDifferences(order, answer({ status })), []);
  assert.deepEqual(orderDifferences({ ...order, providerTransactionId: "123" }, answer()), []);
  // The amount, by a kobo either way, and the currency.
  assert.deepEqual(orderDifferences(order, answer({ amount: 12346 })), ["AMOUNT_DIFFERENCE"]);
  assert.deepEqual(orderDifferences(order, answer({ amount: 12344 })), ["AMOUNT_DIFFERENCE"]);
  assert.deepEqual(orderDifferences({ ...order, currency: "USD" }, answer()), ["AMOUNT_DIFFERENCE"]);
  // The transaction is another order's, another workspace's or another reference's, or it is not the
  // one the order already holds.
  for (const other of [
    { reference: "another-order" },
    { metadata: { ...input.metadata, valoOrderId: randomUUID() } },
    { metadata: { ...input.metadata, workspaceId: randomUUID() } },
  ])
    assert.deepEqual(orderDifferences(order, answer(other)), ["TRANSACTION_DIFFERENCE"]);
  assert.deepEqual(orderDifferences({ ...order, providerTransactionId: "124" }, answer()), [
    "TRANSACTION_DIFFERENCE",
  ]);
  // Valo holds the order as reversed and the provider does not.
  for (const status of ["success", "abandoned", "failed", "pending"])
    assert.deepEqual(orderDifferences({ ...order, status: "reversed" }, answer({ status })), [
      "REVERSAL_DIFFERENCE",
    ]);
  assert.deepEqual(orderDifferences({ ...order, status: "reversed" }, answer({ status: "reversed" })), []);
  // Several at once are all named, in one order.
  assert.deepEqual(
    orderDifferences({ ...order, status: "reversed", providerTransactionId: "124" }, answer({ amount: 1 })),
    ["AMOUNT_DIFFERENCE", "TRANSACTION_DIFFERENCE", "REVERSAL_DIFFERENCE"],
  );
  // Whatever the settlement's own comparison refuses is named here too.
  for (const refused of [
    { amount: 12346 },
    { reference: "another-order" },
    { metadata: { ...input.metadata, workspaceId: randomUUID() } },
    { metadata: { ...input.metadata, valoOrderId: randomUUID() } },
  ]) {
    assert.throws(() => assertOrderMatch(order, answer(refused)), { status: 409 });
    assert.notDeepEqual(orderDifferences(order, answer(refused)), []);
  }
});

test("checkout asks Paystack only for a one-time charge, with no plan, split, subaccount or saved card", async () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const sent: { url: string; method: string | undefined; body: Record<string, unknown> }[] = [];
  Object.assign(process.env, {
    NODE_ENV: "development",
    VALO_SANDBOX_CHECKOUT_ENABLED: "true",
    PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
  });
  delete process.env.REPLIT_DEPLOYMENT;
  delete process.env.VALO_ISOLATED_RECOVERY;
  globalThis.fetch = async (input, init) => {
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    sent.push({ url: String(input), method: init?.method, body });
    return Response.json({
      status: true,
      data: { authorization_url: "https://checkout.paystack.com/synthetic", reference: body.reference },
    });
  };
  try {
    const order = {
      reference: "synthetic-order-ref",
      amountKobo: 150000,
      id: randomUUID(),
      workspaceId: randomUUID(),
    };
    const url = await paystack.initialise(
      order,
      "synthetic-buyer@example.invalid",
      "https://valo.example.invalid/return",
    );
    assert.equal(url, "https://checkout.paystack.com/synthetic");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!.url, "https://api.paystack.co/transaction/initialize");
    assert.equal(sent[0]!.method, "POST");
    // Exactly the fields of a single charge: no plan, subaccount, split_code, bearer,
    // transaction_charge, invoice_limit or authorization_code can reach Paystack.
    assert.deepEqual(Object.keys(sent[0]!.body).sort(), [
      "amount",
      "callback_url",
      "currency",
      "email",
      "metadata",
      "reference",
    ]);
    assert.equal(sent[0]!.body.currency, "NGN");
    assert.equal(sent[0]!.body.amount, 150000);
    assert.deepEqual(Object.keys(sent[0]!.body.metadata as object).sort(), ["valoOrderId", "workspaceId"]);
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

// OPS-001: "integration tests cannot charge production accounts". Every merchant call goes through
// paystackRequest (r1-boundaries.test.ts), which refuses before sending anything unless it runs in
// development, outside a deployment and a recovery run, with sandbox checkout enabled and a test key.
test("no merchant call is made with a live key, in production, in a deployment or in a recovery run", async () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (_input, init) => {
    requests++;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      status: true,
      data: { authorization_url: "https://checkout.paystack.com/synthetic", reference: body.reference },
    });
  };
  const restore = () => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  };
  const configure = (change: Record<string, string | undefined>) => {
    restore();
    Object.assign(process.env, {
      NODE_ENV: "development",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    for (const [key, value] of Object.entries(change))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  };
  const charge = () =>
    paystack.initialise(
      { reference: "synthetic-order-ref", amountKobo: 150000, id: randomUUID(), workspaceId: randomUUID() },
      "synthetic-buyer@example.invalid",
      "https://valo.example.invalid/return",
    );
  try {
    // Each refusal is in its mode's words (live payments, slice 3): test mode's where test payments are taken, and
    // in production words that name no test.
    const refused = { status: 503, message: TEST_PAYMENTS_CLOSED },
      closed = { status: 503, message: LIVE_PAYMENTS_CLOSED };
    for (const [why, change, refusal] of [
      ["a live key", { PAYSTACK_SECRET_KEY: "sk_live_synthetic_control_not_a_credential" }, refused],
      ["no key", { PAYSTACK_SECRET_KEY: undefined }, refused],
      ["production", { NODE_ENV: "production" }, closed],
      ["a deployment", { REPLIT_DEPLOYMENT: "1" }, { status: 503 }],
      ["sandbox checkout not enabled", { VALO_SANDBOX_CHECKOUT_ENABLED: undefined }, refused],
      [
        "an isolated recovery run",
        { VALO_ISOLATED_RECOVERY: "1" },
        { code: "RECOVERY_EXTERNAL_EFFECTS_DISABLED" },
      ],
    ] as const) {
      configure(change);
      await assert.rejects(charge(), refusal, why);
    }
    assert.equal(requests, 0, "no request reached the merchant");
    // The same call in the sandbox does reach the controlled transport, so each refusal above is real.
    configure({});
    assert.equal(await charge(), "https://checkout.paystack.com/synthetic");
    assert.equal(requests, 1);
  } finally {
    globalThis.fetch = realFetch;
    restore();
  }
});

// Staging takes payments in Paystack's test mode as development does (docs/architecture/launch-profiles.md,
// slice 2b): with the sandbox switch and a test key, never a live one, and production takes none.
test("staging asks Paystack for a checkout in test mode as development does, and production never does", async () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (_input, init) => {
    requests++;
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Response.json({
      status: true,
      data: { authorization_url: "https://checkout.paystack.com/synthetic", reference: body.reference },
    });
  };
  const restore = () => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  };
  const configure = (change: Record<string, string | undefined>) => {
    restore();
    Object.assign(process.env, {
      NODE_ENV: "production",
      VALO_ENVIRONMENT: "staging",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    for (const [key, value] of Object.entries(change))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
  };
  const charge = () =>
    paystack.initialise(
      { reference: "synthetic-order-ref", amountKobo: 150000, id: randomUUID(), workspaceId: randomUUID() },
      "synthetic-buyer@example.invalid",
      "https://valo.example.invalid/return",
    );
  try {
    for (const [why, change] of [
      ["staging with a live key", { PAYSTACK_SECRET_KEY: "sk_live_synthetic_control_not_a_credential" }],
      ["staging with sandbox checkout off", { VALO_SANDBOX_CHECKOUT_ENABLED: "false" }],
      ["production by its name", { VALO_ENVIRONMENT: "production" }],
      ["production", { VALO_ENVIRONMENT: undefined }],
    ] as const) {
      configure(change);
      assert.equal(paymentsConfigured(), false, why);
      await assert.rejects(charge(), { status: 503 }, why);
    }
    assert.equal(requests, 0, "no request reached the merchant");
    // A staging deployment is staging, whatever its host marks it.
    for (const change of [{}, { REPLIT_DEPLOYMENT: "1" }]) {
      configure(change);
      assert.equal(paymentsConfigured(), true);
      assert.equal(await charge(), "https://checkout.paystack.com/synthetic");
    }
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = realFetch;
    restore();
  }
});

// PAY-007 (docs/architecture/reconciliation.md, slice 3b): Paystack's own list of a day's successful payments.
test("a day's list of successful payments is asked for by its UTC day and a page, with no page size and only with a test key, and a page is read only as far as Valo uses it", async () => {
  assert.equal(
    listedDayPath("2026-11-26", 1),
    "/transaction?status=success&from=2026-11-26T00%3A00%3A00.000Z&to=2026-11-27T00%3A00%3A00.000Z&page=1",
  );
  // The last day of a year ends at the first moment of the next.
  assert.equal(
    listedDayPath("2026-12-31", 3),
    "/transaction?status=success&from=2026-12-31T00%3A00%3A00.000Z&to=2027-01-01T00%3A00%3A00.000Z&page=3",
  );
  for (const day of ["2026-11-31", "2026-02-29", "26-11-2026", "2026-11-26T00:00:00.000Z", ""])
    assert.throws(() => listedDayPath(day, 1), { status: 400 }, day);
  for (const page of [0, -1, 1.5, Number.NaN])
    assert.throws(() => listedDayPath("2026-11-26", page), { status: 400 }, String(page));
  // A page is read for each payment's id, test domain, status and reference, and for its page count. Nothing
  // else it carries is kept, and the id is kept as text.
  const item = {
    id: 9001,
    domain: "test",
    status: "success",
    reference: "valo-test-synthetic-1",
    amount: 150000,
    currency: "NGN",
    customer: { email: "synthetic-buyer@example.invalid" },
  };
  const page = { data: [item], meta: { total: 1, perPage: 50, page: 1, pageCount: 1 } };
  assert.deepEqual(listedTransactions.parse(page), {
    data: [{ id: "9001", domain: "test", status: "success", reference: "valo-test-synthetic-1" }],
    meta: { page: 1, pageCount: 1 },
  });
  // A page that names a payment of no mode, or misses what Valo reads, is not used; one in the other mode is
  // refused by Paystack's request, below.
  for (const [why, unusable] of [
    ["a payment of no mode", { ...page, data: [{ ...item, domain: "sandbox" }] }],
    ["no page count", { data: [item], meta: { page: 1 } }],
    ["a payment with no reference", { ...page, data: [{ ...item, reference: "" }] }],
    ["an id that is not a number", { ...page, data: [{ ...item, id: "9001 or more" }] }],
  ] as const)
    assert.equal(listedTransactions.safeParse(unusable).success, false, why);
  // Through Paystack's own request: one GET for the page asked for, a page that names a live payment refused in
  // test mode, and none with a live key.
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  const asked: string[] = [];
  let answer = [item];
  globalThis.fetch = async (input, init) => {
    asked.push(`${init?.method ?? "GET"} ${String(input)}`);
    return Response.json({ status: true, data: answer, meta: page.meta });
  };
  try {
    Object.assign(process.env, {
      NODE_ENV: "development",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    const listed = await paystack.listSuccessful("2026-11-26", 2);
    assert.deepEqual(
      listed.data.map((transaction) => transaction.reference),
      ["valo-test-synthetic-1"],
    );
    assert.deepEqual(asked, [`GET ${PAYSTACK_API}${listedDayPath("2026-11-26", 2)}`]);
    answer = [item, { ...item, id: 9002, domain: "live", reference: "valo-live-synthetic-2" }];
    await assert.rejects(paystack.listSuccessful("2026-11-26", 1), {
      status: 503,
      message: "Paystack's answer is about another payment mode's records. No successful payment is assumed.",
    });
    assert.equal(asked.length, 2);
    answer = [item];
    process.env.PAYSTACK_SECRET_KEY = "sk_live_synthetic_control_not_a_credential";
    await assert.rejects(paystack.listSuccessful("2026-11-26", 1), { status: 503 });
    assert.equal(asked.length, 2, "no request reached the merchant with a live key");
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("only one-time charge, refund and dispute events are processed; subscription, invoice and transfer events are not", () => {
  const processed = {
    "charge.success": "charge",
    "refund.processed": "refund",
    "refund.needs-attention": "refund",
    "charge.dispute.create": "dispute",
    "charge.dispute.resolve": "dispute",
  } as const;
  for (const [event, family] of Object.entries(processed))
    assert.equal(paystackEventFamily(event), family, event);
  for (const event of [
    "subscription.create",
    "subscription.disable",
    "subscription.not_renew",
    "invoice.create",
    "invoice.payment_failed",
    "transfer.success",
    "transfer.failed",
    "paymentrequest.success",
    "customeridentification.success",
    "dedicatedaccount.assign.success",
    "charge.successful",
    "refund.unknown",
  ])
    assert.equal(paystackEventFamily(event), undefined, event);
});

// Live payments (docs/architecture/live-payments.md): one mode a process, with its own key (PAY-002).
test("live payments are taken only in a launched production whose code holds the owner's approval of them, with their switch and a live key, and test payments only where the profile has them", () => {
  // Approvals as the owner's would read, for the test; the code holds neither.
  const launch = { approvedOn: "2026-11-29", checklistSha256: "0".repeat(64) };
  const live = {
    approves: "live-payments" as const,
    approvedOn: "2026-11-29",
    checklistSha256: "1".repeat(64),
  };
  const testKey = "sk_test_synthetic_control_not_a_credential";
  const liveKey = "sk_live_synthetic_control_not_a_credential";
  const development = {
    NODE_ENV: "development",
    VALO_SANDBOX_CHECKOUT_ENABLED: "true",
    PAYSTACK_SECRET_KEY: testKey,
  };
  const staging = { ...development, NODE_ENV: "production", VALO_ENVIRONMENT: "staging" };
  const production = {
    NODE_ENV: "production",
    VALO_LIVE_PAYMENTS: LIVE_PAYMENTS_WORD,
    PAYSTACK_SECRET_KEY: liveKey,
  };
  const switchedLive = {
    VALO_SANDBOX_CHECKOUT_ENABLED: "false",
    VALO_LIVE_PAYMENTS: LIVE_PAYMENTS_WORD,
    PAYSTACK_SECRET_KEY: liveKey,
  };
  type Settings = Record<string, string | undefined>;
  for (const [why, env, approvals, mode] of [
    ["development, in test mode", development, [null, null], "test"],
    ["development, whatever the code approves", development, [launch, live], "test"],
    ["staging, whatever the code approves", staging, [launch, live], "test"],
    ["development with a live key", { ...development, PAYSTACK_SECRET_KEY: liveKey }, [launch, live], null],
    ["development switched to live payments", { ...development, ...switchedLive }, [launch, live], null],
    ["staging switched to live payments", { ...staging, ...switchedLive }, [launch, live], null],
    ["a launched production with both approvals", production, [launch, live], "live"],
    ["the same, named production", { ...production, VALO_ENVIRONMENT: "production" }, [launch, live], "live"],
    ["the rehearsal, which is production before the launch", production, [null, live], null],
    ["a launched production without the approval of live payments", production, [launch, null], null],
    ["live payments switched off", { ...production, VALO_LIVE_PAYMENTS: undefined }, [launch, live], null],
    ["the switch with another word", { ...production, VALO_LIVE_PAYMENTS: "true" }, [launch, live], null],
    ["a test key", { ...production, PAYSTACK_SECRET_KEY: testKey }, [launch, live], null],
    ["no key", { ...production, PAYSTACK_SECRET_KEY: undefined }, [launch, live], null],
    [
      "production's sandbox switch with a test key",
      {
        ...production,
        VALO_LIVE_PAYMENTS: undefined,
        VALO_SANDBOX_CHECKOUT_ENABLED: "true",
        PAYSTACK_SECRET_KEY: testKey,
      },
      [launch, live],
      null,
    ],
    ["settings that name no profile", { ...production, VALO_ENVIRONMENT: "preview" }, [launch, live], null],
  ] as [string, Settings, [typeof launch | null, typeof live | null], "test" | "live" | null][])
    assert.equal(paymentsMode(env, approvals[0], approvals[1]), mode, why);
  // Where payments are taken, they are in the mode of the process's orders: a test order is never paid in live mode,
  // nor a live one in test mode. A launched production's orders are live ones, whether live payments are on or not.
  for (const env of [development, staging, production, { ...production, VALO_LIVE_PAYMENTS: undefined }])
    assert.equal(paymentsMode(env, launch, live) ?? ordersMode(env), ordersMode(env), JSON.stringify(env));
  assert.deepEqual(
    [development, staging, production].map((env) => ordersMode(env)),
    ["test", "test", "live"],
  );
  // Pausing the worker disables all payments without changing the mode of existing orders.
  const paused = [development, staging, production].map((env) => ({
    ...env,
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
  }));
  assert.deepEqual(
    paused.map((env) => ordersMode(env)),
    ["test", "test", "live"],
  );
  for (const env of paused) {
    assert.equal(paymentsSwitchedOn(env, launch, live), null);
    assert.equal(paymentsMode(env, launch, live), null);
  }
  // Payments are switched on in a mode whatever the key, and the webhook takes events in it; a payment is taken in
  // that mode only with its key.
  for (const [why, env, approvals, mode] of [
    ["development with no key", { ...development, PAYSTACK_SECRET_KEY: undefined }, [null, null], "test"],
    ["development with a live key", { ...development, PAYSTACK_SECRET_KEY: liveKey }, [launch, live], "test"],
    ["staging with no key", { ...staging, PAYSTACK_SECRET_KEY: undefined }, [launch, live], "test"],
    [
      "development's sandbox switch off",
      { ...development, VALO_SANDBOX_CHECKOUT_ENABLED: undefined },
      [null, null],
      null,
    ],
    [
      "a launched, approved production with no key",
      { ...production, PAYSTACK_SECRET_KEY: undefined },
      [launch, live],
      "live",
    ],
    ["the same with a test key", { ...production, PAYSTACK_SECRET_KEY: testKey }, [launch, live], "live"],
    ["live payments switched off", { ...production, VALO_LIVE_PAYMENTS: undefined }, [launch, live], null],
    ["the switch with another word", { ...production, VALO_LIVE_PAYMENTS: "true" }, [launch, live], null],
    ["without the approval of live payments", production, [launch, null], null],
    ["the rehearsal", production, [null, live], null],
  ] as [string, Settings, [typeof launch | null, typeof live | null], "test" | "live" | null][]) {
    assert.equal(paymentsSwitchedOn(env, approvals[0], approvals[1]), mode, why);
    assert.equal(paymentsMode(env, approvals[0], approvals[1]), null, why);
  }
  for (const env of [development, staging, production])
    assert.equal(paymentsMode(env, launch, live), paymentsSwitchedOn(env, launch, live), JSON.stringify(env));
  assert.equal(paymentsSwitchedOn(production), null);
  // The approvals in the code are null: production takes no payment, and development and staging test payments.
  assert.equal(paymentsMode(production), null);
  assert.equal(paymentsMode(development), "test");
  assert.equal(paymentsMode(staging), "test");
  assert.deepEqual(PAYMENTS_KEY_PREFIX, { test: "sk_test_", live: "sk_live_" });
});

// docs/architecture/live-payments.md, slice 3: while payments are not switched on with their key, a checkout, a stored
// payment page, a status check or a refund is refused in the words of the process's orders' mode.
test("while payments are not on with their key, a request is told so in test mode's words where test payments are taken, and in words that name no test in production", () => {
  for (const env of [
    { NODE_ENV: "development" },
    { NODE_ENV: "development", VALO_SANDBOX_CHECKOUT_ENABLED: "true" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
  ])
    assert.equal(paymentsClosed(env), TEST_PAYMENTS_CLOSED, JSON.stringify(env));
  for (const env of [
    { NODE_ENV: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "production" },
    { NODE_ENV: "production", VALO_LIVE_PAYMENTS: LIVE_PAYMENTS_WORD },
  ])
    assert.equal(paymentsClosed(env), LIVE_PAYMENTS_CLOSED, JSON.stringify(env));
  assert.doesNotMatch(LIVE_PAYMENTS_CLOSED, /\btest\b|sandbox|merchant|approval|enablement/i);
});

// PAY-010: no recurring subscriptions, wallets, split settlements or provider collections in R1.
test("Valo asks Paystack only for a checkout, a verification, a day's list, refunds and disputes, and refuses any other request before it is sent", async () => {
  for (const [method, path] of [
    ["POST", "/transaction/initialize"],
    ["GET", "/transaction/verify/valo-test-synthetic-1"],
    ["GET", listedDayPath("2026-11-26", 3)],
    ["POST", "/refund"],
    ["GET", "/refund?reference=valo-refund-synthetic-1"],
    ["GET", "/dispute/1234"],
    ["GET", "/dispute/1234/upload_url?upload_filename=receipt.pdf"],
    ["POST", "/dispute/1234/evidence"],
    ["PUT", "/dispute/1234/resolve"],
  ] as const)
    assert.equal(allowedPaystackRequest(method, path), true, `${method} ${path}`);
  for (const [method, path] of [
    ["POST", "/subscription"],
    ["POST", "/plan"],
    ["POST", "/transfer"],
    ["POST", "/transferrecipient"],
    ["POST", "/split"],
    ["POST", "/subaccount"],
    ["POST", "/customer"],
    ["POST", "/dedicated_account"],
    ["POST", "/transaction/charge_authorization"],
    ["POST", "/charge"],
    ["GET", "/balance"],
    ["GET", "/transaction"],
    ["GET", "/transaction?status=success&from=a&to=b&page=1&perPage=500"],
    ["GET", "/transaction/verify/a/b"],
    ["GET", "/transaction/verify/"],
    ["POST", "/transaction/initialize?split_code=SPL_synthetic"],
    ["GET", "/transaction/initialize"],
    ["PUT", "/refund"],
    ["GET", "/refund?reference=a&page=2"],
    ["POST", "/dispute/1234"],
    ["POST", "/dispute/1234/resolve"],
    ["GET", "/dispute/1234/upload_url?upload_filename=a&other=b"],
    ["GET", "/dispute"],
  ] as const)
    assert.equal(allowedPaystackRequest(method, path), false, `${method} ${path}`);
  // Through Paystack's own request, with test payments set up: nothing is sent.
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return Response.json({ status: true, data: {} });
  };
  try {
    Object.assign(process.env, {
      NODE_ENV: "development",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    for (const [path, body, method] of [
      ["/subscription", { plan: "PLN_synthetic" }, "POST"],
      ["/split", { name: "synthetic" }, "POST"],
      ["/transaction/charge_authorization", { authorization_code: "AUTH_synthetic" }, "POST"],
      ["/balance", undefined, "GET"],
    ] as const)
      await assert.rejects(paystackAnswer(path, body, method), {
        status: 503,
        message: "Valo does not make this request of the payment provider. Nothing was sent.",
      });
    assert.equal(requests, 0, "no request reached the merchant");
    await paystackAnswer("/dispute/1234");
    assert.equal(requests, 1, "a request Valo makes is sent");
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("an answer about another payment mode's records is never used, wherever it names the mode", async () => {
  assert.equal(answerInMode({ id: 1, domain: "test" }, "test"), true);
  assert.equal(answerInMode({ id: 1, domain: "live" }, "live"), true);
  assert.equal(answerInMode({ id: 1, domain: "live" }, "test"), false);
  assert.equal(answerInMode({ id: 1, domain: "test" }, "live"), false);
  assert.equal(answerInMode([{ domain: "test" }, { domain: "live" }], "test"), false);
  assert.equal(answerInMode({ domain: "test", transaction: { id: 2, domain: "live" } }, "test"), false);
  assert.equal(answerInMode([[{ refund: { domain: "live" } }]], "test"), false);
  assert.equal(answerInMode({ domain: null }, "test"), false);
  // An answer that names no mode is the mode's own: Paystack answers each key in its own mode.
  for (const value of [
    undefined,
    null,
    "text",
    12,
    [],
    {},
    { authorization_url: "https://checkout.paystack.com/x" },
  ])
    assert.equal(answerInMode(value, "live"), true, JSON.stringify(value));
  // Through Paystack's own request: a live transaction never settles a test order.
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  let domain = "live";
  globalThis.fetch = async () =>
    Response.json({
      status: true,
      data: {
        id: 123,
        domain,
        reference: "valo-test-control",
        status: "success",
        amount: 12345,
        currency: "NGN",
        metadata: { valoOrderId: randomUUID(), workspaceId: randomUUID() },
      },
    });
  try {
    Object.assign(process.env, {
      NODE_ENV: "development",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    await assert.rejects(paystack.verify("valo-test-control"), {
      status: 503,
      message: "Paystack's answer is about another payment mode's records. No successful payment is assumed.",
    });
    domain = "test";
    assert.equal((await paystack.verify("valo-test-control")).domain, "test");
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

// OWASP ASVS v5.0.0-3.7.2 (SEC-003): external redirect targets are restricted to https on checkout.paystack.com.
test("checkout refuses any redirect URL that is not https on checkout.paystack.com without credentials", async () => {
  const saved = { ...process.env };
  const realFetch = globalThis.fetch;
  let returnedUrl = "https://checkout.paystack.com/synthetic";
  let returnedReference: string | undefined;
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body)) as { reference: string };
    return Response.json({
      status: true,
      data: {
        authorization_url: returnedUrl,
        reference: returnedReference ?? body.reference,
      },
    });
  };
  try {
    Object.assign(process.env, {
      NODE_ENV: "development",
      VALO_SANDBOX_CHECKOUT_ENABLED: "true",
      PAYSTACK_SECRET_KEY: "sk_test_synthetic_control_not_a_credential",
    });
    delete process.env.REPLIT_DEPLOYMENT;
    delete process.env.VALO_ISOLATED_RECOVERY;
    const initialise = () =>
      paystack.initialise(
        { reference: "synthetic-order-ref", amountKobo: 150000, id: randomUUID(), workspaceId: randomUUID() },
        "synthetic-buyer@example.invalid",
        "https://valo.example.invalid/return",
      );
    for (const badUrl of [
      "https://evil.example/pay",
      "https://checkout.paystack.com.evil.example/pay",
      "http://checkout.paystack.com/pay",
      "https://user@checkout.paystack.com/pay",
      "https://user:pass@checkout.paystack.com/pay",
      "javascript:alert(1)",
    ]) {
      returnedUrl = badUrl;
      returnedReference = undefined;
      await assert.rejects(initialise(), { status: 503 }, badUrl);
    }
    returnedUrl = "//checkout.paystack.com/pay";
    returnedReference = undefined;
    await assert.rejects(initialise(), Error, "protocol-relative URL refused by schema");
    returnedUrl = "https://checkout.paystack.com/synthetic";
    returnedReference = "different-order-ref";
    await assert.rejects(initialise(), { status: 503 }, "mismatched reference");
    returnedReference = undefined;
    assert.equal(await initialise(), "https://checkout.paystack.com/synthetic");
  } finally {
    globalThis.fetch = realFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
