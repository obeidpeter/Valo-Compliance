import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  articleStructuredData,
  breadcrumbStructuredData,
  extractNodeText,
  faqStructuredData,
  safeJsonLd,
  StructuredData,
  templateStructuredData,
  websiteStructuredData,
} from "./structured-data";

test("safeJsonLd escapes script-breaking characters while staying valid JSON", () => {
  const raw = safeJsonLd({
    "@context": "https://schema.org",
    name: "</script><script>alert('xss')</script> & more",
  });
  assert.doesNotMatch(raw, /<|>/);
  assert.doesNotMatch(raw, /&/);
  assert.deepEqual(JSON.parse(raw), {
    "@context": "https://schema.org",
    name: "</script><script>alert('xss')</script> & more",
  });
});

test("StructuredData renders an inline application/ld+json script block with optional CSP nonce", () => {
  const html = renderToStaticMarkup(
    <StructuredData
      data={websiteStructuredData("https://synthetic-valo.example")}
      nonce="synthetic-nonce-123"
    />,
  );
  const match = /^<script type="application\/ld\+json" nonce="synthetic-nonce-123">([\s\S]+)<\/script>$/.exec(
    html,
  );
  assert.ok(match, "expected a single JSON-LD script tag carrying the CSP nonce");
  const parsed = JSON.parse(match[1]!);
  assert.equal(parsed["@context"], "https://schema.org");
  assert.equal(parsed["@graph"].length, 2);
  assert.equal(parsed["@graph"][1].potentialAction["@type"], "SearchAction");
  assert.equal(renderToStaticMarkup(<StructuredData data={null} />), "");
});

test("extractNodeText flattens nested elements and builders produce valid schema.org payloads", () => {
  const text = extractNodeText(
    <>
      Open{" "}
      <strong>
        <span>Check requirements</span>
      </strong>{" "}
      for free.
    </>,
  );
  assert.equal(text, "Open Check requirements for free.");

  const crumbs = breadcrumbStructuredData("https://synthetic-valo.example", [
    { name: "Home", path: "/" },
    { name: "Guides", path: "/resources" },
    { name: "Invoice guide" },
  ]);
  assert.equal(crumbs["@type"], "BreadcrumbList");
  assert.equal((crumbs.itemListElement as unknown[]).length, 3);

  const article = articleStructuredData({
    origin: "https://synthetic-valo.example",
    path: "/resources/invoice-guide",
    headline: "Invoice guide",
    description: "How to write an invoice.",
    dateModified: "2026-11-02T00:00:00.000Z",
    section: "Practical guide",
  });
  assert.equal(article["@type"], "Article");
  assert.equal(article.mainEntityOfPage, "https://synthetic-valo.example/resources/invoice-guide");

  const faq = faqStructuredData([{ question: "Is this legal advice?", answer: "No." }]);
  assert.equal(faq["@type"], "FAQPage");
  assert.equal((faq.mainEntity as unknown[]).length, 1);

  const freeTemplate = templateStructuredData({
    origin: "https://synthetic-valo.example",
    slug: "invoice-template",
    title: "Invoice template",
    description: "Itemised invoice template for Nigerian small businesses.",
    dateModified: "2026-12-01T00:00:00.000Z",
    formats: ["docx", "pdf"],
    access: "free",
  });
  assert.equal(freeTemplate["@type"], "DigitalDocument");
  assert.equal(freeTemplate.isAccessibleForFree, true);
  assert.deepEqual(freeTemplate.offers, {
    "@type": "Offer",
    priceCurrency: "NGN",
    price: "0",
    availability: "https://schema.org/InStock",
    url: "https://synthetic-valo.example/library/invoice-template",
  });

  const paidTemplate = templateStructuredData({
    origin: "https://synthetic-valo.example",
    slug: "employment-contract",
    title: "Employment contract",
    description: "Paid employment agreement edition.",
    formats: ["docx"],
    access: "premium",
    amountKobo: 150050,
  });
  assert.equal(paidTemplate.isAccessibleForFree, false);
  assert.equal((paidTemplate.offers as { price: string }).price, "1500.50");
  assert.equal(
    paidTemplate.encodingFormat,
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  );
});
