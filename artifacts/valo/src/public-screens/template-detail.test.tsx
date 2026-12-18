import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getGetBuildStatusQueryKey, type ReleasedTemplate } from "@workspace/api-client-react";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import { GUIDED_TEMPLATE_META } from "@/lib/guided-template-lookup";
import { startPath } from "@/lib/landing-tasks";
import { basePath } from "@/lib/env";
import { Library } from "./library";
import { CustomerActions, TemplateDetail } from "./template-detail";

const slug = "manual-00000000-0000-4000-8000-000000000001";
/** A premium staff-library edition as the server reads it; a staff-library edition's template ID is
 * its address. */
const edition = (title: string): ReleasedTemplate => ({
  id: "00000000-0000-4000-8000-000000000002",
  templateId: slug,
  slug,
  title,
  summary: "Synthetic test fixture.",
  version: 1,
  publicationMethod: "manual",
  reviewedAt: "2026-11-01T00:00:00.000Z",
  access: "premium",
  reviewBy: null,
  disclosure: "Synthetic test fixture; not reviewed content.",
  scope: "Business template",
  limitations: "Everyday business use.",
  preview: ["Synthetic preview."],
  developmentOnly: true,
  commercialLicenceAccepted: false,
  formats: ["docx"],
});

test("paused offers preserve the owner return path, sample, price, free alternatives and help", () => {
  for (const title of ["Offer letter", "Privacy notice"]) {
    const client = new QueryClient();
    client.setQueryData(getGetBuildStatusQueryKey(), {
      livePaymentsEnabled: false,
      checkoutAvailable: false,
    });
    const template = edition(title);
    const offer = {
      id: "00000000-0000-4000-8000-000000000003",
      title,
      amountKobo: 600000,
      currency: "NGN" as const,
      licenceVersion: "1.0",
      licenceText: "Synthetic licence.",
      taxTreatment: "Synthetic tax treatment.",
    };
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TemplateDetail slug={slug} initial={{ ...template, offer }} />
      </QueryClientProvider>,
    );
    assert.match(html, /Purchases are paused/);
    assert.match(html, /Already own this edition\? Sign in to download/);
    assert.ok(html.includes("/sign-in?start=template-" + slug));
    assert.match(html, /Browse free templates/);
    assert.match(html, /get help/);
    assert.match(html, /View price and licence/);
    assert.match(html, /Word \(\.docx\)/);
    assert.match(
      html,
      title === "Offer letter" ? /Sample questions/ : /data-testid="edition-example"[\s\S]*Fictional example/,
    );
    if (title === "Privacy notice") assert.doesNotMatch(html, /Fictional planning example/);
    assert.doesNotMatch(html, /detail-checkout|detail-download/);
  }
});

// DOC-005 and EDT-001: a premium template's page says what its purchase opens, before a press: its
// file, and its questions too for a template the workspace asks questions for. The server renders the
// page before it knows the visitor, who holds no purchase until the browser has checked.
test("a premium template's page says a purchase opens its questions as well as its file, for a template that has questions", () => {
  const needed = (title: string) => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <TemplateDetail slug={slug} initial={edition(title)} />
      </QueryClientProvider>,
    );
    return /data-testid="text-purchase-needed">([^<]*)</.exec(html)?.[1];
  };
  assert.equal(
    needed("Offer letter"),
    "Downloading this version, or answering its questions, requires an active purchase in your workspace.",
  );
  assert.equal(
    needed("Synthetic shareholder register"),
    "Downloading this version requires an active purchase in your workspace.",
  );
});

// DOC-004: a free staff-library template's page previews the opening of its text, and says so.
test("a free staff-library template's page says its preview is the opening of the template, all of which is in its file", () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <TemplateDetail slug={slug} initial={{ ...edition("Invoice"), access: "free" }} />
    </QueryClientProvider>,
  );
  assert.match(
    html,
    /data-testid="text-preview-part">The opening of the template\. All of it is in the file you download\.</,
  );
  assert.equal(/text-purchase-needed/.test(html), false);
  assert.ok(html.includes("/sign-in?start=download-" + edition("Invoice").id + "-" + slug));
  assert.match(html, /Sign in to download Word/);
  assert.match(html, /make a copy in Valo/);
});

// DOC-005: a free template is downloaded after the account gate. A visitor not yet signed in who
// follows the page's "Sign in to continue" is brought back to the same template's page, signed in;
// the server renders the page before it knows the visitor, so every visitor first sees the link.
test("a template's page sends a visitor who signs in from it back to that template's page", () => {
  for (const template of [
    { ...edition("Synthetic register"), access: "free" as const },
    edition("Synthetic premium register"),
  ]) {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <TemplateDetail slug={slug} initial={template} />
      </QueryClientProvider>,
    );
    const link = /<a href="([^"]*)"[^>]*data-testid="link-sign-in"[^>]*>([^<]*)</.exec(html);
    assert.equal(link?.[2], "Sign in to continue", template.access);
    assert.equal(link?.[1], basePath + "/sign-in?start=template-" + slug, template.access);
    const start = new URL(link![1]!, "https://valo.example").searchParams.get("start");
    assert.equal(startPath(start), "/library/" + slug, template.access);
  }
});

// DOC-003, EDP-008: a staff-library template's page says what it is for, what a customer needs, its
// limits, its related guidance and how it was written and checked, as its release records them.
test("a staff-library template's page shows what it is for, what you need, its limits, related guidance and how it was written", () => {
  const render = (template: ReleasedTemplate) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <TemplateDetail slug={slug} initial={template} />
      </QueryClientProvider>,
    );
  const html = render({
    ...edition("Synthetic register"),
    access: "free",
    summary: "Keep a synthetic record.",
    purpose: "Keep a synthetic record.",
    needs: ["The first synthetic fact", "The second synthetic fact"],
    limitations: "It shows nothing about the synthetic record beyond what is entered.",
    relatedGuides: [{ title: "Synthetic guide", href: "/resources/manual-synthetic", kind: "guide" }],
    disclosure: "Drafted with AI. A Valo Content editor read this version before releasing it.",
  });
  assert.match(html, /data-testid="text-summary">Keep a synthetic record\.</);
  assert.match(html, /<li>The first synthetic fact<\/li><li>The second synthetic fact<\/li>/);
  assert.match(
    html,
    /data-testid="text-limitations">It shows nothing about the synthetic record beyond what is entered\.</,
  );
  assert.match(
    html,
    /href="[^"]*\/resources\/manual-synthetic"[^>]*>Synthetic guide<\/a> <span[^>]*>· Practical guide</,
  );
  assert.match(
    html,
    /data-testid="text-disclosure">Drafted with AI\. A Valo Content editor read this version before releasing it\. Released 1 Nov 2026\.</,
  );
  // A version released before these details existed shows the statement alone.
  const older = render({ ...edition("Synthetic older"), access: "free", limitations: "" });
  assert.equal(/text-summary|list-needs|text-limitations|list-related-guides/.test(older), false);
  assert.match(older, /data-testid="text-disclosure">/);
});

// DOC-009 and library entries slices 2 and 3: a signed-in reader may save a library template, and copy a
// free one into a document. A premium one's text is in its file alone, which the page says.
test("a library template's page offers saving to a signed-in reader, a copy of a free one, and says why a premium one has none", () => {
  const actions = (template: ReleasedTemplate) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <CustomerActions t={template} canUse />
      </QueryClientProvider>,
    );
  const free = actions({ ...edition("Synthetic register"), access: "free" });
  assert.match(free, /data-testid="button-save-template"/);
  assert.match(free, /data-testid="button-create-draft"[^>]*>.*Make my own copy/);
  assert.equal(/text-copy-unavailable/.test(free), false);
  const originals: [ReleasedTemplate["formats"], string][] = [
    [["docx"], "Word file"],
    [["pdf"], "PDF file"],
    [[], "file"],
    [["docx", "pdf"], "file"],
  ];
  for (const [formats, file] of originals) {
    const premium = actions({ ...edition("Synthetic premium register"), formats });
    assert.match(premium, /data-testid="button-save-template"/);
    assert.equal(/button-create-draft/.test(premium), false);
    assert.equal(
      /data-testid="text-copy-unavailable">([^<]+)</.exec(premium)?.[1],
      `Download the original ${file} to use this edition’s published wording.`,
    );
  }
});

test("a signed-out invoice search leads with its free Word action and explains weaker results once", () => {
  const client = new QueryClient();
  client.setQueryData(getGetBuildStatusQueryKey(), { livePaymentsEnabled: false, checkoutAvailable: false });
  const item = {
    id: edition("Invoice").id,
    title: "Invoice",
    slug,
    templateNumber: "TPL-01",
    type: "template",
    industry: "All industries",
    summary: "Prepare a payment request.",
    access: "free" as const,
    downloadFormat: "docx" as const,
    freeDownloadPath: "/api/account/manual-templates/example/download",
  };
  const items = [
    item,
    {
      id: "guide",
      type: "article",
      title: "Prepare an invoice",
      slug: "prepare-an-invoice",
      summary: "An example.",
      industry: "All industries",
    },
    { ...item, id: "other", slug: "other", title: "Receipt", summary: "Record the invoice number." },
  ];
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Library initialSearch="q=Invoice" initialCatalogue={{ items, total: 3, page: 1, heldTemplates: 0 }} />
    </QueryClientProvider>,
  );
  const first = html.split('data-testid="card-item-')[1]!;
  assert.match(first, />Template</);
  assert.match(first, />Free</);
  assert.match(first, /Word · Start from questions/);
  assert.match(first, /Sign in to download Word template/);
  assert.ok(first.includes("/sign-in?start=download-" + item.id + "-" + slug));
  assert.equal(html.split("Related results").length, 2);
  assert.ok(html.indexOf("Prepare an invoice") < html.indexOf("Related results"));
  assert.ok(html.indexOf("Related results") < html.indexOf("Matched by description."));
  assert.doesNotMatch(html, /card-checkout/);
});

test("GUIDED_TEMPLATE_META matches GUIDED_SPECS_V1 titles and preview question labels", () => {
  assert.deepEqual(Object.keys(GUIDED_TEMPLATE_META).sort(), Object.keys(GUIDED_SPECS_V1).sort());
  for (const [id, spec] of Object.entries(GUIDED_SPECS_V1)) {
    const meta = GUIDED_TEMPLATE_META[id as keyof typeof GUIDED_TEMPLATE_META];
    assert.equal(meta.title, spec.title);
    assert.deepEqual(
      meta.preview,
      spec.fields.slice(0, 4).map((f) => f.label),
    );
  }
});
