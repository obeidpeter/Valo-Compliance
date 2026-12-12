import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getGetSourceControlsQueryKey, type SourceControls } from "@workspace/api-client-react";
import { SourceSafetyControls } from "./source-safety-controls";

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

/** The system area as the browser first draws it, from the controls already in the query cache. */
function render(data: SourceControls) {
  const client = new QueryClient();
  client.setQueryData(getGetSourceControlsQueryKey({ area: "system", page: 1 }), data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SourceSafetyControls area="system" />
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
