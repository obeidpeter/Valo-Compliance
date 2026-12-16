// OPS-008: names the release this change would be rolled back to, for the rollback job
// (docs/architecture/rollback.md).
//
//   node scripts/ops/previous_release.mjs >> "$GITHUB_ENV"
//
// prints VALO_PREVIOUS_RELEASE=<commit> for the event the workflow runs for, as the job's own
// settings give it (EVENT, BASE, BEFORE and REF):
// - a pull request: the commit of the branch it would merge into;
// - a push to the integration branch or to main: the commit that branch held before the push;
// - any other push, or a run asked for by hand: where the branch leaves the integration branch.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

export const INTEGRATION = "feature/valo-p0-foundation";
// main started with only a README. Pin the integration build used on development on 15 December,
// before the page timings and workspace indexes. Never resolve this comparison from a moving ref.
export const FIRST_MAIN_COMMIT = "650e60d855da5fab61b98f3ec7d89c4c29c7fc57";
export const FIRST_ROLLBACK_BASELINE = "8a7c0e8d5c75920091ca85597d0fe1f24d97f630";
const JOURNAL = "lib/db/drizzle/meta/_journal.json";
const COMMIT = /^[0-9a-f]{40}$/;
const NO_COMMIT = "0".repeat(40);

function firstMainRelease({ event, base, baseRef, before, ref }) {
  return (
    (event === "pull_request" && baseRef === "main" && base === FIRST_MAIN_COMMIT) ||
    (event === "push" && ref === "refs/heads/main" && before === FIRST_MAIN_COMMIT)
  );
}

// The first comparison must exercise the older application on an upgraded schema. Verify the
// journal order and timestamps here. expand-only checks the SQL and CI runs the older database job.
export function verifyFirstRollback(git) {
  const previous = FIRST_ROLLBACK_BASELINE;
  git("merge-base", "--is-ancestor", previous, "HEAD");
  git("cat-file", "-e", `${previous}:.github/workflows/valo-foundation.yml`);
  const entries = (ref) => JSON.parse(git("show", `${ref}:${JOURNAL}`)).entries;
  const before = entries(previous);
  const after = entries("HEAD");
  if (
    !Array.isArray(before) ||
    before.length !== 145 ||
    !Array.isArray(after) ||
    after.length <= before.length ||
    !isDeepStrictEqual(before, after.slice(0, before.length))
  )
    throw Error("PREVIOUS_RELEASE_UNKNOWN: expected the 145 reviewed migrations followed by new migrations");
}

export function previousRelease(context, mergeBase) {
  const { event, base, before, ref } = context;
  if (firstMainRelease(context)) return FIRST_ROLLBACK_BASELINE;
  if (event === "pull_request") {
    if (!COMMIT.test(base ?? ""))
      throw Error("PREVIOUS_RELEASE_UNKNOWN: the pull request names no base commit");
    return base;
  }
  if (event !== "push" && event !== "workflow_dispatch")
    throw Error(`PREVIOUS_RELEASE_UNKNOWN: no previous release is named for a ${event} event`);
  const released = [`refs/heads/${INTEGRATION}`, "refs/heads/main"].includes(ref);
  if (event === "push" && released && COMMIT.test(before ?? "") && before !== NO_COMMIT) return before;
  const found = mergeBase().trim();
  if (!COMMIT.test(found))
    throw Error(`PREVIOUS_RELEASE_UNKNOWN: this commit shares no history with ${INTEGRATION}`);
  return found;
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  try {
    const context = {
      event: process.env.EVENT,
      base: process.env.BASE,
      baseRef: process.env.BASE_REF,
      before: process.env.BEFORE,
      ref: process.env.REF,
    };
    const commit = previousRelease(context, () => git("merge-base", "HEAD", `origin/${INTEGRATION}`));
    if (firstMainRelease(context)) verifyFirstRollback(git);
    process.stdout.write(`VALO_PREVIOUS_RELEASE=${commit}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
