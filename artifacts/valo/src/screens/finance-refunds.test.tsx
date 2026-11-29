import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { FinanceRefundTerms } from "./finance-refunds";

// docs/architecture/live-payments.md, slice 2c (PAY-008): finance reads the policy refunds are asked for under. Where
// test payments are taken it is the test policy; in a launched production it is the version of Valo's refund policy
// in effect, or none yet, and the screen says nothing of a test.
test("finance reads the test policy where test payments are taken, and in a launched production the version of Valo's refund policy in effect, or that none is yet", () => {
  const testPolicy = "Synthetic test refund policy words.";
  const live = { version: "synthetic-refunds-1", words: "Synthetic refund policy words.\nIn two lines." };
  const tested = renderToStaticMarkup(<FinanceRefundTerms test testPolicy={testPolicy} live={null} />);
  assert.match(tested, /<p class="my-3 text-sm">Synthetic test refund policy words\.<\/p>/);
  assert.match(tested, /This development queue can include controlled scenario fixtures\./);
  assert.doesNotMatch(tested, /finance-refund-policy/);
  const inEffect = renderToStaticMarkup(
    <FinanceRefundTerms test={false} testPolicy={testPolicy} live={live} />,
  );
  assert.match(
    inEffect,
    /<h3 class="[^"]*" id="finance-refund-policy-heading">Valo&#x27;s refund policy in effect: version synthetic-refunds-1<\/h3>/,
  );
  // The words, in a box that scrolls with the keyboard, named by the heading.
  assert.match(
    inEffect,
    /<div class="[^"]*overflow-y-auto whitespace-pre-wrap[^"]*" tabindex="0" role="region" aria-labelledby="finance-refund-policy-heading" data-testid="finance-refund-policy">Synthetic refund policy words\.\nIn two lines\.<\/div>/,
  );
  assert.match(
    inEffect,
    /A live refund is approved only under a version of Valo&#x27;s refund policy that the owner recorded\./,
  );
  const none = renderToStaticMarkup(<FinanceRefundTerms test={false} testPolicy={testPolicy} live={null} />);
  assert.match(
    none,
    /data-testid="finance-refund-policy-none">No version of Valo&#x27;s refund policy is in effect, so customers cannot ask for a live refund here yet\.<\/p>/,
  );
  for (const shown of [inEffect, none]) {
    assert.doesNotMatch(shown, /\btest\b|development queue|Synthetic test refund policy/i);
    assert.match(shown, /Every decision requires an active finance role and fresh managed MFA\./);
  }
});
