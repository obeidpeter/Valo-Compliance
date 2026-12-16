import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDED_SPECS_V1 } from "@workspace/valo-core/guided-specs";
import {
  guidedContentConsistent,
  guidedDataFromBlocks,
  guidedDataIssues,
} from "@workspace/valo-core/guided-runtime";
import { buildPublicSampleDocuments } from "./sample-documents";

test("trying another invoice quantity recalculates only the preview and preserves the default", () => {
  const original = buildPublicSampleDocuments();
  const changed = buildPublicSampleDocuments(4);
  const invoice = changed[0]!.content;
  assert.equal(guidedContentConsistent(invoice), true);
  assert.equal(guidedDataFromBlocks(invoice.blocks)?.tables.items?.[0]?.quantity, "4");
  assert.deepEqual(changed.slice(1), original.slice(1));
  assert.deepEqual(buildPublicSampleDocuments(), original);
});

test("buildPublicSampleDocuments produces complete, consistent synthetic guided previews", () => {
  const samples = buildPublicSampleDocuments();
  assert.equal(samples.length, 3);
  for (const sample of samples) {
    assert.equal(guidedContentConsistent(sample.content), true, `${sample.id} consistent`);
    const parsed = guidedDataFromBlocks(sample.content.blocks);
    assert.ok(parsed, `${sample.id} round-trips`);
    const issues = guidedDataIssues(GUIDED_SPECS_V1[sample.id], parsed!);
    assert.deepEqual(issues, {}, `${sample.id} has zero missing required answers`);
  }
});

test("a connected sale carries the quantity through all three forms and a deposit is never a full payment", () => {
  for (const cartons of [1, 4, 10])
    for (const payment of ["none", "deposit", "all"] as const) {
      const examples = buildPublicSampleDocuments(cartons, payment);
      const answers = examples.map(({ id, content }) => {
        assert.ok(guidedContentConsistent(content));
        const data = guidedDataFromBlocks(content.blocks)!;
        assert.deepEqual(guidedDataIssues(GUIDED_SPECS_V1[id], data), {});
        assert.equal(data.values.issuerName, "Adaeze Foods Ltd");
        assert.equal(data.values.recipientName, "Bright Mart");
        return data;
      });
      assert.deepEqual(answers[0]!.tables.items, answers[1]!.tables.items);
      assert.equal(
        answers[2]!.values.receivedKobo,
        String(payment === "deposit" ? 3000000 : cartons * 2500000 + 850000),
      );
      assert.match(
        answers[2]!.values.purpose!,
        payment === "deposit" ? /Deposit towards/ : /Full settlement/,
      );
      if (payment === "none") assert.match(examples[2]!.caption, /if this invoice were paid/);
    }
});
