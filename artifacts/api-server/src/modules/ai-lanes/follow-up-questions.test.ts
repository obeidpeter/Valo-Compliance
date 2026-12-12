import assert from "node:assert/strict";
import { test } from "node:test";
import { CUSTOMER_MISSING_FIELDS } from "./valo-customer-ai-domain";

// AI-001: every answer a draft request can still need (CUSTOMER_MISSING_FIELDS, which types what
// missingCustomerFields returns) has a plain question on the site, and the site asks no other.
test("every answer the drafting assistant can ask for has a question on the site, and the site has no other", async () => {
  const web = (await import(
    new URL("../../../../valo/src/lib/draft-follow-up.ts", import.meta.url).href
  )) as {
    FOLLOW_UP: Record<string, { question: string; target: string }>;
  };
  assert.deepEqual(Object.keys(web.FOLLOW_UP).sort(), [...CUSTOMER_MISSING_FIELDS].sort());
});
