import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  getGetSourceControlsQueryKey,
  type RuleSourceCheck,
  type SourceControls,
} from "@workspace/api-client-react";
import { SourceSafetyControls } from "./source-safety-controls";
import { DailyRuleChecks } from "./daily-rule-checks";

// AI-009: "a feature kill switch". The system area's safety pauses give the drafting assistant a pause
// of its own, apart from all AI, so that staff can stop customers' drafts while the AI review of content
// goes on (docs/architecture/drafting-pause.md).
const controls: SourceControls = {
  area: "system",
  page: 1,
  hasMore: false,
  notice: "Safety holds apply immediately.",
  versions: [],
  sources: [],
  review: [],
  sourceChoices: [],
  services: [
    { key: "all_ai", enabled: true, reason: "", updatedAt: "2026-11-28T09:00:00.000Z" },
    {
      key: "customer_ai",
      enabled: false,
      reason: "Synthetic pause of the drafting assistant alone.",
      updatedAt: "2026-11-28T10:00:00.000Z",
    },
  ],
};

/** The selected area as the browser first draws it, from the controls already in the query cache. */
function render(data: SourceControls) {
  const client = new QueryClient();
  client.setQueryData(getGetSourceControlsQueryKey({ area: data.area, page: 1 }), data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SourceSafetyControls area={data.area} />
    </QueryClientProvider>,
  );
}

/** One service's card, from its own mark to the next card's. */
function card(html: string, service: string) {
  const start = html.indexOf(`data-testid="service-${service}"`);
  assert.ok(start > 0, `the ${service} card is shown`);
  const next = html.indexOf('data-testid="service-', start + 1);
  return html.slice(start, next < 0 ? undefined : next);
}

test("the system area pauses the drafting assistant apart from all AI: each service has its own card, says what its pause stops, and names itself on its button", () => {
  const html = render(controls);
  const order = ["ai", "drafting", "checkout", "messages"].map((s) => html.indexOf(`service-${s}"`));
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
    "all AI, the drafting assistant, checkout, messages",
  );
  const drafting = card(html, "drafting");
  assert.ok(drafting.includes("The drafting assistant"), drafting);
  assert.ok(drafting.includes("Safety pause on"), drafting);
  assert.ok(drafting.includes("stops new drafts from the drafting assistant alone"), drafting);
  assert.ok(drafting.includes("AI review goes on"), drafting);
  assert.ok(drafting.includes("Remove the pause on the drafting assistant"), drafting);
  const ai = card(html, "ai");
  assert.ok(ai.includes("All AI"), ai);
  assert.ok(ai.includes("Safety pause off"), ai);
  assert.ok(ai.includes("the drafting assistant and the AI review of content"), ai);
  assert.ok(ai.includes("Pause all AI"), ai);
  assert.ok(card(html, "checkout").includes("Pause new checkout"));
  assert.ok(card(html, "messages").includes("Pause sending messages"));
  // No two buttons read alike, so each says which pause it changes.
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]);
  assert.equal(new Set(buttons).size, buttons.length, buttons.join(" | "));
});

const matched: RuleSourceCheck = {
  ruleId: "synthetic",
  version: 1,
  title: "Information to give a customer",
  sourceId: "S04",
  registeredUrl: "https://ndpc.gov.ng/example.pdf",
  verifiedUrl: "https://www.ncc.gov.ng/media/1084/view",
  via: "ncc",
  verifiedAt: "2026-12-16T14:49:21Z",
  nextCheckAt: "2026-12-17T14:19:21Z",
  reviewBy: "2027-01-13T19:00:00Z",
  state: "current",
};

test("Content sees the daily rule once, both official links and Lagos times, apart from other watches", () => {
  const data = { ...controls, dailyRuleChecks: [matched] };
  assert.doesNotMatch(render(data), /daily-rule-checks|Information to give a customer/);
  const watch = {
    sourceId: "S04",
    url: matched.registeredUrl,
    risk: "high",
    checkedAt: matched.verifiedAt,
    failureCode: null,
    nextCheckAt: "2026-12-17T14:49:21Z",
    stoppedAt: null,
  };
  const html = render({
    ...data,
    area: "content",
    sources: [
      watch,
      { ...watch, sourceId: "Other", url: "https://example.test/other", nextCheckAt: "2026-12-17T15:00:00Z" },
    ],
  });
  assert.match(html, /Information to give a customer/);
  assert.equal(html.split("S04 · Version 1").length, 2);
  assert.match(html, /1 of 1 current/);
  assert.match(html, /Last match/);
  assert.doesNotMatch(html, /Earlier match|This match was from an earlier check/);
  assert.match(html, /Other daily source checks/);
  assert.match(html, /17 Dec 2026, 16:00/);
  assert.match(html, /https:\/\/example\.test\/other/);
  assert.match(html, /refused access \(403\)/);
  assert.ok(html.includes(matched.registeredUrl) && html.includes(matched.verifiedUrl!));
  for (const time of ["16 Dec 2026, 15:49", "17 Dec 2026, 15:19", "13 Jan 2027, 20:00"])
    assert.ok(html.includes(time));
  assert.doesNotMatch(html, /17 Dec 2026, 15:49|Refresh status/);
  assert.doesNotMatch(render({ ...data, area: "content", sources: [watch] }), /Other daily source checks/);
});

test("a backup receipt checks both links independently and never renders embedded credentials", () => {
  for (const unsafe of [
    "http://example.test/file",
    "https://private@example.test/file",
    "data:text/plain,file",
  ]) {
    for (const field of ["verifiedUrl", "registeredUrl"] as const) {
      const check = { ...matched, [field]: unsafe };
      const html = renderToStaticMarkup(<DailyRuleChecks checks={[check]} updatedAt={0} />);
      assert.doesNotMatch(html, /example\.test|data:text|private@/);
      assert.deepEqual(
        [...html.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map((m) => m[1]),
        [field === "verifiedUrl" ? matched.registeredUrl : matched.verifiedUrl],
      );
      assert.match(html, /rel="noopener noreferrer"/);
      if (field === "verifiedUrl") assert.match(html, /NCC copy \(link unavailable\)/);
      else assert.match(html, /The registered source refused access \(403\)/);
    }
  }
});

test("a failed or retrying check distinguishes an earlier NCC match from the latest attempt", () => {
  for (const state of ["changed", "unavailable", "retrying"] as const) {
    const check = { ...matched, state, nextCheckAt: state === "retrying" ? matched.nextCheckAt : null };
    const html = renderToStaticMarkup(<DailyRuleChecks checks={[check]} updatedAt={0} />);
    assert.match(html, /Earlier match/);
    assert.match(html, /16 Dec 2026, 15:49/);
    assert.match(html, /This match was from an earlier check/);
    assert.match(html, /refused access \(403\)/);
    assert.ok(html.includes(matched.registeredUrl) && html.includes(matched.verifiedUrl!));
    assert.match(html, state === "retrying" ? /Retry due/ : /Needs review/);
    assert.doesNotMatch(html, /Last match|1 of 1 current/);
  }
});

test("an overdue check can catch up without claiming a scheduled time or a stopped watch", () => {
  const check = { ...matched, state: "overdue" as const, nextCheckAt: null };
  const html = renderToStaticMarkup(<DailyRuleChecks checks={[check]} updatedAt={0} />);
  assert.match(html, /Overdue/);
  assert.match(html, /Awaiting confirmation/);
  assert.doesNotMatch(html, /Not scheduled|17 Dec 2026, 15:19/);
  const later = renderToStaticMarkup(
    <DailyRuleChecks checks={[{ ...matched, state: "overdue" }]} updatedAt={0} />,
  );
  assert.match(later, /17 Dec 2026, 15:19/);
  assert.doesNotMatch(later, /Awaiting confirmation/);
});

test("a hold explains the next step without scheduling a check or accepting unsafe links", () => {
  const changed: RuleSourceCheck = {
    ...matched,
    state: "changed",
    via: "unknown",
    verifiedAt: null,
    nextCheckAt: null,
    verifiedUrl: "javascript:alert(1)",
    registeredUrl: "//example.test/file",
  };
  const html = renderToStaticMarkup(<DailyRuleChecks checks={[changed]} updatedAt={0} />);
  assert.match(html, /Needs review/);
  assert.match(html, /The file changed/);
  assert.match(html, /No confirmed match/);
  assert.match(html, /Not scheduled/);
  assert.doesNotMatch(html, /href=|403|Refresh status|Current/);
  assert.match(html, /0 of 1 current/);
  assert.match(html, /aria-expanded="false"/);
  assert.equal(html.match(/<button\b/g)?.length, 1, "only the phone detail toggle is available");
  assert.match(html, /Times and source/);
  assert.equal(renderToStaticMarkup(<DailyRuleChecks checks={[]} updatedAt={0} />), "");
});
