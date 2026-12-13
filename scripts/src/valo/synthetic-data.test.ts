import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { repositoryRoot } from "./architecture-check";

// OPS-001: "Use development, staging and production with distinct databases, storage
// namespaces/buckets, identity instances, PSP modes and secrets", accepted when "no live personal
// data is seeded into dev; integration tests cannot charge production accounts". Merchant calls
// refuse a live key (valo-paystack-contract.test.ts); these tests cover the data that tests,
// fixtures, operator scripts and migrations put into a test or development database.

const tracked = () =>
  execFileSync("git", ["ls-files", "-z"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
const read = (path: string) => readFileSync(join(repositoryRoot, path), "utf8");

// These are the already-public candidate files, not an approval of the wording or a release.
// Normalize checkout line endings so Windows and Linux verify the same SHA-256 values.
const historicalTemplates = {
  "additional-template-candidates-a.md": "0659f3e1f035277a16c37f7876042199aeaf49e836b8f0f97ae694f7db812306",
  "additional-template-candidates-b.md": "6e5d39fb2f6480ef1ae198c19561b9dfc932f1dee4b7cf97494a6dac3ed21889",
  "commercial-template-candidates.md": "5f6ac775542a776f08f1a55505d7b5333ef9e1787fc47aad846948e730bfb963",
  "employment-template-candidates.md": "716037213d047dbbafd4ce4124e538c9aa4adc9a354c91eceac0e266a418e90c",
  "governance-safety-template-candidates.md":
    "5a13329b1421103e2b7ea81c2d5e2c9cd43f4f7853b2bb42b0fedc27eb354dc5",
  "operational-template-candidates.md": "07b23152ea8f3588644b5f996bc900a6fb5942022b61605ce8565a21c7d3494c",
  "operational-template-revisions.md": "f0a427d404b8fc4d2c09b6444ca01760ac221836f52d8781dadc4248237ec664",
  "privacy-template-candidates.md": "371c85bb8942cb046204ba8e4c27c69df032225590deabea82dc9a2b574a5bf9",
};

function candidateMaster(path: string, text: string) {
  if (/template|premium|(?:^|[/_. -])tpl[-_ ]?\d+/i.test(path)) return true;
  if (/\.(?:doc[xm]?|dot[xm]?|odt|ott|rtf|xls[xmb]?|xlt[xm]?|ods|ots|pages)$/i.test(path)) return true;
  // Official source evidence includes PDFs. It remains separate from template drafts.
  if (/\.pdf$/i.test(path) && !path.startsWith("source-evidence/")) return true;
  return /^[ \t]*#{1,6}[ \t]+.*\bTPL-\d+\b/im.test(text);
}

test("template candidates stay at their historical baseline and new masters remain private", () => {
  const folder = "docs/content-candidates/";
  const actual: Record<string, string> = {};
  for (const file of tracked()) {
    if (!file.startsWith(folder)) continue;
    const name = file.slice(folder.length);
    const text = /\.(?:md|mdx|txt)$/i.test(name) ? read(file).replaceAll("\r\n", "\n") : "";
    if (candidateMaster(name, text)) actual[name] = createHash("sha256").update(text).digest("hex");
  }
  assert.deepEqual(
    actual,
    historicalTemplates,
    "Keep new template masters in private storage and use synthetic fixtures for tests.",
  );
});

test("candidate checks catch renamed drafts while allowing guidance and public source material", () => {
  for (const path of [
    "new-template.md",
    "paid/premium-copy.md",
    "incoming/TPL-41.json",
    "supplier/terms.DOCX",
    "pricing.xlsx",
    "draft.pdf",
  ])
    assert.equal(candidateMaster(path, ""), true, path);
  assert.equal(candidateMaster("new.md", "## TPL-41 — Synthetic example"), true);
  assert.equal(candidateMaster("guide.md", "See TPL-41 for an example."), false);
  assert.equal(candidateMaster("source-evidence/official.pdf", ""), false);
});

/** Files whose data can reach a database: tests, fixtures, test support, operator scripts, migrations. */
function seedingFiles() {
  return tracked().filter(
    (file) =>
      /\.(ts|tsx|mjs|js|py|sh|json|sql)$/.test(file) &&
      !file.startsWith("docs/") &&
      !file.includes("/generated/") &&
      (/\.test\./.test(file) ||
        /fixture/i.test(file) ||
        file.includes("/test-support/") ||
        file.includes("/scripts/") ||
        file.startsWith("scripts/") ||
        file.startsWith("lib/db/drizzle/")),
  );
}

/**
 * Files where text at a domain that is not reserved is a URL's credentials, not an address, keyed
 * by file and domain. This file names the domain alone, so the scan never matches itself.
 */
const NOT_ADDRESSES: Record<string, string> = {
  "artifacts/api-server/src/platform/valo-external-monitor.test.ts hc-ping.com":
    "a monitor URL carrying credentials, which the external monitor check must refuse",
  "artifacts/api-server/src/platform/session-verification.test.ts gmail.com":
    "an address at a domain not reserved for testing, which staging's sign-in must refuse; it is only compared",
  "artifacts/api-server/src/lib/valo-managed-session.test.ts gmail.com":
    "an address at a domain not reserved for testing, which staging's staff sign-in must refuse; it is only compared",
};

test("development data is synthetic: every address in tests, fixtures, operator scripts and migrations uses a reserved domain", () => {
  const files = seedingFiles();
  assert.ok(files.length > 300, "the tests, fixtures, scripts and migrations were listed");
  // A local part right after "/", ":" or "." belongs to a URL's credentials or a longer token.
  const address = /(?<![\w/:.%+-])[A-Za-z0-9._%+-]+@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})\b/g;
  // Names reserved by RFC 2606 and RFC 6761, which never reach a real mailbox.
  const reserved = /(^|\.)(example\.(com|org|net)|test|example|invalid|localhost)$/i;
  let addresses = 0;
  const real: string[] = [];
  for (const file of files)
    for (const match of read(file).matchAll(address)) {
      addresses++;
      if (!reserved.test(match[1]!) && !(`${file} ${match[1]!.toLowerCase()}` in NOT_ADDRESSES))
        real.push(`${file}: ${match[0]}`);
    }
  assert.ok(addresses > 50, "addresses were found");
  assert.deepEqual(real, [], "use an address at example.invalid, example.test or example.com");
  for (const key of Object.keys(NOT_ADDRESSES)) {
    const [file, domain] = key.split(" ");
    assert.ok(read(file!).includes(`@${domain!}`), `remove the stale exception: ${key}`);
  }
});

/** Operator scripts that name Clerk's secret key: a journey reads the operator's own, a drill writes one. */
const clerkScripts = () =>
  tracked().filter(
    (file) =>
      file.startsWith("artifacts/api-server/src/scripts/") &&
      file.endsWith(".ts") &&
      read(file).includes("CLERK_SECRET_KEY"),
  );
const readsOperatorKey = (file: string) => read(file).includes("process.env.CLERK_SECRET_KEY");

test("the operator journeys that sign customers in refuse to run without a Clerk test key", () => {
  const journeys = clerkScripts().filter(readsOperatorKey);
  assert.ok(journeys.length >= 3, "the journeys were found");
  // Each throws unless it runs in development, outside a deployment, with a Clerk test key.
  for (const file of journeys) {
    const source = read(file);
    assert.match(source, /!process\.env\.CLERK_SECRET_KEY\?\.startsWith\("sk_test_"\) \|\|/, file);
    assert.match(source, /process\.env\.NODE_ENV !== "development" \|\|/, file);
    assert.match(source, /process\.env\.REPLIT_DEPLOYMENT \|\|/, file);
  }
});

test("a drill that starts the API gives it only a synthetic Clerk test key of its own, and none of the operator's environment", () => {
  const drills = clerkScripts().filter((file) => !readsOperatorKey(file));
  assert.ok(
    drills.includes("artifacts/api-server/src/scripts/staging-rehearsal-drill.ts"),
    "the drills were found",
  );
  for (const file of drills) {
    const source = read(file);
    // Every mention of the key is a literal test key that says it is synthetic.
    for (const [, value] of source.matchAll(/CLERK_SECRET_KEY\b(.{0,48})/g))
      assert.match(value!, /^: "sk_test_synthetic[a-z0-9-]*",/, file);
    // The processes it starts are given no copy of its own environment, where an operator's key could be.
    assert.doesNotMatch(source, /\.\.\.process\.env\b/, file);
  }
});
