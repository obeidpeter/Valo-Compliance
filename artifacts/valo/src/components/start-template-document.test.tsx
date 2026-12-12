import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getListFormTemplatesQueryKey } from "@workspace/api-client-react";
import { StartTemplateDocument, guidedTemplateFor } from "./start-template-document";
import { MyTemplates } from "./purchase-owned-templates";
import { GUIDED_TEMPLATE_IDS } from "@workspace/valo-core/guided";

// EDT-001 and DOC-005: a template's page starts the document its questions make, for the templates
// the workspace asks questions for: by a reviewed release's template ID, or by a staff-library
// edition's registered title.
test("a template's page finds its questions by the template's ID or its registered title, and no other", () => {
  assert.equal(guidedTemplateFor("TPL-01", "Anything"), "TPL-01");
  assert.equal(guidedTemplateFor("manual-00000000-0000-4000-8000-000000000001", "Offer letter"), "TPL-17");
  assert.equal(
    guidedTemplateFor("manual-00000000-0000-4000-8000-000000000001", " service AGREEMENT "),
    "TPL-13",
  );
  // A template with no questions, or a title that only resembles one, starts nothing here.
  assert.equal(guidedTemplateFor("TPL-06", "Customer complaint log"), null);
  assert.equal(guidedTemplateFor("manual-x", "Offer letter template"), null);
});

test("My Templates keeps every premium download and offers a document action only on the five eligible editions", () => {
  const premium = Array.from({ length: 28 }, (_, index) => {
    const id = `TPL-${index + 13}`;
    return {
      id,
      title: `Template ${index + 13}`,
      guided: GUIDED_TEMPLATE_IDS.some((guided) => guided === id),
    };
  });
  const guided = [];
  for (const t of premium) {
    const file = {
      offerId: t.id,
      edition: t.id,
      title: t.title,
      downloadVersion: 2,
      downloadPath: "/download/" + t.id,
      ...(t.guided && { guidedStart: { templateId: t.id, edition: t.id } }),
    };
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <MyTemplates editions={new Map([[t.id, file]])} />
      </QueryClientProvider>,
    );
    assert.ok(html.includes(file.downloadPath));
    assert.match(html, /Edition 2/);
    assert.match(html, /Download original template/);
    assert.equal(html.includes("Answer questions to create a new private draft."), t.guided);
    assert.equal(html.includes("a separate draft from your answers"), t.guided);
    assert.equal(html.includes("File download only"), !t.guided);
    if (html.includes('data-testid="start-owned-document"')) guided.push(t.id);
  }
  assert.deepEqual(guided, ["TPL-13", "TPL-14", "TPL-15", "TPL-16", "TPL-17"]);
  for (const templateId of guided) {
    for (const matchesEdition of [true, false]) {
      const html = renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <StartTemplateDocument
            templateId={templateId}
            title="Example"
            ownedEdition="example"
            matchesEdition={matchesEdition}
          />
        </QueryClientProvider>,
      );
      assert.equal(html.includes("The form matches this edition"), matchesEdition);
      assert.equal(html.includes("This edition has no matching form"), !matchesEdition);
    }
  }
});

test("the page offers to answer the template's questions only for a template that has them, and says whether the document uses the template's own wording", () => {
  /** The start, with the workspace's list of templates whose wording is released for their form. */
  const drawn = (templateId: string, title: string, released: string[] = []) => {
    const client = new QueryClient();
    client.setQueryData(getListFormTemplatesQueryKey(), {
      templates: released.map((id) => ({ templateId: id, editionVersion: 1 })),
      needsPurchase: [],
    });
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <StartTemplateDocument templateId={templateId} title={title} />
      </QueryClientProvider>,
    );
  };
  const html = drawn("manual-x", "Employment contract");
  assert.match(html, /data-testid="button-answer-questions"[^>]*>.*Answer its questions<\/button>/);
  assert.match(html, /data-testid="text-start-hint">Valo sets the document out from your answers\.</);
  // Its wording released for its form (and, for this premium template, bought): the line says so.
  // Another template's release says nothing of this one.
  assert.match(
    drawn("manual-x", "Employment contract", ["TPL-16"]),
    /data-testid="text-start-hint">The document uses this template&#x27;s own wording, filled in from your answers\.</,
  );
  assert.match(drawn("manual-x", "Employment contract", ["TPL-17"]), /Valo sets the document out/);
  assert.equal(drawn("manual-x", "Customer complaint log"), "");
});
