import test from "node:test";
import assert from "node:assert/strict";
import {
  accessReplyMessage,
  lagosDate,
  lagosTime,
  naira,
  noticesMessage,
  receiptMessage,
  refundMessage,
  supportDigestMessage,
} from "./message-text";
import { accessRepliesAllowed, lagosDay, SUPPORT_DIGEST_HOUR, supportDigestDay } from "./message-policy";
import { sellerLine } from "../../platform/business-details";
import {
  configuredMessageSender,
  senderSendsEmail,
  standInSender,
  type OutgoingMessage,
} from "./message-sender";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  MESSAGE_ATTEMPT_LIMIT,
  MESSAGE_KINDS,
  NOTICES_MESSAGE_DAYS_BACK,
  NOTICES_MESSAGE_HOUR,
  NOTICES_NAMED,
  messageRetryAt,
  noticesOpenDay,
} from "./message-policy";

const outgoing = (key: string, signal = new AbortController().signal): OutgoingMessage => ({
  messageId: "00000000-0000-4000-8000-000000000001",
  idempotencyKey: key,
  kind: "purchase_receipt",
  recipient: { identityId: "synthetic-message-recipient" },
  subject: "Synthetic subject",
  text: "Synthetic text",
  signal,
});

test("a message writes amounts in naira and times on a Lagos clock, as the screens do (WRK-003, PAY-009)", () => {
  assert.equal(naira(150000), "₦1,500.00");
  assert.equal(naira(12345), "₦123.45");
  assert.equal(naira(5), "₦0.05");
  assert.equal(naira(123456789012), "₦1,234,567,890.12");
  for (const bad of [-1, 1.5, Number.NaN]) assert.throws(() => naira(bad), /MESSAGE_AMOUNT_INVALID/);
  // 08:00 UTC is 09:00 in Lagos, which keeps no summer time; late on 31 December UTC is already 1 January.
  assert.equal(lagosTime(new Date("2026-11-18T08:00:00Z")), "18 Nov 2026, 09:00");
  assert.equal(lagosTime(new Date("2026-12-31T23:30:00Z")), "1 Jan 2027, 00:30");
});

test("a receipt message names the order and what it is not, links to the purchases page and has no unsubscribe link (PAY-009, WRK-004)", () => {
  const order = {
    reference: "valo-test-synthetic-order",
    title: "Synthetic premium template",
    amountKobo: 250000,
    recordedAt: new Date("2026-11-18T08:00:00Z"),
    testMode: true,
    seller: null,
  };
  const message = receiptMessage(order, "https://valo.example.test");
  assert.equal(message.subject, "Your Valo receipt for order valo-test-synthetic-order");
  for (const words of [
    "Order: valo-test-synthetic-order",
    "Bought: Synthetic premium template",
    "Amount: ₦2,500.00",
    "Recorded: 18 Nov 2026, 09:00 (Lagos time)",
    "Your receipt is on your purchases page: https://valo.example.test/workspace/purchases",
    "It is not a business invoice, a government receipt or an official tax invoice.",
    "no real money was taken",
    "You receive this message because you made this purchase.",
    "so it has no unsubscribe link",
  ])
    assert.ok(message.text.includes(words), words);
  // Without a configured address it says where to look instead of linking anywhere.
  const unlinked = receiptMessage({ ...order, testMode: false }, null);
  assert.ok(
    unlinked.text.includes("Your receipt is on your purchases page: open Valo and choose Purchases."),
  );
  assert.ok(!unlinked.text.includes("http"));
  assert.ok(!unlinked.text.includes("test mode"));
  // A message holds no address and never says it was delivered.
  for (const text of [message.text, unlinked.text]) {
    assert.ok(!text.includes("@"));
    assert.doesNotMatch(text, /deliver/i);
  }
});

// docs/architecture/live-payments.md, slice 2a: a receipt and its message name the same seller.
test("with Valo's business details, a receipt message names its seller as the receipt does, and without them names none (PAY-009)", () => {
  const order = {
    reference: "valo-synthetic-order",
    title: "Synthetic premium template",
    amountKobo: 250000,
    recordedAt: new Date("2026-11-18T08:00:00Z"),
    testMode: false,
  };
  // A message names its seller as the receipt does, but for the contact: it holds no address of any kind.
  const seller = sellerLine(
    {
      name: "Synthetic Receipts Ltd",
      registration: "RC 0000000 (synthetic)",
      address: "1 Synthetic Way, Lagos (synthetic)",
      contact: "receipts@valo.example.test",
    },
    false,
  );
  assert.equal(
    seller,
    "Sold by Synthetic Receipts Ltd, registered number RC 0000000 (synthetic), 1 Synthetic Way, Lagos (synthetic).",
  );
  const named = receiptMessage({ ...order, seller }, null).text.split("\n");
  // The seller follows the order's own lines, and the receipt still says what it is not.
  assert.equal(named[named.indexOf("Recorded: 18 Nov 2026, 09:00 (Lagos time)") + 1], seller);
  assert.ok(
    named.includes(
      "This is Valo's receipt for your purchase. It is not a business invoice, a government receipt or an official tax invoice.",
    ),
  );
  assert.ok(!receiptMessage({ ...order, seller: null }, null).text.includes("Sold by"));
  // It holds no address of any kind, with its seller or without.
  assert.ok(!named.join("\n").includes("@"));
});

test("a refund message says a processed refund is not yet the bank's credit, and an unconfirmed amount is not guessed (PAY-008)", () => {
  const refund = {
    orderReference: "valo-test-synthetic-order",
    refundReference: "valo-refund-synthetic",
    amountKobo: 100000,
    processedAt: new Date("2026-11-19T10:15:00Z"),
    testMode: true,
  };
  const message = refundMessage(refund, "https://valo.example.test");
  assert.equal(message.subject, "Your Valo refund on order valo-test-synthetic-order was processed");
  for (const words of [
    "The payment provider has confirmed a refund on your order.",
    "Refund: valo-refund-synthetic",
    "Amount: ₦1,000.00",
    "Processed: 19 Nov 2026, 11:15 (Lagos time)",
    "A processed refund is not yet confirmation that your bank has credited your account.",
    "no real money moved",
    "so it has no unsubscribe link",
  ])
    assert.ok(message.text.includes(words), words);
  assert.ok(
    refundMessage({ ...refund, amountKobo: null }, null).text.includes(
      "Amount: not confirmed by the provider",
    ),
  );
});

/** A day's notices as the message is given them: synthetic titles, in Valo's own words. */
const dayOfNotices = {
  day: "2026-11-18",
  rules: [
    { title: "Synthetic rule: file the annual return", kind: "withdrawn" as const },
    { title: "Synthetic rule: register for tax", kind: "replaced" as const },
  ],
  moreRules: 0,
  templates: [{ title: "Synthetic template: employment contract" }],
  moreTemplates: 0,
  corrections: 3,
};

test("a notices message names the day, each changed requirement and withdrawn template, and how many saved items to review, and links to the workspace page (EDP-011, WRK-004)", () => {
  const message = noticesMessage(dayOfNotices, "https://valo.example.test");
  assert.equal(message.subject, "Changes on 18 Nov 2026 that affect your Valo workspace");
  assert.equal(
    message.text,
    [
      "On 18 Nov 2026 Valo recorded changes that affect what you saved, made or bought in your workspace.",
      "",
      "Requirements Valo checks:",
      "- Withdrawn: Synthetic rule: file the annual return",
      "- Replaced by a later version: Synthetic rule: register for tax",
      "",
      "Templates:",
      "- Withdrawn: Synthetic template: employment contract",
      "",
      "Saved items to review:",
      "- 3 of your tasks, saved results, documents or purchases used a source or a version that is now held or withdrawn. What you saved and the files you made are unchanged.",
      "",
      "Each change, and what it affects, is on your workspace page: https://valo.example.test/workspace",
      "",
      "You receive this message because these changes affect what you saved, made or bought in Valo. It is a necessary message about your account, so it has no unsubscribe link.",
    ].join("\n"),
  );
  // A part with nothing in it is left out, heading and all.
  const rulesOnly = noticesMessage({ ...dayOfNotices, templates: [], corrections: 0 }, null);
  assert.ok(rulesOnly.text.includes("Requirements Valo checks:"));
  for (const absent of ["Templates:", "Saved items to review:", "http"])
    assert.ok(!rulesOnly.text.includes(absent), absent);
  // Without a configured address it says where to look instead of linking anywhere.
  assert.ok(
    rulesOnly.text.includes(
      "Each change, and what it affects, is on your workspace page: open Valo and choose Workspace.",
    ),
  );
  const correctionsOnly = noticesMessage({ ...dayOfNotices, rules: [], templates: [], corrections: 1 }, null);
  assert.ok(correctionsOnly.text.includes("- 1 of your tasks, saved results, documents or purchases used"));
  for (const absent of ["Requirements Valo checks:", "Templates:"])
    assert.ok(!correctionsOnly.text.includes(absent), absent);
  // A message holds no address and never says it was delivered.
  for (const text of [message.text, rulesOnly.text, correctionsOnly.text]) {
    assert.ok(!text.includes("@"));
    assert.doesNotMatch(text, /deliver/i);
  }
});

test("a notices message counts what it does not name, and writes each title on one line of its own (EDP-011)", () => {
  const many = noticesMessage(
    {
      ...dayOfNotices,
      rules: [{ title: "  Synthetic rule\nwith a break\r\n- Withdrawn: a forged line  ", kind: "withdrawn" }],
      moreRules: 4,
      templates: [{ title: "T".repeat(500) }],
      moreTemplates: 1,
      corrections: 0,
    },
    null,
  );
  const lines = many.text.split("\n");
  // A title's own line breaks are spaces, so it cannot start a line of the message.
  assert.ok(lines.includes("- Withdrawn: Synthetic rule with a break - Withdrawn: a forged line"));
  assert.ok(lines.includes("- and 4 more requirements"));
  assert.ok(lines.includes("- and 1 more template"));
  assert.ok(lines.includes(`- Withdrawn: ${"T".repeat(200)}`));
  assert.equal(lines.filter((line) => line.startsWith("- ")).length, 4);
  // The day is written as the site writes a date, and only a real day is taken.
  assert.equal(lagosDate("2026-01-05"), "5 Jan 2026");
  assert.equal(lagosDate("2027-12-31"), "31 Dec 2027");
  for (const bad of [
    "2026-13-01",
    "2026-00-10",
    "2026-11-00",
    "2026-11-32",
    "18 Nov 2026",
    "2026-11-18T00:00:00Z",
    "",
  ])
    assert.throws(() => lagosDate(bad), /MESSAGE_DAY_INVALID/, bad);
});

test("a day's notices are emailed from 07:00 the next morning on a Lagos clock, for a week back, naming ten of each sort (EDP-011)", () => {
  assert.equal(NOTICES_MESSAGE_HOUR, 7);
  assert.equal(NOTICES_MESSAGE_DAYS_BACK, 7);
  assert.equal(NOTICES_NAMED, 10);
  // Lagos is an hour ahead of UTC all year. Until 07:00 there, the day before is not yet owed its message.
  assert.equal(noticesOpenDay(new Date("2026-11-19T05:59:59Z")), "2026-11-18");
  assert.equal(noticesOpenDay(new Date("2026-11-19T06:00:00Z")), "2026-11-19");
  assert.equal(noticesOpenDay(new Date("2026-11-19T22:59:59Z")), "2026-11-19");
  // Midnight in Lagos, and the turn of a year: still the old day until its morning.
  assert.equal(noticesOpenDay(new Date("2026-12-31T23:30:00Z")), "2026-12-31");
  assert.equal(noticesOpenDay(new Date("2027-01-01T05:59:59Z")), "2026-12-31");
  assert.equal(noticesOpenDay(new Date("2027-01-01T06:00:00Z")), "2027-01-01");
});

test("each kind of message is necessary, and a message is offered five times at most, with a growing wait (WRK-003)", () => {
  assert.deepEqual(MESSAGE_KINDS, {
    purchase_receipt: "necessary",
    refund_processed: "necessary",
    notices_digest: "necessary",
  });
  assert.equal(MESSAGE_ATTEMPT_LIMIT, 5);
  const now = new Date("2026-11-18T08:00:00Z");
  assert.deepEqual(
    [1, 2, 3, 4].map((attempt) => (+messageRetryAt(attempt, now)! - +now) / 60000),
    [1, 2, 4, 8],
  );
  assert.equal(messageRetryAt(5, now), null);
  for (const bad of [0, -1, 1.5]) assert.throws(() => messageRetryAt(bad, now), /INVALID_MESSAGE_ATTEMPT/);
});

test("the stand-in sends nothing, gives one reference to each idempotency key and keeps messages only when asked (WRK-003)", async () => {
  const keeping = standInSender({ keep: true });
  assert.equal(keeping.name, "stand-in");
  const first = await keeping.send(outgoing("key-one")),
    again = await keeping.send(outgoing("key-one")),
    other = await keeping.send(outgoing("key-two"));
  assert.match(first.providerMessageId, /^stand-in-[0-9a-f-]{36}$/);
  assert.equal(again.providerMessageId, first.providerMessageId);
  assert.notEqual(other.providerMessageId, first.providerMessageId);
  assert.equal(keeping.kept.length, 3);
  assert.ok(!("signal" in keeping.kept[0]!));
  assert.deepEqual(keeping.kept[0]!.recipient, { identityId: "synthetic-message-recipient" });
  const silent = standInSender();
  await silent.send(outgoing("key-three"));
  assert.equal(silent.kept.length, 0);
  // An aborted attempt and a refusing stand-in take nothing.
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(silent.send(outgoing("key-four", aborted.signal)));
  await assert.rejects(
    standInSender({ refuse: () => true }).send(outgoing("key-five")),
    /MESSAGE_STAND_IN_REFUSED/,
  );
});

test("the worker's sender is the stand-in only when its setting says so, and never in production (WRK-003)", () => {
  assert.equal(configuredMessageSender({ NODE_ENV: "development" }), null);
  assert.equal(configuredMessageSender({ NODE_ENV: "development", VALO_MESSAGE_SENDER: "" }), null);
  assert.equal(
    configuredMessageSender({ NODE_ENV: "development", VALO_MESSAGE_SENDER: "stand-in" })?.name,
    "stand-in",
  );
  assert.throws(
    () => configuredMessageSender({ NODE_ENV: "production", VALO_MESSAGE_SENDER: "stand-in" }),
    /MessageSenderStandInInProduction: VALO_MESSAGE_SENDER/,
  );
  // Staging hands its messages to the stand-in as development does (docs/architecture/launch-profiles.md,
  // slice 2b); production by its name, and settings that name no profile, never.
  assert.equal(
    configuredMessageSender({
      NODE_ENV: "production",
      VALO_ENVIRONMENT: "staging",
      VALO_MESSAGE_SENDER: "stand-in",
    })?.name,
    "stand-in",
  );
  for (const env of [{ NODE_ENV: "production", VALO_ENVIRONMENT: "production" }, { NODE_ENV: "test" }])
    assert.throws(
      () => configuredMessageSender({ ...env, VALO_MESSAGE_SENDER: "stand-in" }),
      /MessageSenderStandInInProduction: VALO_MESSAGE_SENDER/,
      JSON.stringify(env),
    );
  for (const value of ["resend", "Stand-in", " stand-in", "stand-in "])
    assert.throws(
      () => configuredMessageSender({ NODE_ENV: "development", VALO_MESSAGE_SENDER: value }),
      /MessageSenderSettingInvalid: VALO_MESSAGE_SENDER/,
    );
});

test("a reply to someone who could not sign in holds the staff's words as they wrote them, then says it answers a request to an address nobody checked, and holds nothing from any account (SRV-002, IAM-001)", () => {
  const reference = "VALO-ACCESS-00000000-0000-4000-8000-000000000001";
  const body = "  Please try the sign-in page again.\n\nIts link lasts an hour.  ";
  const reply = accessReplyMessage({ reference, body }, "https://valo.example");
  assert.equal(reply.subject, `A reply from Valo support (${reference})`);
  assert.ok(reply.text.startsWith("Please try the sign-in page again.\n\nIts link lasts an hour.\n\n---\n"));
  assert.match(
    reply.text,
    /reply from Valo's support staff to the request you sent from Valo's site, reference VALO-ACCESS-/,
  );
  assert.match(reply.text, /Valo has not checked that this email address belongs to you or to any account/);
  assert.match(reply.text, /nothing about any account was changed/);
  assert.match(reply.text, /To write to Valo again, use the contact page: https:\/\/valo\.example\/contact/);
  assert.match(reply.text, /it has no unsubscribe link/);
  assert.doesNotMatch(reply.text, /delivered|workspace|password/i);
  // Without the site's address it says how to find the page.
  assert.match(
    accessReplyMessage({ reference, body }, null).text,
    /use the contact page: open Valo and choose Contact\./,
  );
  // A reference of another kind, or no words, is refused.
  assert.throws(() => accessReplyMessage({ reference: "VALO-ABC", body }, null), /MESSAGE_REFERENCE_INVALID/);
  assert.throws(() => accessReplyMessage({ reference, body: " \n " }, null), /MESSAGE_BODY_EMPTY/);
});

test("support may email a reply to someone who could not sign in only while the owner's switch says so, and the person is told one may come only once a sender sends real email (SRV-002)", () => {
  assert.equal(accessRepliesAllowed({}), false);
  for (const value of ["", "on", "true", "yes", "Allowed", " allowed", "allowed "])
    assert.equal(accessRepliesAllowed({ VALO_ACCESS_REPLIES: value }), false, value);
  assert.equal(accessRepliesAllowed({ VALO_ACCESS_REPLIES: "allowed" }), true);
  // The stand-in sends nothing, and neither does a setting the worker refuses, such as `resend` without its
  // key and sender address. resend-sender.test.ts holds the configured Resend sender to sending real email.
  for (const env of [
    { NODE_ENV: "development" },
    { NODE_ENV: "development", VALO_MESSAGE_SENDER: "stand-in" },
    { NODE_ENV: "development", VALO_MESSAGE_SENDER: "resend" },
    { NODE_ENV: "production", VALO_MESSAGE_SENDER: "stand-in" },
  ])
    assert.equal(senderSendsEmail(env), false, JSON.stringify(env));
});

test("the daily message to support staff counts what waits as the staff alerts do, names no customer, and is never composed when nothing waits (SRV-002)", () => {
  const digest = supportDigestMessage(
    { day: "2026-11-30", untaken: 2, overdue: 1, overdueHours: 48 },
    "https://valo.example",
  );
  assert.equal(digest.subject, "Enquiries waiting for Valo support on 30 Nov 2026");
  assert.equal(
    digest.text.split("\n").slice(0, 3).join("\n"),
    [
      "On 30 Nov 2026, enquiries are waiting for Valo's support staff:",
      "- not yet taken by anyone: 2",
      "- waiting on Valo for more than 48 hours: 1",
    ].join("\n"),
  );
  assert.match(digest.text, /They are under Support on the staff page: https:\/\/valo\.example\/staff/);
  assert.match(digest.text, /because you are a member of Valo's support staff/);
  assert.match(digest.text, /names no one who sent them/);
  assert.match(digest.text, /stops when your support role ends, so it has no unsubscribe link/);
  assert.doesNotMatch(digest.text, /delivered|workspace|@/i);
  // A count of none is said as such, and without the site's address it says how to find the page.
  const quiet = supportDigestMessage({ day: "2026-11-30", untaken: 0, overdue: 3, overdueHours: 48 }, null);
  assert.match(quiet.text, /- not yet taken by anyone: 0\n/);
  assert.match(quiet.text, /on the staff page: open Valo, choose Staff, then Support\./);
  // Nothing waiting is never a message, and a count or a day that is not one is refused.
  assert.throws(
    () => supportDigestMessage({ day: "2026-11-30", untaken: 0, overdue: 0, overdueHours: 48 }, null),
    /MESSAGE_NOTHING_WAITS/,
  );
  for (const counts of [
    { untaken: -1, overdue: 1, overdueHours: 48 },
    { untaken: 1.5, overdue: 1, overdueHours: 48 },
    { untaken: 1, overdue: Number.NaN, overdueHours: 48 },
    { untaken: 1, overdue: 1, overdueHours: 0 },
  ])
    assert.throws(
      () => supportDigestMessage({ day: "2026-11-30", ...counts }, null),
      /MESSAGE_COUNT_INVALID/,
      JSON.stringify(counts),
    );
  assert.throws(
    () => supportDigestMessage({ day: "30/11/2026", untaken: 1, overdue: 0, overdueHours: 48 }, null),
    /MESSAGE_DAY_INVALID/,
  );
});

test("the daily message to support staff is owed from 08:00 on a Lagos clock until that day ends (SRV-002)", () => {
  assert.equal(SUPPORT_DIGEST_HOUR, 8);
  // Lagos is an hour ahead of UTC all year.
  assert.equal(supportDigestDay(new Date("2026-11-30T06:59:59Z")), null);
  assert.equal(supportDigestDay(new Date("2026-11-30T07:00:00Z")), "2026-11-30");
  assert.equal(supportDigestDay(new Date("2026-11-30T22:59:59Z")), "2026-11-30");
  assert.equal(supportDigestDay(new Date("2026-11-30T23:00:00Z")), null);
  assert.equal(lagosDay(new Date("2026-11-30T23:00:00Z")), "2026-12-01");
  assert.equal(supportDigestDay(new Date("2026-12-01T07:00:00Z")), "2026-12-01");
  // A year's turn and a month's end are days like any other.
  assert.equal(supportDigestDay(new Date("2026-12-31T23:30:00Z")), null);
  assert.equal(supportDigestDay(new Date("2027-01-01T12:00:00Z")), "2027-01-01");
  assert.equal(supportDigestDay(new Date("2027-02-28T23:30:00Z")), null);
});

test("the design note shows the owner each message's words as the code composes them (WRK-003)", () => {
  const page = readFileSync(
    fileURLToPath(new URL("../../../../../docs/architecture/messages.md", import.meta.url)),
    "utf8",
  );
  const origin = "https://valo.example";
  const shown = [
    receiptMessage(
      {
        reference: "valo-example-order",
        title: "Employment contract pack",
        amountKobo: 1500000,
        recordedAt: new Date("2026-11-18T08:00:00Z"),
        testMode: true,
        seller: null,
      },
      origin,
    ),
    refundMessage(
      {
        orderReference: "valo-example-order",
        refundReference: "valo-example-refund",
        amountKobo: 1500000,
        processedAt: new Date("2026-11-20T13:30:00Z"),
        testMode: true,
      },
      origin,
    ),
    noticesMessage(
      {
        day: "2026-11-18",
        rules: [
          { title: "File the company's annual return", kind: "replaced" },
          { title: "Register a food product", kind: "withdrawn" },
        ],
        moreRules: 0,
        templates: [{ title: "Employment contract pack" }],
        moreTemplates: 0,
        corrections: 2,
      },
      origin,
    ),
    accessReplyMessage(
      {
        reference: "VALO-ACCESS-00000000-0000-4000-8000-000000000001",
        body: "Thank you for writing. Please open the sign-in page again and ask for a new sign-in link: it lasts an hour.",
      },
      origin,
    ),
    supportDigestMessage({ day: "2026-11-30", untaken: 2, overdue: 1, overdueHours: 48 }, origin),
  ];
  for (const message of shown) {
    assert.ok(
      page.includes("```text\nSubject: " + message.subject + "\n\n" + message.text + "\n```"),
      message.subject,
    );
    assert.ok(message.html && message.html.includes("<!doctype html>"), `HTML body for ${message.subject}`);
    assert.ok(!message.html.includes("@"), `HTML body omits raw email addresses for ${message.subject}`);
  }
});

test("UUID order receipt and refund emails use compact mobile-safe subjects, deep-link to the order, and include VAT and bundle templates", () => {
  const orderId = "12345678-1234-4123-8123-1234567890ab";
  const receipt = receiptMessage(
    {
      orderId,
      reference: `valo-${orderId}`,
      title: "Hiring Starter Bundle",
      amountKobo: 1500000,
      vat: { basisPoints: 750, vatKobo: 104651, withoutVatKobo: 1395349 },
      licenceVersion: "live-v1",
      editions: ["Offer Letter", "Employment Contract"],
      recordedAt: new Date("2026-11-18T08:00:00Z"),
      testMode: false,
      seller: null,
    },
    "https://valo.example",
  );
  assert.equal(receipt.subject, "Your Valo receipt (VALO-12345678)");
  assert.ok(receipt.text.includes("VAT included (7.5%): ₦1,046.51"));
  assert.ok(receipt.text.includes("Included templates: Offer Letter, Employment Contract"));
  assert.ok(receipt.text.includes(`/workspace/purchases#order-${orderId}`));
  assert.ok(receipt.html?.includes("Offer Letter") && receipt.html?.includes(`#order-${orderId}`));
  const refund = refundMessage(
    {
      orderId,
      orderReference: `valo-${orderId}`,
      refundReference: "ref-1",
      amountKobo: 1500000,
      processedAt: new Date("2026-11-19T10:15:00Z"),
      testMode: false,
    },
    "https://valo.example",
  );
  assert.equal(refund.subject, "Your Valo refund (VALO-12345678) was processed");
  assert.ok(refund.text.includes(`/workspace/purchases#order-${orderId}`));
  assert.ok(refund.html?.includes(`#order-${orderId}`));
});
