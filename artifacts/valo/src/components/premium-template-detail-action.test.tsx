import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { TemplateOffer } from "@workspace/api-client-react";
import { PremiumTemplateDetailAction } from "./premium-template-detail-action";

const id = "00000000-0000-4000-8000-000000000001";
const offer: TemplateOffer = {
  id: "00000000-0000-4000-8000-000000000002",
  title: "Synthetic agreement",
  amountKobo: 150000,
  currency: "NGN",
  licenceVersion: "1.0",
  licenceText: "Synthetic terms.",
  taxTreatment: "Synthetic tax treatment.",
};
const manual = { id, publicationMethod: "manual" as const, formats: ["docx" as const] };

test("a buyer sees the protected edition download even after the sale offer closes", () => {
  for (const edition of [manual, { ...manual, offer }]) {
    const html = renderToStaticMarkup(
      <PremiumTemplateDetailAction checkout="live" edition={edition} owned />,
    );
    assert.ok(html.includes('href="/api/workspace/manual-premium-templates/' + id + '/download"'));
    assert.ok(html.includes(">Download Word template</a>"));
    assert.ok(html.includes('href="/api/workspace/manual-premium-templates/' + id + '/files/pdf"'));
    assert.ok(html.includes("Make editable copy"));
    assert.ok(!html.includes("checkout"));
  }
  const pdfOnly = renderToStaticMarkup(
    <PremiumTemplateDetailAction
      checkout="live"
      edition={{ id, publicationMethod: "manual", formats: ["pdf"] }}
      owned
    />,
  );
  assert.ok(!pdfOnly.includes("Make editable copy"));
  assert.ok(!pdfOnly.includes("/files/pdf"));
});

test("visitors without the edition get only its current checkout", () => {
  const markup = renderToStaticMarkup(
    <PremiumTemplateDetailAction checkout="live" edition={{ ...manual, offer }} owned={false} />,
  );
  assert.ok(markup.includes('href="/workspace/purchases?offer=' + offer.id + '"'));
  assert.ok(!markup.includes("download"));
  assert.equal(
    renderToStaticMarkup(<PremiumTemplateDetailAction checkout="live" edition={manual} owned={false} />),
    "",
  );
  const closed = renderToStaticMarkup(
    <PremiumTemplateDetailAction checkout="closed" edition={{ ...manual, offer }} owned={false} />,
  );
  assert.match(closed, /href="#licence-heading"[^>]*>View price and licence/);
  assert.doesNotMatch(closed, /workspace\/purchases/);
});

test("buyers of a reviewed edition can download each released format", () => {
  const html = renderToStaticMarkup(
    <PremiumTemplateDetailAction checkout="live" edition={{ id, formats: ["docx", "pdf"], offer }} owned />,
  );
  for (const format of ["docx", "pdf"]) {
    assert.ok(html.includes('href="/api/workspace/templates/' + id + "/files/" + format + '"'));
  }
  assert.ok(!html.includes("checkout"));
});
