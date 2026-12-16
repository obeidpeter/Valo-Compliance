// Which release the rollback job runs against this schema (OPS-008; docs/architecture/rollback.md).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  FIRST_MAIN_COMMIT,
  FIRST_ROLLBACK_BASELINE,
  INTEGRATION,
  previousRelease,
  verifyFirstRollback,
} from "./previous_release.mjs";

const a = "a".repeat(40),
  b = "b".repeat(40),
  c = "c".repeat(40);
const never = () => {
  throw Error("the merge base was not asked for");
};

test("only the known empty main bootstrap uses the pinned runnable development baseline", () => {
  assert.equal(FIRST_ROLLBACK_BASELINE, "8a7c0e8d5c75920091ca85597d0fe1f24d97f630");
  assert.equal(
    previousRelease({ event: "pull_request", base: FIRST_MAIN_COMMIT, baseRef: "main" }, never),
    FIRST_ROLLBACK_BASELINE,
  );
  assert.equal(
    previousRelease({ event: "push", ref: "refs/heads/main", before: FIRST_MAIN_COMMIT }, never),
    FIRST_ROLLBACK_BASELINE,
  );
  assert.equal(
    previousRelease({ event: "pull_request", base: FIRST_MAIN_COMMIT, baseRef: INTEGRATION }, never),
    FIRST_MAIN_COMMIT,
  );
  assert.equal(previousRelease({ event: "pull_request", base: a, baseRef: "main" }, never), a);
  assert.equal(
    previousRelease({ event: "push", ref: `refs/heads/${INTEGRATION}`, before: FIRST_MAIN_COMMIT }, never),
    FIRST_MAIN_COMMIT,
  );
  assert.equal(previousRelease({ event: "push", ref: "refs/heads/main", before: a }, never), a);
});

test("the first rollback needs an ancestor with its own CI job and the unchanged 145-entry journal prefix", () => {
  const path = "lib/db/drizzle/meta/_journal.json";
  const current = JSON.parse(readFileSync(new URL(`../../${path}`, import.meta.url), "utf8")).entries;
  const prefix = current.slice(0, 145);
  assert.equal(prefix.at(-1).tag, "20261215094002_business_records");
  const calls = [];
  const history =
    (after, before = prefix) =>
    (...args) => {
      calls.push(args);
      if (args[0] === "show") return JSON.stringify({ entries: args[1] === `HEAD:${path}` ? after : before });
      return "";
    };
  verifyFirstRollback(history(current));
  assert.deepEqual(calls, [
    ["merge-base", "--is-ancestor", FIRST_ROLLBACK_BASELINE, "HEAD"],
    ["cat-file", "-e", `${FIRST_ROLLBACK_BASELINE}:.github/workflows/valo-foundation.yml`],
    ["show", `${FIRST_ROLLBACK_BASELINE}:${path}`],
    ["show", `HEAD:${path}`],
  ]);
  for (const failure of ["merge-base", "cat-file", "show"]) {
    const git = history(current);
    assert.throws(
      () =>
        verifyFirstRollback((...args) => {
          if (args[0] === failure) throw Error("missing history");
          return git(...args);
        }),
      /missing history/,
    );
  }
  assert.throws(() => verifyFirstRollback(history(current, prefix.slice(0, 48))), /145 reviewed/);
  assert.throws(() => verifyFirstRollback(history(prefix)), /145 reviewed/);
  const changed = [...current];
  changed[0] = { ...current[0], when: current[0].when + 1 };
  assert.throws(() => verifyFirstRollback(history(changed)), /145 reviewed/);
  assert.throws(
    () => verifyFirstRollback(history([current[1], current[0], ...current.slice(2)])),
    /145 reviewed/,
  );
});

test("a pull request is rolled back to the commit it would merge into", () => {
  assert.equal(
    previousRelease({ event: "pull_request", base: a, before: b, ref: "refs/pull/1/merge" }, never),
    a,
  );
  assert.throws(
    () => previousRelease({ event: "pull_request", base: "", ref: "refs/pull/1/merge" }, never),
    /PREVIOUS_RELEASE_UNKNOWN: the pull request names no base commit/,
  );
});

test("a push to the integration branch is rolled back to what that branch held before it", () => {
  assert.equal(previousRelease({ event: "push", before: b, ref: `refs/heads/${INTEGRATION}` }, never), b);
  assert.equal(previousRelease({ event: "push", before: b, ref: "refs/heads/main" }, never), b);
  // A branch made by the push has no earlier commit: it is measured from the integration branch.
  assert.equal(
    previousRelease(
      { event: "push", before: "0".repeat(40), ref: `refs/heads/${INTEGRATION}` },
      () => `${c}\n`,
    ),
    c,
  );
});

test("any other branch is rolled back to where it leaves the integration branch", () => {
  assert.equal(
    previousRelease({ event: "push", before: b, ref: "refs/heads/claude/a-slice" }, () => `${c}\n`),
    c,
  );
  assert.equal(
    previousRelease({ event: "workflow_dispatch", ref: "refs/heads/claude/a-slice" }, () => c),
    c,
  );
  assert.throws(
    () =>
      previousRelease(
        { event: "push", before: b, ref: "refs/heads/claude/a-slice" },
        () => "fatal: no merge base",
      ),
    /shares no history with/,
  );
  assert.throws(
    () => previousRelease({ event: "schedule", ref: `refs/heads/${INTEGRATION}` }, never),
    /no previous release is named for a schedule event/,
  );
});
