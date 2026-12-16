import assert from "node:assert/strict";
import { test } from "node:test";
import { checkerExampleForPage, checkerSectorForPage } from "./checker-examples";

test("checkerSectorForPage matches valid industry slugs and ignores unknown slugs", () => {
  assert.deepEqual(checkerSectorForPage("?sector=retail-wholesale"), {
    slug: "retail-wholesale",
    activity: "retail/wholesale",
    label: "Retail/wholesale",
  });
  assert.deepEqual(checkerSectorForPage("?sector=packaged-food-manufacturing"), {
    slug: "packaged-food-manufacturing",
    activity: "packaged-food manufacturing",
    label: "Packaged-food manufacturing",
  });
  assert.equal(checkerSectorForPage("?sector=does-not-exist"), undefined);
  assert.equal(checkerSectorForPage(""), undefined);
});

test("checkerSectorForPage yields when example, prefill, or fromAssessment is already present", () => {
  assert.equal(checkerSectorForPage("?sector=retail-wholesale&example=kano-retail"), undefined);
  assert.equal(checkerSectorForPage("?sector=retail-wholesale&prefill=profile"), undefined);
  assert.equal(checkerSectorForPage("?sector=retail-wholesale&fromAssessment=abc"), undefined);
  assert.ok(checkerExampleForPage("/checker", "?example=kano-retail"));
});
