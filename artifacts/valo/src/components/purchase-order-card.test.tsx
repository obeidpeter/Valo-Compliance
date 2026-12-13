import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { CommerceOrder, LiveRefundPolicy, OwnedCheckoutDownload } from "@workspace/api-client-react";
import { OwnedChoice } from "./purchase-owned-templates";
import { OrderCard } from "./purchase-order-card";

// docs/architecture/editions.md, slice 2 (delegated decision 3): a purchase whose edition was replaced
// carries to the template's new edition at no further charge, and the order says so.
const order: CommerceOrder = {
  id: "00000000-0000-4000-8000-00000000a101",
  reference: "ORD-SYNTH-1",
  title: "Synthetic premium template",
  amountKobo: 250000,
  currency: "NGN",
  status: "verified_success",
  createdAt: "2026-11-25T09:00:00.000Z",
  lastCheckedAt: "2026-11-25T09:00:00.000Z",
  licenceVersion: "synthetic-licence-v1",
  licenceText: "Synthetic licence text.",
  taxTreatment: "Synthetic tax treatment.",
  vat: null,
  contentVersionId: "00000000-0000-4000-8000-00000000a201",
  editions: [
    { contentVersionId: "00000000-0000-4000-8000-00000000a201", title: "Synthetic premium template" },
  ],
  carriesToLaterEditions: true,
  refundStatus: null,
  receiptReference: "RCT-SYNTH-1",
  refunds: [],
  refundableKobo: 250000,
  refundedKobo: 0,
  refundPolicy: "Synthetic refund policy.",
  disputeStatus: null,
};
const bought: OwnedCheckoutDownload = {
  offerId: "00000000-0000-4000-8000-00000000a301",
  edition: order.contentVersionId!,
  title: order.title,
  downloadPath: "/api/workspace/manual-premium-templates/00000000-0000-4000-8000-00000000a201/download",
};
const render = (
  download: OwnedCheckoutDownload | undefined,
  shown: CommerceOrder = order,
  test = true,
  livePolicy: LiveRefundPolicy | null = null,
  paymentsOpen = true,
) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <OrderCard
        order={shown}
        download={download}
        test={test}
        livePolicy={livePolicy}
        paymentsOpen={paymentsOpen}
        changed={async () => undefined}
      />
    </QueryClientProvider>,
  );

test("My Templates offers no link if a download leaves the site", () => {
  for (const downloadPath of ["https://example.invalid/test", "//example.invalid/test", "#test"]) {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OwnedChoice file={{ ...bought, downloadPath }} />
      </QueryClientProvider>,
    );
    assert.doesNotMatch(html, /href="(?:https:)?\/\/example\.invalid|href="#test"/);
    assert.match(html, /file link is unavailable/);
  }
});
test("a purchase whose edition was replaced downloads the new edition and says it comes at no further charge", () => {
  const carried = render({
    ...bought,
    downloadPath: "/api/workspace/manual-premium-templates/00000000-0000-4000-8000-00000000a202/download",
    carried: { boughtVersion: 1, version: 2 },
  });
  assert.match(carried, /You bought version 1\. Version 2 is yours at no\s+further charge/);
  assert.match(
    carried,
    /href="\/api\/workspace\/manual-premium-templates\/00000000-0000-4000-8000-00000000a202\/download"/,
  );
  assert.doesNotMatch(carried, /order-download-unavailable/);
  // The edition bought, still released, says nothing of a new one.
  assert.doesNotMatch(render(bought), /order-download-carried/);
  // With no edition to download, the order says so, and its receipt stays.
  assert.match(render(undefined), /This edition is no longer available to download/);
});

test("an order shows the access rule it recorded when it was made (ADM-006)", () => {
  assert.match(render(bought), /Later editions<\/dt><dd[^>]*>Included at no further charge</);
  // An order that covers only the edition bought says so; once that edition is replaced, its receipt stays.
  const only = { ...order, carriesToLaterEditions: false };
  assert.match(
    render(bought, only),
    /Later editions<\/dt><dd[^>]*>Not included: this order covers the edition bought, while it stays released</,
  );
  assert.match(render(undefined, only), /This edition is no longer available to download/);
});

// docs/architecture/live-payments.md, slice 2b: the VAT a price includes, on the order (PAY-009).
test("an order whose amount includes VAT shows the rate, the VAT and the amount without it, and one with none shows neither", () => {
  const taxed = render(bought, {
    ...order,
    vat: { basisPoints: 750, vatKobo: 17_442, withoutVatKobo: 232_558 },
  });
  assert.match(taxed, /VAT included at 7\.5%<\/dt><dd[^>]*>₦174\.42</);
  assert.match(taxed, /Amount without VAT<\/dt><dd[^>]*>₦2,325\.58</);
  const none = render(bought);
  assert.doesNotMatch(none, /order-vat|order-without-vat|VAT included/);
});

test("a bundle's order lists each template it grants, with each one's download while the purchase holds it (ADM-006)", () => {
  const first = "00000000-0000-4000-8000-00000000a211",
    second = "00000000-0000-4000-8000-00000000a212";
  const bundle: CommerceOrder = {
    ...order,
    title: "Synthetic starter bundle",
    contentVersionId: null,
    editions: [
      { contentVersionId: first, title: "Synthetic agreement" },
      { contentVersionId: second, title: "Synthetic policy" },
    ],
  };
  const files = (held: boolean) =>
    bundle.editions.map((edition) => ({
      ...edition,
      download:
        held || edition.contentVersionId === first
          ? {
              offerId: edition.contentVersionId,
              edition: edition.contentVersionId,
              title: edition.title,
              downloadPath:
                "/api/workspace/manual-premium-templates/" + edition.contentVersionId + "/download",
            }
          : undefined,
    }));
  const shown = (held: boolean, status: CommerceOrder["status"] = "verified_success") =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <OrderCard
          order={{ ...bundle, status }}
          download={undefined}
          bundleFiles={files(held)}
          test
          paymentsOpen
          changed={async () => undefined}
        />
      </QueryClientProvider>,
    );
  const both = shown(true);
  assert.match(both, /Templates in this bundle/);
  for (const edition of [first, second])
    assert.match(both, new RegExp(`href="/api/workspace/manual-premium-templates/${edition}/download"`));
  assert.match(both, /aria-label="Download Synthetic agreement"/);
  // A bundle's order names no single edition, and says nothing of one.
  assert.doesNotMatch(both, /Content version/);
  assert.doesNotMatch(both, /This edition is no longer available to download/);
  // A template the purchase no longer holds says so, while the other still downloads.
  const one = shown(false);
  assert.match(one, /Synthetic policy<\/span><span[^>]*>No longer available to download/);
  assert.match(one, new RegExp(`/api/workspace/manual-premium-templates/${first}/download`));
  // Before the payment is verified, nothing downloads.
  assert.doesNotMatch(shown(true, "pending"), /bundle-template-download/);
});

// docs/architecture/live-payments.md: a launched production's orders are live ones, and their card says nothing of a
// test; a live order's refund waits for Valo's own refund policy, and its card says where to go instead.
test("a live order's card says nothing of a test, and offers no refund form until Valo's refund policy is recorded", () => {
  const waiting = { ...order, refundPolicy: "Synthetic words for a refund that waits." };
  const tested = render(bought, waiting, true);
  const live = render(bought, waiting, false);
  assert.match(tested, /Test receipt \(PDF\)/);
  assert.match(tested, /This is Valo&#x27;s receipt for a test purchase\. It is not a live payment/);
  assert.match(tested, /Request refund review/);
  assert.match(tested, /I accept this test-only refund policy/);
  assert.doesNotMatch(tested, /order-refund-wait/);
  assert.doesNotMatch(live, /\btest\b/i);
  assert.match(live, /aria-label="Download receipt \(PDF\) for order ORD-SYNTH-1"/);
  assert.match(live, /<\/svg> Receipt \(PDF\)<\/a>/);
  assert.match(
    live,
    /This is Valo&#x27;s receipt for this purchase\. It is not a business invoice, a government receipt or an official tax invoice\./,
  );
  assert.doesNotMatch(live, /Request refund review|refund-amount-/);
  assert.match(live, /data-testid="order-refund-wait">Synthetic words for a refund that waits\.</);
  // An order not yet paid offers its checkout in its own mode's words.
  assert.match(
    render(undefined, { ...order, status: "created", receiptReference: null }, true),
    /Continue hosted test checkout/,
  );
  const unpaid = render(undefined, { ...order, status: "created", receiptReference: null }, false);
  assert.match(unpaid, /Continue to Paystack&#x27;s checkout/);
  assert.doesNotMatch(unpaid, /\btest\b/i);
});

// docs/architecture/live-payments.md, slice 3: while live payments are not on, a live order's card offers no payment
// page or status check. The same controls require a configured test merchant in development.
test("live and test orders show payment actions only when the matching mode is available", () => {
  const unpaid = { ...order, status: "pending" as const, receiptReference: null };
  const closed = render(undefined, unpaid, false, null, false);
  assert.doesNotMatch(closed, /Continue to Paystack&#x27;s checkout|Check payment status/);
  assert.match(
    closed,
    /data-testid="order-payments-closed">Payments are not open at the moment, so this order cannot be paid, or its payment checked, now\. It stays in your purchases\.</,
  );
  assert.doesNotMatch(closed, /\btest\b/i);
  // Once payments are on, both are offered and the sentence goes.
  const open = render(undefined, unpaid, false, null, true);
  assert.match(open, /Continue to Paystack&#x27;s checkout/);
  assert.match(open, /Check payment status/);
  assert.doesNotMatch(open, /order-payments-closed/);
  // A paid live order offers no status check while payments are not open, and says nothing of paying.
  const paid = render(bought, order, false, null, false);
  assert.doesNotMatch(paid, /Check payment status|order-payments-closed/);
  const noTestMerchant = render(undefined, unpaid, true, null, false);
  assert.match(noTestMerchant, /order-payments-closed/);
  assert.doesNotMatch(noTestMerchant, /Continue hosted test checkout|Check payment status/);
  const tested = render(undefined, unpaid, true, null, true);
  assert.match(tested, /Continue hosted test checkout/);
  assert.match(tested, /Check payment status/);
  assert.doesNotMatch(tested, /order-payments-closed/);
});

// docs/architecture/live-payments.md, slice 2c (PAY-008): once the owner records Valo's refund policy, a live order's
// refund is asked for under the version in effect: its card shows the version's words and asks for it to be accepted.
// A test order's card keeps the test policy, whatever version is in effect.
test("a live order's card asks for a refund under the version of Valo's refund policy in effect, with its words, and a test order's under the test policy", () => {
  const policy = { version: "synthetic-refunds-1", words: "Synthetic refund policy words.\nIn two lines." };
  const live = render(bought, order, false, policy);
  assert.doesNotMatch(live, /order-refund-wait/);
  assert.match(live, /Request refund review/);
  assert.match(
    live,
    /<h3 class="[^"]*" id="refund-policy-00000000-0000-4000-8000-00000000a101">Valo&#x27;s refund policy, version synthetic-refunds-1<\/h3>/,
  );
  // The words, in a box that scrolls with the keyboard, named by the heading.
  assert.match(
    live,
    /<div class="[^"]*overflow-y-auto whitespace-pre-wrap[^"]*" tabindex="0" role="region" aria-labelledby="refund-policy-00000000-0000-4000-8000-00000000a101" data-testid="order-refund-policy">Synthetic refund policy words\.\nIn two lines\.<\/div>/,
  );
  assert.match(live, /I accept Valo&#x27;s refund policy, version synthetic-refunds-1, for this request\./);
  assert.doesNotMatch(live, /\btest\b/i);
  const tested = render(bought, order, true, policy);
  assert.match(tested, /I accept this test-only refund policy for this request\./);
  assert.match(tested, /<p class="my-3 text-sm">Synthetic refund policy\.<\/p>/);
  assert.doesNotMatch(tested, /synthetic-refunds-1|order-refund-policy/);
});
