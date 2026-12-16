import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { CustomerAIUsage } from "@workspace/api-client-react";
import { UsageCard } from "./ai-draft-shared";

// Decision 0021, slice 3 (AI-007): when the owner's daily drafting allowance is what stops the assistant
// today, the editor's usage says so in the allowance's own words, beside the manual editor's being open.
const usage = (allowanceNotice: string | null): CustomerAIUsage => ({
  enabled: false,
  workspaceUsed: 2,
  workspaceDailyLimit: 30,
  minuteLimit: 5,
  globalAvailable: true,
  manualFallbackAvailable: true,
  policyNotice: "Synthetic policy notice.",
  allowanceNotice,
});
const card = (data: CustomerAIUsage) =>
  renderToStaticMarkup(
    <UsageCard usage={{ isLoading: false, isError: false, error: null, data, refetch: () => undefined }} />,
  );

test("the editor's usage gives the daily allowance's reason when it stops the assistant, and nothing when it does not", () => {
  const usedUp =
    "Today's AI drafting allowance is used up. The independent manual editor remains available, and the assistant can be asked again after midnight UTC (1:00 in Lagos).";
  const shown = card(usage(usedUp));
  assert.match(shown, /data-testid="text-ai-allowance"/);
  assert.ok(shown.includes(usedUp.replace(/'/g, "&#x27;")), shown);
  assert.match(shown, /AI drafting unavailable/);
  assert.match(shown, /Manual drafting available/);
  const none = card(usage(null));
  assert.doesNotMatch(none, /text-ai-allowance/);
  assert.match(none, /AI drafting unavailable/);
});
