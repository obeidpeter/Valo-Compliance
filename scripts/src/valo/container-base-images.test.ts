import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repositoryRoot } from "./architecture-check";

/**
 * Packaging, slice 1 (docs/architecture/packaging.md; OPS-005's supply chain): every build starts from the
 * same bytes. Each stage of the Dockerfile that does not start from an earlier stage starts from a base
 * image pinned by its digest, the same one for every stage, and Dependabot proposes the tag's newer digest
 * with the same cooldown as the other updates.
 */
type Base = { line: number; stage: string; from: string };

/** The FROM lines of a Dockerfile, each with the stage it names and what it starts from. */
export function dockerfileStages(text: string): Base[] {
  const stages: Base[] = [];
  text.split("\n").forEach((raw, index) => {
    const match = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$/i.exec(raw);
    if (match) stages.push({ line: index + 1, from: match[1]!, stage: (match[2] ?? "").toLowerCase() });
  });
  return stages;
}

/** Each external base that is not pinned by digest, and whether the external bases differ. */
export function unpinnedBases(text: string): { unpinned: Base[]; bases: string[] } {
  const stages = dockerfileStages(text);
  const named = new Set<string>();
  const external: Base[] = [];
  for (const stage of stages) {
    if (!named.has(stage.from.toLowerCase())) external.push(stage);
    if (stage.stage) named.add(stage.stage);
  }
  return {
    unpinned: external.filter((stage) => !/^[a-z0-9./_-]+:[\w.-]+@sha256:[0-9a-f]{64}$/.test(stage.from)),
    bases: [...new Set(external.map((stage) => stage.from))],
  };
}

test("each Dockerfile stage starts from an earlier stage or from the one base image, pinned by its digest", () => {
  const dockerfile = readFileSync(join(repositoryRoot, "Dockerfile"), "utf8");
  const stages = dockerfileStages(dockerfile);
  assert.deepEqual(
    stages.map((stage) => stage.stage),
    ["build", "api-build", "api", "web-build", "web"],
  );
  const { unpinned, bases } = unpinnedBases(dockerfile);
  assert.deepEqual(unpinned, [], "every base is pinned by digest");
  assert.equal(bases.length, 1, `one base for every stage: ${bases.join(", ")}`);
  assert.match(bases[0]!, /^node:24-bookworm-slim@sha256:[0-9a-f]{64}$/);

  // The check itself: a tag alone, a digest without its tag, a short digest, or two different bases are
  // each found; a stage built on an earlier one is not a base.
  const digest = `sha256:${"a".repeat(64)}`;
  const other = `sha256:${"b".repeat(64)}`;
  assert.equal(unpinnedBases("FROM node:24-bookworm-slim AS build\n").unpinned.length, 1);
  assert.equal(unpinnedBases(`FROM node@${digest} AS build\n`).unpinned.length, 1);
  assert.equal(unpinnedBases("FROM node:24@sha256:abc AS build\n").unpinned.length, 1);
  assert.equal(unpinnedBases(`FROM --platform=linux/amd64 node:24 AS build\n`).unpinned.length, 1);
  assert.deepEqual(
    unpinnedBases(`FROM node:24@${digest} AS build\nFROM build AS api\nFROM node:24@${other} AS web\n`).bases,
    [`node:24@${digest}`, `node:24@${other}`],
  );
  assert.deepEqual(unpinnedBases(`FROM node:24@${digest} AS build\nfrom BUILD as api\n`), {
    unpinned: [],
    bases: [`node:24@${digest}`],
  });
});

test("Dependabot proposes the base image's newer digest weekly, after the same cooldown as the other updates", () => {
  const config = readFileSync(join(repositoryRoot, ".github/dependabot.yml"), "utf8");
  const entries = config.split(/\n(?=\s*- package-ecosystem:)/).slice(1);
  const docker = entries.find((entry) => /package-ecosystem:\s*docker\b/.test(entry));
  assert.ok(docker, "a docker entry");
  assert.match(docker, /directory:\s*\/\s*\n/);
  assert.match(docker, /interval:\s*weekly/);
  assert.match(docker, /default-days:\s*7/);
  const npm = entries.find((entry) => /package-ecosystem:\s*npm\b/.test(entry));
  assert.match(npm ?? "", /default-days:\s*7/);
});
