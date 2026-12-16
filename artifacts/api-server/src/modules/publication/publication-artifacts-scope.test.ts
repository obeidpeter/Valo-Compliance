import assert from "node:assert/strict";
import { test } from "node:test";
import { publicationArtifactLocation, type ArtifactRef } from "./publication-artifacts";
const ref: ArtifactRef = {
  id: "784d79ac-c3bc-4067-a2c7-c6bdd6bc243a",
  hash: "0".repeat(64),
  extension: "json",
};
const dev = { NODE_ENV: "development", PRIVATE_OBJECT_DIR: "/dev-bucket/.private" };
const prod = { ...dev, NODE_ENV: "production", VALO_PRODUCTION_PRIVATE_OBJECT_DIR: "/prod-bucket/.private" };
test("published development assets keep their paths and promoted assets bind their bytes to the production root", () => {
  assert.deepEqual(publicationArtifactLocation(ref, dev), {
    bucket: "dev-bucket",
    name: `.private/valo/publication/development/${ref.id}.json`,
  });
  assert.deepEqual(publicationArtifactLocation(ref, prod), {
    bucket: "prod-bucket",
    name: `.private/valo/publication/production/${ref.id}-${ref.hash}.json`,
  });
  assert.throws(() =>
    publicationArtifactLocation(ref, { ...prod, VALO_PRODUCTION_PRIVATE_OBJECT_DIR: dev.PRIVATE_OBJECT_DIR }),
  );
  assert.throws(() => publicationArtifactLocation(ref, { ...dev, REPLIT_DEPLOYMENT: "1" }));
  assert.throws(() => publicationArtifactLocation({ ...ref, hash: "bad" }, prod));
});
