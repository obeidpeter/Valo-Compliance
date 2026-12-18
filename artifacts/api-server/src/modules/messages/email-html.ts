/**
 * Responsive, table-based inline-CSS HTML email shell shared by Valo's transactional and notice emails.
 * Pure string builder with strict HTML escaping: zero external dependencies, zero embedded email
 * addresses, and full parity with each message's plain-text fallback.
 */

export function escapeEmailHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export type EmailHtmlSection = {
  heading?: string;
  paragraphs?: readonly string[];
  bullets?: readonly string[];
};

export type EmailHtmlInput = {
  eyebrow: string;
  heading: string;
  intro?: string;
  rows?: readonly (readonly [label: string, value: string])[];
  sections?: readonly EmailHtmlSection[];
  cta?: { label: string; url: string } | null;
  note?: string;
  footer: string;
};

export function renderEmailHtml(input: EmailHtmlInput): string {
  const rowsHtml = input.rows?.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0;border-collapse:collapse;border:1px solid #e2ddd3;border-radius:8px;">${input.rows
        .map(
          ([label, value], index) =>
            `<tr><td style="padding:10px 14px;font-size:13px;color:#57635c;border-top:${index === 0 ? "0" : "1px solid #ece8df"};width:38%;vertical-align:top;">${escapeEmailHtml(label)}</td><td style="padding:10px 14px;font-size:14px;color:#1f2824;font-weight:600;border-top:${index === 0 ? "0" : "1px solid #ece8df"};vertical-align:top;">${escapeEmailHtml(value)}</td></tr>`,
        )
        .join("")}</table>`
    : "";

  const sectionsHtml = (input.sections ?? [])
    .map((section) => {
      const heading = section.heading
        ? `<h2 style="margin:20px 0 8px;font-size:15px;line-height:1.4;color:#214638;font-weight:700;">${escapeEmailHtml(section.heading)}</h2>`
        : "";
      const paragraphs = (section.paragraphs ?? [])
        .map(
          (p) =>
            `<p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#2b3530;">${escapeEmailHtml(p)}</p>`,
        )
        .join("");
      const bullets = section.bullets?.length
        ? `<ul style="margin:0 0 14px;padding-left:20px;font-size:14px;line-height:1.6;color:#2b3530;">${section.bullets
            .map((b) => `<li style="margin:0 0 6px;">${escapeEmailHtml(b)}</li>`)
            .join("")}</ul>`
        : "";
      return heading + paragraphs + bullets;
    })
    .join("");

  const ctaHtml =
    input.cta && /^https?:\/\//i.test(input.cta.url)
      ? `<p style="margin:22px 0 18px;"><a href="${escapeEmailHtml(input.cta.url)}" style="display:inline-block;padding:12px 20px;background-color:#214638;color:#fff8eb;text-decoration:none;border-radius:8px;font-size:14px;font-weight:600;">${escapeEmailHtml(input.cta.label)}</a></p>`
      : "";

  const noteHtml = input.note
    ? `<p style="margin:16px 0 0;padding:12px 14px;background-color:#f7f4ee;border-left:3px solid #c99b43;font-size:13px;line-height:1.55;color:#4a554f;">${escapeEmailHtml(input.note)}</p>`
    : "";

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>',
    "<body style=\"margin:0;padding:24px 12px;background-color:#f7f4ee;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2824;\">",
    '<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background-color:#ffffff;border:1px solid #e2ddd3;border-radius:12px;overflow:hidden;">',
    '<tr><td style="background-color:#214638;padding:18px 24px;color:#fff8eb;">',
    `<span style="font-size:18px;font-weight:700;letter-spacing:0.01em;">Valo</span><span style="margin-left:10px;font-size:12px;text-transform:uppercase;letter-spacing:0.08em;color:#e3b76b;">${escapeEmailHtml(input.eyebrow)}</span>`,
    "</td></tr>",
    '<tr><td style="padding:26px 24px 22px;">',
    `<h1 style="margin:0 0 12px;font-size:21px;line-height:1.3;color:#1f2824;font-weight:700;">${escapeEmailHtml(input.heading)}</h1>`,
    input.intro
      ? `<p style="margin:0 0 14px;font-size:15px;line-height:1.6;color:#2b3530;">${escapeEmailHtml(input.intro)}</p>`
      : "",
    rowsHtml,
    sectionsHtml,
    ctaHtml,
    noteHtml,
    "</td></tr>",
    '<tr><td style="padding:16px 24px 20px;background-color:#faf8f4;border-top:1px solid #ece8df;">',
    `<p style="margin:0;font-size:12px;line-height:1.55;color:#66726b;">${escapeEmailHtml(input.footer)}</p>`,
    "</td></tr></table></body></html>",
  ].join("");
}
