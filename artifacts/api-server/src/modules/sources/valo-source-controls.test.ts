import { test } from "node:test";
import assert from "node:assert/strict";
import { digest, evaluatePublication } from "@workspace/valo-core";
import { heldSourceBundle } from "./valo-source-controls.fixtures";
import { createHash } from "node:crypto";
import {
  compareAt,
  compareRulePdf,
  developmentChecksEnabled,
  sameWatch,
  signedRulePdfs,
  type RuleWatch,
} from "./development-rule-pdfs";
import { ndpcComparisonUrl, referenceFor, type SourceTransport } from "./source-fetch";
import { currentCapture } from "./source-release-bindings";
import { describeRuleCheck, type RuleCheckRow } from "./signed-rule-status";

test("only opted-in development with a paused worker and zero replicas can refresh the four rule PDFs", () => {
  const enabled = {
    NODE_ENV: "development",
    VALO_DEVELOPMENT_RULE_CHECKS: "signed-v1",
    VALO_WORKER_TOPOLOGY: "replit-autoscale-web",
    VALO_WORKER_REPLICAS: "0",
  };
  assert.ok(developmentChecksEnabled(enabled));
  for (const other of [
    { VALO_DEVELOPMENT_RULE_CHECKS: "" },
    { VALO_DEVELOPMENT_RULE_CHECKS: "true" },
    { VALO_ENVIRONMENT: "staging" },
    { NODE_ENV: "production" },
    { NODE_ENV: "production", VALO_ENVIRONMENT: "staging" },
    { REPLIT_DEPLOYMENT_ID: "present" },
    { VALO_WORKER_REPLICAS: "1" },
    { VALO_WORKER_REPLICAS: "" },
    { VALO_WORKER_TOPOLOGY: "replit-workspace-preview" },
  ])
    assert.equal(developmentChecksEnabled({ ...enabled, ...other }), false);
  assert.deepEqual(
    signedRulePdfs.map(([id]) => id),
    ["SV-010", "S04", "NASS-NTAA-2025", "NAFDAC-CAP-F33"],
  );
});

const start = Date.parse("2026-12-15T15:19:00Z");
const pdf = Buffer.from("%PDF-1.7 synthetic test only");
const watch: RuleWatch = {
  source_id: "SV-010",
  target_id: "synthetic-rule",
  last_snapshot_id: "synthetic-capture",
  last_raw_hash: createHash("sha256").update(pdf).digest("hex"),
  checked_at: new Date(start),
  next_check_at: new Date(start + 86_400_000),
  pending: false,
  retry_at: null,
};
test("Staff reports the last confirmed file, the actual retry window and the independent owner deadline", () => {
  const first = compareAt(watch),
    expiry = start + 86_400_000;
  const row: RuleCheckRow = {
    ...watch,
    rule_id: "synthetic",
    title: "Synthetic rule",
    review_by: new Date(expiry + 86_400_000),
    stopped: false,
    eligible: true,
    failure_code: null,
    running: false,
    changed: false,
    verified_at: watch.checked_at,
    retained: false,
    ncc: false,
  };
  const describe = (overrides: Partial<RuleCheckRow> = {}, at = first - 1, enabled = true) =>
    describeRuleCheck({ ...row, ...overrides }, new Date(at), enabled);
  const fresh = describe();
  assert.equal(fresh.state, "current");
  assert.equal(fresh.nextCheckAt, new Date(first).toISOString());
  assert.equal(fresh.verifiedUrl, referenceFor("SV-010").url);
  assert.equal(fresh.via, "registered");
  assert.equal(describe({ ncc: true }).via, "registered", "other official sources have no fallback");
  assert.equal(describe({}, first).state, "due");
  assert.equal(describe({}, expiry).state, "overdue");
  assert.equal(describe({}, first, false).state, "paused");
  assert.equal(describe({}, expiry, false).nextCheckAt, null);
  assert.equal(describe({ running: true }, first).state, "checking");
  assert.equal(describe({ running: true }, first).nextCheckAt, null);
  const retryAt = new Date(first + 300_000);
  const retry = describe({ pending: true, retry_at: retryAt }, first);
  assert.equal(retry.state, "retrying");
  assert.equal(retry.nextCheckAt, retryAt.toISOString());
  assert.equal(retry.verifiedAt, fresh.verifiedAt);
  assert.equal(describe({ review_by: new Date(first) }).nextCheckAt, null);
  assert.equal(describe({ review_by: new Date(first) }, first).state, "review_due");
  for (const [partial, expected] of [
    [{ stopped: true }, "stopped"],
    [{ eligible: false }, "held"],
    [{ changed: true }, "changed"],
    [{ failure_code: "SOURCE_CHANGED" }, "changed"],
    [{ failure_code: "SOURCE_HTTP_503" }, "unavailable"],
    [{ checked_at: null, verified_at: null }, "held"],
  ] as const) {
    const held = describe(partial);
    assert.equal(held.state, expected);
    assert.equal(held.nextCheckAt, null);
  }
  assert.equal(describe({ source_id: "S04", retained: true }).via, "retained");
  const ncc = describe({ source_id: "S04", ncc: true, failure_code: "SOURCE_HTTP_503" });
  assert.equal(ncc.via, "ncc");
  assert.equal(ncc.verifiedUrl, ndpcComparisonUrl);
  assert.equal(ncc.registeredUrl, referenceFor("S04").url);
  assert.equal(ncc.state, "unavailable");
  assert.equal(ncc.verifiedAt, fresh.verifiedAt);
  const unknown = describe({ source_id: "S04", ncc: true, verified_at: null });
  assert.equal(unknown.via, "unknown");
  assert.equal(unknown.verifiedUrl, null);
  assert.equal(unknown.verifiedAt, null);
  // Active catch-up checking takes precedence over expired overdue; unattempted pending jobs are not retrying;
  // past due/overdue timestamps are never emitted as nextCheckAt.
  assert.equal(describe({ running: true }, expiry, true).state, "checking");
  assert.equal(describe({ running: true }, expiry, true).nextCheckAt, null);
  assert.equal(describe({ pending: true, attempts: 0, retry_at: retryAt }, first).state, "current");
  assert.equal(describe({ pending: true, attempts: 0, retry_at: null }, first).state, "due");
  assert.equal(describe({}, first).nextCheckAt, null);
  assert.equal(describe({}, expiry).nextCheckAt, null);
});

test("the comparison window leaves time to retry but respects deferrals, leases and a changed binding", () => {
  assert.equal(compareAt(watch), start + 23.5 * 3_600_000);
  assert.equal(compareAt({ ...watch, next_check_at: new Date(start + 90_000_000) }), start + 90_000_000);
  assert.equal(
    compareAt({ ...watch, pending: true, retry_at: new Date(start + 87_000_000) }),
    start + 87_000_000,
  );
  assert.equal(compareAt({ ...watch, pending: true }), compareAt(watch));
  assert.equal(sameWatch(watch, { ...watch, checked_at: new Date(start).toISOString() }), true);
  for (const key of ["source_id", "target_id", "last_snapshot_id", "last_raw_hash", "checked_at"]) {
    assert.equal(sameWatch(watch, { ...watch, [key]: "different" }), false);
  }
});
test("a new full body is required and only an NDPC 403 allows the approved, byte-pinned NCC comparison", async () => {
  const s04 = {
    ...watch,
    source_id: "S04",
    last_raw_hash: "5bfb22cf7b344e92ecca9b80decf73db694a0d1000c4f42188f46e047d8df075",
  };
  const calls: string[] = [];
  let status = 200;
  const send: SourceTransport = async (url, _limit, refresh) => {
    calls.push(url.href);
    assert.equal(refresh, true);
    return {
      status: url.href === ndpcComparisonUrl ? 200 : status,
      mime: "application/pdf",
      bytes: pdf,
      location: undefined,
    };
  };
  assert.equal((await compareRulePdf(watch, send)).failure, null);
  assert.equal(
    (await compareRulePdf({ ...watch, last_raw_hash: "f".repeat(64) }, send)).failure,
    "SOURCE_CHANGED",
  );
  assert.equal(
    (
      await compareRulePdf(watch, async () => ({
        status: 200,
        mime: "text/html",
        bytes: pdf,
        location: undefined,
      }))
    ).failure,
    "SOURCE_INVALID_PDF",
  );
  const primary = referenceFor("S04").url;
  for (status of [200, 301, 304, 404, 429, 500]) {
    calls.length = 0;
    assert.ok((await compareRulePdf(s04, send)).failure);
    assert.deepEqual(calls, [primary]);
  }
  calls.length = 0;
  status = 403;
  assert.equal((await compareRulePdf(watch, send)).failure, "SOURCE_HTTP_403");
  assert.deepEqual(calls, [referenceFor(watch.source_id).url]);
  calls.length = 0;
  const changed = await compareRulePdf(s04, send);
  assert.deepEqual(calls, [primary, "https://www.ncc.gov.ng/media/1084/view"]);
  assert.equal(changed.backup, true);
  assert.equal(changed.failure, "SOURCE_NCC_MISMATCH");
  const unavailable = await compareRulePdf(s04, async (url) => {
    if (url.href === ndpcComparisonUrl) throw Error("synthetic");
    return { status: 403, mime: "text/html", bytes: Buffer.alloc(0), location: undefined };
  });
  assert.equal(unavailable.failure, "SOURCE_TRANSPORT_FAILED");
  assert.equal(unavailable.backup, true);
  await assert.rejects(
    compareRulePdf({ ...s04, last_raw_hash: watch.last_raw_hash }, send),
    /NOT_ALLOWLISTED/,
  );
  await assert.rejects(compareRulePdf({ ...watch, source_id: "S05" }, send), /NOT_ALLOWLISTED/);
  assert.equal(
    (
      await compareRulePdf(s04, async () => {
        throw Error("synthetic");
      })
    ).failure,
    "SOURCE_TRANSPORT_FAILED",
  );
  assert.equal(calls.length, 2);
});
test("a later privacy comparison never re-dates the full NDPC capture for a new sign-off", () => {
  const url = referenceFor("S04").url;
  const captured = {
    source_id: "S04",
    url,
    status: "retrieved_unreviewed",
    raw_checksum: "raw",
    last_raw_hash: "raw",
    fetched_at: new Date(start),
    checked_at: new Date(start + 86_399_999),
    raw_object_key: "raw",
    text_object_key: "text",
  };
  assert.ok(currentCapture(captured, url, new Date(start + 86_399_999)));
  assert.equal(currentCapture(captured, url, new Date(start + 86_400_000)), false);
});
test("source safety adds freshness, binding and sticky-hold checks without manufacturing eligibility", async () => {
  process.env.DATABASE_URL ??= "postgresql://unused@localhost/unused";
  const { sourceTargetAllowed } = await import("./valo-source-state");
  const now = new Date("2026-11-15T10:00:00.000Z"),
    b = heldSourceBundle(now),
    h = b.sources[0]!.hash;
  assert.equal(evaluatePublication(b, now).decision, "hold");
  let held = false,
    bindings: Record<string, unknown>[] = [];
  const tx = { execute: async () => ({ rows: held ? [{ id: "held" }] : bindings }) };
  // The first query asks for impacts; return these separately from bindings.
  let reads = 0;
  const reader = {
    execute: async () => ({ rows: ++reads % 2 === 1 ? (held ? [{ id: "hold" }] : []) : bindings }),
  };
  const allowed = async () => {
    reads = 0;
    return sourceTargetAllowed(reader as never, "rule", "00000000-0000-4000-8000-000000000001", b, now);
  };
  assert.equal(await allowed(), false, "Unbound embedded evidence cannot authorize current use");
  bindings = [
    {
      bundle_source_id: b.sources[0]!.id,
      source_hash: h,
      url: b.sources[0]!.url,
      raw_hash: "raw",
      last_raw_hash: "raw",
      checked_at: new Date(+now - 1000),
      failure_code: null,
    },
  ];
  assert.equal(await allowed(), true, "Only the additional freshness guard passes; publication still holds");
  const two = structuredClone(b);
  two.sources.push({ ...two.sources[0]!, id: "second-passage", hash: digest("second retained passage") });
  bindings.push({ ...bindings[0], bundle_source_id: "second-passage", source_hash: two.sources[1]!.hash });
  reads = 0;
  assert.equal(
    await sourceTargetAllowed(reader as never, "rule", "00000000-0000-4000-8000-000000000001", two, now),
    true,
    "Distinct reviewed passage IDs can bind the same monitored URL without alias collapse",
  );
  bindings.splice(1);
  reads = 0;
  assert.equal(
    await sourceTargetAllowed(reader as never, "rule", "00000000-0000-4000-8000-000000000001", two, now),
    false,
  );
  for (const change of [
    { last_raw_hash: "changed" },
    { failure_code: "HTTP_FAILURE" },
    { checked_at: new Date(+now - 86400000) },
    { checked_at: new Date(+now + 1000) },
    { url: "https://example.test/other" },
    { source_hash: digest("other") },
  ]) {
    const original = { ...bindings[0] };
    Object.assign(bindings[0]!, change);
    assert.equal(await allowed(), false);
    bindings = [original];
  }
  held = true;
  assert.equal(await allowed(), false);
  held = false;
  const old = heldSourceBundle(new Date(+now - 30 * 86400000));
  assert.equal(
    await sourceTargetAllowed(tx as never, "rule", "00000000-0000-4000-8000-000000000001", old, now),
    false,
    "Monthly review is independent of a fresh fetch",
  );
  const operational = heldSourceBundle(new Date(+now - 89 * 86400000), false);
  assert.equal(
    await sourceTargetAllowed(
      { execute: async () => ({ rows: [] }) } as never,
      "content",
      "00000000-0000-4000-8000-000000000001",
      operational,
      now,
    ),
    true,
  );
  assert.equal(evaluatePublication(operational, now).decision, "hold");
});
test("staff inputs cannot supply publication, source URL, reviewer verdict or a role", async () => {
  process.env.DATABASE_URL ??= "postgresql://unused@localhost/unused";
  const { sourceControlInput } = await import("./valo-source-controls");
  const input = {
    action: "watch_source",
    sourceId: "S01",
    requestKey: "00000000-0000-4000-8000-000000000001",
    reason: "Controlled source monitoring request",
  };
  assert.equal(sourceControlInput.safeParse(input).success, true);
  for (const addition of [
    { url: "http://127.0.0.1" },
    { review: "pass" },
    { role: "system" },
    { published: true },
    { snapshotId: "forged" },
  ])
    assert.equal(sourceControlInput.safeParse({ ...input, ...addition }).success, false);
  assert.equal(sourceControlInput.safeParse({ ...input, action: "publish" }).success, false);
});
// docs/architecture/source-register.md, slice 2 (ADM-003): staff start watching only official sources the
// register has not retired.
test("staff may start watching the regulatory sources kept in the repository and those they added, except those the register retired", async () => {
  process.env.DATABASE_URL ??= "postgresql://unused@localhost/unused";
  const { watchableSources } = await import("./valo-source-controls");
  const { allSourceLeads } = await import("@workspace/valo-core");
  const regulatory = allSourceLeads.filter((lead) => lead.category === "regulatory").map((lead) => lead.id);
  assert.deepEqual(
    watchableSources({ retired: new Set(), added: [] }).map((lead) => lead.id),
    regulatory,
  );
  // The provider's terms and the quality documents are not sources of law.
  for (const id of ["S10", "S18", "SV-003"]) assert.ok(!regulatory.includes(id));
  // A source staff added is offered after the repository's, and a retired one is not.
  const offered = watchableSources({
    retired: new Set(["S04", "S10"]),
    added: [{ id: "REG-001", title: "Synthetic source staff added" }],
  }).map((lead) => lead.id);
  assert.deepEqual(offered, [...regulatory.filter((id) => id !== "S04"), "REG-001"]);
});
