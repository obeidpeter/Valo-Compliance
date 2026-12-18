const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatLagosDay(day: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const month = match && MONTHS[Number(match[2]) - 1];
  if (!match || !month) return day;
  return `${Number(match[3])} ${month} ${match[1]}`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderReminderHtml(origin: string, dueDay: string, unsubscribeUrl: string): string {
  const tasksUrl = `${origin}/workspace/tasks`;
  const prefsUrl = `${origin}/workspace/reminders`;
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    "<body style=\"margin:0;padding:24px 12px;background-color:#f7f4ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2824;\">",
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background-color:#ffffff;border:1px solid #e2ddd3;border-radius:12px;overflow:hidden;">',
    '<tr><td style="background-color:#214638;padding:18px 24px;color:#fff8eb;">',
    '<span style="font-size:18px;font-weight:700;">Valo</span><span style="margin-left:10px;font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#e3b76b;">Task reminder</span>',
    "</td></tr>",
    '<tr><td style="padding:26px 24px 22px;">',
    '<h1 style="margin:0 0 12px;font-size:21px;line-height:1.3;color:#1f2824;font-weight:700;">Upcoming confirmed task date</h1>',
    `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#2b3530;">You opted in to Valo task reminders. A task in your workspace has the confirmed due date <strong>${escapeHtml(dueDay)} (Lagos time)</strong>.</p>`,
    `<p style="margin:20px 0 18px;"><a href="${escapeHtml(tasksUrl)}" style="display:inline-block;padding:12px 20px;background-color:#214638;color:#fff8eb;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">Open your tasks in Valo</a></p>`,
    '<p style="margin:16px 0 0;padding:12px 14px;background-color:#f7f4ee;border-left:3px solid #c99b43;font-size:13px;line-height:1.55;color:#4a554f;">This is an automated reminder for a date you confirmed in Valo. It is not a regulatory confirmation.</p>',
    "</td></tr>",
    '<tr><td style="padding:16px 24px 20px;background-color:#faf8f4;border-top:1px solid #ece8df;">',
    `<p style="margin:0;font-size:12px;line-height:1.55;color:#66726b;">Manage your reminders in <a href="${escapeHtml(prefsUrl)}" style="color:#214638;">notification preferences</a>, or <a href="${escapeHtml(unsubscribeUrl)}" style="color:#214638;">stop reminder emails without signing in</a>.</p>`,
    "</td></tr></table></body></html>",
  ].join("");
}

/**
 * A reminder's words, and what else of it a sender is handed (docs/architecture/messages.md, parts 2
 * and 4): the headers a mail program reads to offer its own unsubscribe button, and the labels the
 * provider keeps. Nothing here reads the database or calls anyone.
 *
 * The words name no task, no person and no business: only the due date, and where to open Valo. They hold
 * no time and nothing random, so a retried reminder is the same message to a provider that compares them.
 */
export function reminderMessage(about: {
  /** The site's own address, with no slash at its end. */
  origin: string;
  dueDate: string;
  /** The token of this reminder's unsubscribe link (modules/messages/unsubscribe-token.ts). */
  unsubscribeToken: string;
  /** A checksum of the reminder's own key. It tells one reminder from another and names nothing. */
  reference: string;
  /** True for live production reminders through the portable Resend adapter. */
  production?: boolean | undefined;
}) {
  const unsubscribeUrl = `${about.origin}/unsubscribe?t=${about.unsubscribeToken}`;
  const headers = {
    "List-Unsubscribe": `<${about.origin}/api/public/unsubscribe/one-click?t=${about.unsubscribeToken}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
  if (about.production) {
    const dueDay = formatLagosDay(about.dueDate);
    return {
      subject: `Your Valo task reminder (${dueDay})`,
      // Do not send document bodies, task notes, names or raw task titles.
      text: `You opted in to Valo task reminders.\n\nA task in your workspace has the confirmed due date ${dueDay} (Lagos time).\nOpen your tasks in Valo: ${about.origin}/workspace/tasks\n\nYou can manage reminders in your notification preferences (${about.origin}/workspace/reminders), or stop them without signing in: ${unsubscribeUrl}\n\nThis is an automated reminder for a date you confirmed in Valo. It is not a regulatory confirmation.`,
      html: renderReminderHtml(about.origin, dueDay, unsubscribeUrl),
      headers,
      tags: [
        { name: "purpose", value: "task_reminder" },
        { name: "notification_ref", value: about.reference },
      ],
    };
  }
  return {
    subject: "Your Valo task reminder",
    // Do not send document bodies, task notes, names or raw task titles.
    text: `You opted in to Valo task reminders.\n\nA task has the confirmed due date ${about.dueDate} (Africa/Lagos).\nOpen Valo to view your tasks: ${about.origin}/\n\nYou can turn off reminders in your Valo notification preferences, or stop them without signing in: ${unsubscribeUrl}\n\nThis message is a development test, not a regulatory confirmation.`,
    headers,
    tags: [
      { name: "purpose", value: "development_task_reminder" },
      { name: "notification_ref", value: about.reference },
    ],
  };
}
