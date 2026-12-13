import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { estimateReadingMinutes, PlainText, plainTextHeadings } from "./resource-parts";

test("manual guides link only signed citations and keep other portal references readable", () => {
  const html = renderToStaticMarkup(
    <PlainText
      sourceUrls={["https://agency.example/file.pdf"]}
      text={
        "See the [Act](https://agency.example/file.pdf) or the [portal](https://agency.example/). [Bad](https://name:pass@agency.example/)"
      }
    />,
  );
  assert.equal(html.match(/<a /g)?.length, 1);
  assert.ok(html.includes('href="https://agency.example/file.pdf"'));
  assert.ok(html.includes("portal (https://agency.example/)"));
  assert.ok(!html.includes("](") && !html.includes("name:pass"));
});

test("a guide's text shows each paragraph, and a paragraph of list lines as a list, whether written with • or -", () => {
  const html = renderToStaticMarkup(
    <PlainText
      text={[
        "Before submitting:",
        "- Check dates, amounts and currency.\n- Explain the business purpose of each line.",
        "• Keep the receipt.\n• Note the payment date.",
        "A line that starts - like this\nis still a paragraph when not every line is a list line.",
      ].join("\n\n")}
    />,
  );
  assert.match(html, /<p class="whitespace-pre-line">Before submitting:<\/p>/);
  assert.match(
    html,
    /<ul class="list-disc space-y-1 pl-5"><li>Check dates, amounts and currency\.<\/li><li>Explain the business purpose of each line\.<\/li><\/ul>/,
  );
  assert.match(html, /<li>Keep the receipt\.<\/li><li>Note the payment date\.<\/li><\/ul>/);
  assert.match(html, /<p class="whitespace-pre-line">A line that starts - like this\nis still a paragraph/);
  assert.equal(html.match(/<ul /g)?.length, 2);
});

test("estimateReadingMinutes and plainTextHeadings derive reading time and matching section anchors", () => {
  assert.equal(estimateReadingMinutes("Short note."), 1);
  assert.equal(estimateReadingMinutes("word ".repeat(440)), 2);

  const text = [
    "This paragraph introduces the topic cleanly.",
    "Check your records before submitting any form.",
    "- Gather your records.\n- Review dates.",
  ].join("\n\n");
  const sections = [
    ["This paragraph introduces", "Overview"],
    ["Check your records", "Next steps"],
  ] as const;
  assert.deepEqual(plainTextHeadings(text, sections), [
    { id: "guide-section-0", label: "Overview" },
    { id: "guide-section-1", label: "Next steps" },
  ]);
  const html = renderToStaticMarkup(<PlainText text={text} sections={sections} />);
  assert.match(html, /<h2 id="guide-section-0"[^>]*>Overview<\/h2>/);
  assert.match(html, /<h2 id="guide-section-1"[^>]*>Next steps<\/h2>/);
});
