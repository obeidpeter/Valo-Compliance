/**
 * The words of each message, composed from the record it is about when the message is sent
 * (docs/architecture/messages.md, parts 1 and 5). Nothing here reads the database: the dispatcher hands
 * over the record as it is at that moment. The words are proposals for the owner to review before the
 * first real send (the design's owner's point 3).
 *
 * Each necessary message says why it is sent and carries no unsubscribe link. None names a customer, and
 * none says a message was delivered: a sender's acceptance is not delivery.
 */

import { renderEmailHtml } from "./email-html";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const lagosClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Lagos",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * An instant as the site writes it, on a Lagos clock with the month as a word: "18 Nov 2026, 09:00". The
 * text is built from numbers, as `artifacts/valo/src/lib/format.ts` builds it, so a message reads the
 * same as the screens.
 */
export function lagosTime(instant: Date) {
  const part = Object.fromEntries(lagosClock.formatToParts(instant).map((p) => [p.type, p.value]));
  return `${Number(part.day)} ${MONTHS[Number(part.month) - 1]} ${part.year}, ${part.hour}:${part.minute}`;
}

/** An amount in kobo as naira: "₦1,500.00". */
export function naira(kobo: number) {
  if (!Number.isSafeInteger(kobo) || kobo < 0) throw Error("MESSAGE_AMOUNT_INVALID");
  const whole = Math.floor(kobo / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `₦${whole}.${String(kobo % 100).padStart(2, "0")}`;
}

export type ComposedMessage = { subject: string; text: string; html?: string | undefined };

const UUID_ORDER_REF = /^valo(?:-test)?-([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function compactOrderSubjectRef(reference: string, testMode: boolean): string | null {
  const match = UUID_ORDER_REF.exec(reference);
  if (!match) return null;
  return `${testMode ? "VALO-TEST-" : "VALO-"}${match[1]!.toUpperCase()}`;
}

function formatVatRate(basisPoints: number): string {
  const whole = Math.floor(basisPoints / 100);
  const frac = String(basisPoints % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return frac ? `${whole}.${frac}%` : `${whole}%`;
}

/** A Lagos day, given as YYYY-MM-DD, as the site writes a date: "18 Nov 2026". */
export function lagosDate(day: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const month = match && MONTHS[Number(match[2]) - 1];
  if (!match || !month || Number(match[3]) < 1 || Number(match[3]) > 31) throw Error("MESSAGE_DAY_INVALID");
  return `${Number(match[3])} ${month} ${match[1]}`;
}

/** Where a message links to: the site's own address, or the way there when it has no configured address. */
const link = (
  origin: string | null,
  path: string,
  words: string,
  otherwise = "open Valo and choose Purchases",
) => (origin ? `${words}: ${origin}${path}` : `${words}: ${otherwise}.`);

const necessaryFooter = (why: string) =>
  `You receive this message because ${why}. It is a necessary message about your account, so it has no unsubscribe link.`;

/**
 * A settled order's receipt message (PAY-009). The receipt itself is on the purchases screen. With Valo's business
 * details, it names its seller as the receipt does, but for the contact, which the receipt gives
 * (docs/architecture/live-payments.md, slice 2a).
 */
export function receiptMessage(
  order: {
    reference: string;
    orderId?: string | undefined;
    title: string;
    amountKobo: number;
    vat?: { basisPoints: number; vatKobo: number; withoutVatKobo: number } | null | undefined;
    licenceVersion?: string | undefined;
    editions?: readonly string[] | undefined;
    recordedAt: Date;
    testMode: boolean;
    /** The seller line, without its contact, or null without Valo's business details. */
    seller: string | null;
  },
  origin: string | null,
): ComposedMessage {
  const purchasesPath = order.orderId
    ? `/workspace/purchases#order-${encodeURIComponent(order.orderId)}`
    : "/workspace/purchases";
  const shortRef = compactOrderSubjectRef(order.reference, order.testMode);
  const subject = shortRef
    ? `Your Valo receipt (${shortRef})`
    : `Your Valo receipt for order ${order.reference}`;
  const recorded = `${lagosTime(order.recordedAt)} (Lagos time)`;
  const includedTemplates = (order.editions ?? []).map((t) => oneLine(t)).filter(Boolean);
  const vatLines = order.vat
    ? [
        `VAT included (${formatVatRate(order.vat.basisPoints)}): ${naira(order.vat.vatKobo)}`,
        `Amount without VAT: ${naira(order.vat.withoutVatKobo)}`,
      ]
    : [];
  const rows: (readonly [string, string])[] = [
    ["Order reference", order.reference],
    ["Purchased", oneLine(order.title)],
    ["Amount paid", naira(order.amountKobo)],
    ...(order.vat
      ? ([
          [`VAT included (${formatVatRate(order.vat.basisPoints)})`, naira(order.vat.vatKobo)],
          ["Amount without VAT", naira(order.vat.withoutVatKobo)],
        ] as const)
      : []),
    ...(order.licenceVersion ? ([["Licence version", oneLine(order.licenceVersion)]] as const) : []),
    ["Recorded", recorded],
    ...(order.seller ? ([["Seller", order.seller]] as const) : []),
  ];
  const notice =
    "This is Valo's receipt for your purchase. It is not a business invoice, a government receipt or an official tax invoice." +
    (order.testMode
      ? " This purchase was made in the payment provider's test mode: no real money was taken."
      : "");
  const footer = necessaryFooter("you made this purchase");
  return {
    subject,
    text: [
      "Valo has recorded your purchase.",
      "",
      `Order: ${order.reference}`,
      `Bought: ${order.title}`,
      `Amount: ${naira(order.amountKobo)}`,
      ...vatLines,
      ...(includedTemplates.length ? [`Included templates: ${includedTemplates.join(", ")}`] : []),
      ...(order.licenceVersion ? [`Licence version: ${order.licenceVersion}`] : []),
      `Recorded: ${recorded}`,
      ...(order.seller ? [order.seller] : []),
      "",
      link(origin, purchasesPath, "Your receipt is on your purchases page"),
      "",
      "This is Valo's receipt for your purchase. It is not a business invoice, a government receipt or an official tax invoice.",
      ...(order.testMode
        ? ["This purchase was made in the payment provider's test mode: no real money was taken."]
        : []),
      "",
      footer,
    ].join("\n"),
    html: renderEmailHtml({
      eyebrow: order.testMode ? "Test purchase receipt" : "Purchase receipt",
      heading: "Your Valo purchase receipt",
      intro:
        "Valo has recorded your purchase. Your full receipt and templates are available in your workspace.",
      rows,
      ...(includedTemplates.length
        ? { sections: [{ heading: "Included templates", bullets: includedTemplates }] }
        : {}),
      cta: origin ? { label: "View receipt & templates", url: `${origin}${purchasesPath}` } : null,
      note: notice,
      footer,
    }),
  };
}

/** A refund the payment provider confirmed (PAY-008). A refund only asked for owes no message. */
export function refundMessage(
  refund: {
    orderId?: string | undefined;
    orderReference: string;
    refundReference: string;
    amountKobo: number | null;
    processedAt: Date;
    testMode: boolean;
  },
  origin: string | null,
): ComposedMessage {
  const purchasesPath = refund.orderId
    ? `/workspace/purchases#order-${encodeURIComponent(refund.orderId)}`
    : "/workspace/purchases";
  const shortRef = compactOrderSubjectRef(refund.orderReference, refund.testMode);
  const subject = shortRef
    ? `Your Valo refund (${shortRef}) was processed`
    : `Your Valo refund on order ${refund.orderReference} was processed`;
  const amount = refund.amountKobo === null ? "not confirmed by the provider" : naira(refund.amountKobo);
  const processed = `${lagosTime(refund.processedAt)} (Lagos time)`;
  const footer = necessaryFooter("a refund was processed on your purchase");
  return {
    subject,
    text: [
      "The payment provider has confirmed a refund on your order.",
      "",
      `Order: ${refund.orderReference}`,
      `Refund: ${refund.refundReference}`,
      `Amount: ${amount}`,
      `Processed: ${processed}`,
      "",
      "A processed refund is not yet confirmation that your bank has credited your account.",
      link(origin, purchasesPath, "The refund is on your purchases page"),
      ...(refund.testMode
        ? ["", "This refund was made in the payment provider's test mode: no real money moved."]
        : []),
      "",
      footer,
    ].join("\n"),
    html: renderEmailHtml({
      eyebrow: refund.testMode ? "Test refund notice" : "Refund processed",
      heading: "Your refund was processed",
      intro: "The payment provider has confirmed a refund on your order.",
      rows: [
        ["Order reference", refund.orderReference],
        ["Refund reference", refund.refundReference],
        ["Amount", amount],
        ["Processed", processed],
      ],
      cta: origin ? { label: "View refund on Purchases", url: `${origin}${purchasesPath}` } : null,
      note:
        "A processed refund is not yet confirmation that your bank has credited your account." +
        (refund.testMode
          ? " This refund was made in the payment provider's test mode: no real money moved."
          : ""),
      footer,
    }),
  };
}

/** One line of Valo's own words for a message: no line break, and no longer than a title is. */
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);
const listed = (lines: string[], more: number, one: string, many: string) => [
  ...lines.map((line) => `- ${line}`),
  ...(more > 0 ? [`- and ${more} more ${more === 1 ? one : many}`] : []),
];

/**
 * One day's notices to a workspace (EDP-011): the changes that day that affect what the workspace saved,
 * made or bought. It names each change's subject in Valo's own words, a rule's or a template's title, and
 * counts the saved items a correction notice asks the workspace to review. It holds nothing the customer
 * wrote. Each notice itself is in the app.
 */
export function noticesMessage(
  notices: {
    /** The Lagos day the notices were made on, as YYYY-MM-DD. */
    day: string;
    rules: { title: string; kind: "replaced" | "withdrawn" }[];
    moreRules: number;
    templates: { title: string }[];
    moreTemplates: number;
    /** How many of the workspace's saved items used a source or a version that was held or withdrawn that day. */
    corrections: number;
  },
  origin: string | null,
): ComposedMessage {
  const date = lagosDate(notices.day);
  const rules = listed(
    notices.rules.map((rule) =>
      rule.kind === "withdrawn"
        ? `Withdrawn: ${oneLine(rule.title)}`
        : `Replaced by a later version: ${oneLine(rule.title)}`,
    ),
    notices.moreRules,
    "requirement",
    "requirements",
  );
  const templates = listed(
    notices.templates.map((template) => `Withdrawn: ${oneLine(template.title)}`),
    notices.moreTemplates,
    "template",
    "templates",
  );
  const footer = necessaryFooter("these changes affect what you saved, made or bought in Valo");
  return {
    subject: `Changes on ${date} that affect your Valo workspace`,
    text: [
      `On ${date} Valo recorded changes that affect what you saved, made or bought in your workspace.`,
      ...(rules.length ? ["", "Requirements Valo checks:", ...rules] : []),
      ...(templates.length ? ["", "Templates:", ...templates] : []),
      ...(notices.corrections
        ? [
            "",
            "Saved items to review:",
            `- ${notices.corrections} of your tasks, saved results, documents or purchases used a source or a version that is now held or withdrawn. What you saved and the files you made are unchanged.`,
          ]
        : []),
      "",
      link(
        origin,
        "/workspace",
        "Each change, and what it affects, is on your workspace page",
        "open Valo and choose Workspace",
      ),
      "",
      footer,
    ].join("\n"),
    html: renderEmailHtml({
      eyebrow: "Workspace notices",
      heading: `Changes on ${date}`,
      intro: `On ${date} Valo recorded changes that affect what you saved, made or bought in your workspace.`,
      sections: [
        ...(rules.length
          ? [{ heading: "Requirements Valo checks", bullets: rules.map((line) => line.replace(/^- /, "")) }]
          : []),
        ...(templates.length
          ? [{ heading: "Templates", bullets: templates.map((line) => line.replace(/^- /, "")) }]
          : []),
        ...(notices.corrections
          ? [
              {
                heading: "Saved items to review",
                bullets: [
                  `${notices.corrections} of your tasks, saved results, documents or purchases used a source or a version that is now held or withdrawn. What you saved and the files you made are unchanged.`,
                ],
              },
            ]
          : []),
      ],
      cta: origin ? { label: "Review notices in Workspace", url: `${origin}/workspace` } : null,
      footer,
    }),
  };
}

/**
 * A reply by email to someone who could not sign in (docs/architecture/messages.md, part 6). It holds the
 * words a member of staff wrote, as they wrote them, and then says what the email is: a reply to a request
 * sent from Valo's site, to an address nobody has checked belongs to anyone. It names no account, and says
 * that nothing about any account was changed by it.
 */
export function accessReplyMessage(reply: { reference: string; body: string }, origin: string | null) {
  if (!/^VALO-ACCESS-[0-9a-f-]{36}$/.test(reply.reference)) throw Error("MESSAGE_REFERENCE_INVALID");
  const body = reply.body.trim();
  if (!body) throw Error("MESSAGE_BODY_EMPTY");
  const footer =
    "You receive this message because a request was sent to Valo with this address. It is a reply to that request, so it has no unsubscribe link.";
  return {
    subject: `A reply from Valo support (${reply.reference})`,
    text: [
      body,
      "",
      "---",
      `This is a reply from Valo's support staff to the request you sent from Valo's site, reference ${reply.reference}.`,
      "Valo has not checked that this email address belongs to you or to any account, so this reply holds nothing from any account. If you did not send that request, you can ignore this email: nothing about any account was changed.",
      link(
        origin,
        "/contact",
        "To write to Valo again, use the contact page",
        "open Valo and choose Contact",
      ),
      "",
      footer,
    ].join("\n"),
    html: renderEmailHtml({
      eyebrow: "Support reply",
      heading: "A reply from Valo support",
      rows: [["Reference", reply.reference]],
      sections: [
        {
          paragraphs: body
            .split(/\n{2,}/)
            .map((p) => p.trim())
            .filter(Boolean),
        },
      ],
      cta: origin ? { label: "Contact Valo again", url: `${origin}/contact` } : null,
      note: "Valo has not checked that this email address belongs to you or to any account, so this reply holds nothing from any account. If you did not send that request, you can ignore this email: nothing about any account was changed.",
      footer,
    }),
  } satisfies ComposedMessage;
}

/**
 * The daily message to a member of support staff (docs/architecture/messages.md, part 6): how many enquiries
 * wait for Valo's support staff, as the staff alerts count them. An enquiry can be in both counts. It names no
 * customer and holds nothing from any enquiry: the enquiries are on the staff page.
 */
export function supportDigestMessage(
  digest: {
    /** The Lagos day it is sent on, as YYYY-MM-DD. */
    day: string;
    /** Enquiries nobody at Valo has taken. */
    untaken: number;
    /** Enquiries waiting on Valo that nobody there has touched for longer than Valo's aim. */
    overdue: number;
    /** That aim, in hours. */
    overdueHours: number;
  },
  origin: string | null,
): ComposedMessage {
  for (const count of [digest.untaken, digest.overdue])
    if (!Number.isSafeInteger(count) || count < 0) throw Error("MESSAGE_COUNT_INVALID");
  if (!Number.isSafeInteger(digest.overdueHours) || digest.overdueHours < 1)
    throw Error("MESSAGE_COUNT_INVALID");
  if (!digest.untaken && !digest.overdue) throw Error("MESSAGE_NOTHING_WAITS");
  const date = lagosDate(digest.day);
  const footer =
    "You receive this message because you are a member of Valo's support staff. It counts the enquiries and names no one who sent them. It comes at most once a day, only while an enquiry waits, and stops when your support role ends, so it has no unsubscribe link.";
  return {
    subject: `Enquiries waiting for Valo support on ${date}`,
    text: [
      `On ${date}, enquiries are waiting for Valo's support staff:`,
      `- not yet taken by anyone: ${digest.untaken}`,
      `- waiting on Valo for more than ${digest.overdueHours} hours: ${digest.overdue}`,
      "",
      link(
        origin,
        "/staff",
        "They are under Support on the staff page",
        "open Valo, choose Staff, then Support",
      ),
      "",
      footer,
    ].join("\n"),
    html: renderEmailHtml({
      eyebrow: "Support digest",
      heading: `Enquiries waiting on ${date}`,
      intro: "A daily summary of enquiries currently waiting for Valo's support staff.",
      rows: [
        ["Not yet taken", String(digest.untaken)],
        [`Waiting more than ${digest.overdueHours} hours`, String(digest.overdue)],
      ],
      cta: origin ? { label: "Open Staff Support", url: `${origin}/staff` } : null,
      footer,
    }),
  };
}
