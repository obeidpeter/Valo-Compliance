import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { sha256 } from "@workspace/valo-core";
import { repositoryRoot } from "./architecture-check";

const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "generated", "generated-artifacts", ".git"]);
const PRODUCT_ROOTS = [
  "artifacts/api-server/src",
  "artifacts/valo/src",
  "artifacts/valo/middleware.ts",
  "lib/valo-core/src",
  "lib/db/src",
  "lib/db/scripts",
  "lib/api-client-react/src",
];
/** A synthetic fixture that came from the API's lib to its test-support, and is still read like the code. */
const READ_FIXTURES = ["artifacts/api-server/src/test-support/valo-test-fixtures.ts"];

function walkProductFiles(roots: readonly string[], includeScripts = false): string[] {
  const out: string[] = [];
  const visit = (rel: string) => {
    const abs = join(repositoryRoot, rel);
    if (!existsSync(abs)) return;
    if (!rel.endsWith(".ts") && !rel.endsWith(".tsx") && !rel.endsWith(".js") && !rel.endsWith(".mjs")) {
      for (const entry of readdirSync(abs, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (SKIP_DIRS.has(entry.name)) continue;
          if (
            !includeScripts &&
            (entry.name === "scripts" || entry.name === "test-support") &&
            rel.startsWith("artifacts/api-server")
          ) {
            out.push(...READ_FIXTURES.filter((path) => path.startsWith(`${rel}/${entry.name}/`)));
            continue;
          }
          visit(`${rel}/${entry.name}`);
        } else if (
          /\.(ts|tsx|js|mjs|py)$/.test(entry.name) &&
          !/\.test\.|\.integration\.test\./.test(entry.name)
        ) {
          out.push(`${rel}/${entry.name}`);
        }
      }
    } else {
      out.push(rel);
    }
  };
  for (const root of roots) visit(root);
  return out;
}

// OWASP ASVS v5.0.0-11.1.2 and v5.0.0-11.2.2 (SEC-002).
test("the cryptography inventory documents every key, algorithm and migration plan, and every cited path exists (SEC-002)", () => {
  const inventoryPath = join(repositoryRoot, "docs/valo/cryptography-inventory.md");
  assert.ok(existsSync(inventoryPath), "docs/valo/cryptography-inventory.md must exist");
  const text = readFileSync(inventoryPath, "utf8");
  for (const required of [
    "SESSION_SECRET",
    "VALO_PRIVACY_KEYRING",
    "valo_scope_keys",
    "PAYSTACK_WEBHOOK_SECRET",
    "VALO_EMAIL_WEBHOOK_SECRET",
    "VALO_RECOVERY_CONTROL_KEY_FILE",
    "VALO_RESTIC_PASSWORD",
    "SCRAM-SHA-256",
    "HMAC-SHA-256",
    "HMAC-SHA-512",
    "SHA-256",
    "crypto.getRandomValues",
    "Algorithm migration and re-protection plan",
  ]) {
    assert.ok(text.includes(required), `cryptography inventory is missing ${required}`);
  }
  const citedPaths = [...text.matchAll(/`((?:artifacts|lib|scripts|docs)\/[A-Za-z0-9._/-]+)`/g)].map(
    (match) => match[1]!,
  );
  assert.ok(citedPaths.length >= 20, "inventory should cite concrete repository paths");
  for (const rel of citedPaths) {
    assert.ok(existsSync(join(repositoryRoot, rel)), `cited path does not exist: ${rel}`);
  }
});

// OWASP ASVS v5.0.0-11.2.1 and v5.0.0-11.4.1 (SEC-002).
test("product code uses only Node crypto and PostgreSQL with SHA-256 or SHA-512, with no custom crypto or weak security hash (SEC-002)", () => {
  const bannedPackages = new Set([
    "crypto-js",
    "js-md5",
    "md5",
    "sha1",
    "js-sha1",
    "node-forge",
    "sjcl",
    "bcryptjs",
    "tweetnacl",
  ]);
  for (const pkgPath of [
    "package.json",
    "artifacts/api-server/package.json",
    "artifacts/valo/package.json",
    "lib/valo-core/package.json",
    "lib/db/package.json",
    "scripts/package.json",
  ]) {
    const pkg = JSON.parse(readFileSync(join(repositoryRoot, pkgPath), "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const allDeps = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    for (const dep of allDeps) {
      assert.equal(bannedPackages.has(dep), false, `${pkgPath} depends on banned crypto package ${dep}`);
    }
  }

  const files = walkProductFiles(PRODUCT_ROOTS, false);
  assert.ok(files.length > 50);
  const weakHashViolations: string[] = [];
  const allowedSqlMd5 = new Set(["artifacts/api-server/src/lib/valo-export-retention-inventory.ts"]);
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    for (const match of content.matchAll(/\bcreate(?:Hash|Hmac)\(\s*["'`]([^"'`]+)["'`]/g)) {
      const alg = match[1]!.toLowerCase();
      if (alg !== "sha256" && alg !== "sha512") {
        weakHashViolations.push(`${rel}: disallowed algorithm ${alg}`);
      }
    }
    if (/\bcreate(?:Cipher|Decipher)(?:iv)?\s*\(/i.test(content)) {
      weakHashViolations.push(`${rel}: custom symmetric cipher usage not in inventory`);
    }
    if (/\bmd5\s*\(/i.test(content) && !allowedSqlMd5.has(rel)) {
      weakHashViolations.push(`${rel}: unexpected md5() call`);
    }
  }
  assert.deepEqual(weakHashViolations, []);
});

// OWASP ASVS v5.0.0-11.4.3 (SEC-002).
test("integrity hash helpers across publication, privacy and storage emit SHA-256 digests (SEC-002)", () => {
  const sample = "valo-integrity-check-v1";
  const expected = createHash("sha256").update(sample).digest("hex");
  assert.equal(sha256(sample), expected);
  assert.match(sha256(sample), /^[0-9a-f]{64}$/);
  assert.equal(sha256(new TextEncoder().encode(sample)), expected);

  // Every integrity hash call inside publication, privacy, sources and storage uses sha256.
  const integrityRoots = [
    "artifacts/api-server/src/modules/publication",
    "artifacts/api-server/src/modules/privacy",
    "artifacts/api-server/src/modules/sources",
    "artifacts/api-server/src/platform",
    "lib/valo-core/src",
  ];
  const files = walkProductFiles(integrityRoots, false);
  let hashCount = 0;
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    for (const match of content.matchAll(/\bcreateHash\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
      hashCount++;
      assert.equal(match[1], "sha256", `${rel} integrity hash must be sha256`);
    }
  }
  assert.ok(hashCount >= 15, `expected at least 15 integrity hash call sites, found ${hashCount}`);
});

// OWASP ASVS v5.0.0-11.2.3 and v5.0.0-13.2.3 (SEC-002, SEC-006).
test("key and database login validators enforce minimum lengths and refuse default or reused passwords (SEC-002, SEC-006)", async () => {
  // 1. Key length >= 32 enforced in SESSION_SECRET / VALO_PRIVACY_KEYRING validators.
  for (const rel of [
    "artifacts/api-server/src/lib/valo-quota-policy.ts",
    "artifacts/api-server/src/lib/valo-privacy-keys.ts",
    "artifacts/api-server/src/lib/valo-security-signals.ts",
  ]) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    assert.match(content, /length\s*<\s*32/, `${rel} must enforce >= 32 character minimum key length`);
  }

  // 2. Database login scripts all call assertLoginPassword and enforce >= 24 printable ASCII,
  //    rejecting low-entropy, default/placeholder and DATABASE_URL-reused passwords.
  for (const script of [
    "lib/db/scripts/workspace-login.mjs",
    "lib/db/scripts/publisher-login.mjs",
    "lib/db/scripts/drafter-login.mjs",
    "lib/db/scripts/reviewer-login.mjs",
    "lib/db/scripts/service-login.mjs",
  ]) {
    const content = readFileSync(join(repositoryRoot, script), "utf8");
    assert.ok(
      content.includes("assertLoginPassword("),
      `${script} must validate password with assertLoginPassword`,
    );
  }

  const loginModuleUrl = pathToFileURL(join(repositoryRoot, "lib/db/scripts/workspace-login.mjs")).href;
  const loginMod = (await import(loginModuleUrl)) as {
    assertLoginPassword: (settingName: string, password: string | undefined, databaseUrl?: string) => void;
  };
  const ownerValue = "owner-" + randomBytes(12).toString("hex");
  const distinctValue = "login-" + randomBytes(12).toString("hex");
  const ownerUrl = `postgresql://owner:${ownerValue}@127.0.0.1:5432/valo`;
  assert.doesNotThrow(() => loginMod.assertLoginPassword("VALO_TEST_PASSWORD", distinctValue, ownerUrl));
  const pad = randomBytes(9).toString("hex");
  for (const [label, bad] of [
    ["empty", ""],
    ["too short", "short-value-123"],
    ["whitespace", `valid_length_with space_${pad}`],
    ["low entropy", "a".repeat(28)],
    ["default word", `my-super-long-password-${pad}`],
    ["postgres default", `postgres_cluster_login_${pad}`],
    ["changeme placeholder", `changeme_before_prod_${pad}`],
    ["reused DATABASE_URL password", ownerValue],
  ] as const) {
    assert.throws(
      () => loginMod.assertLoginPassword("VALO_TEST_PASSWORD", bad, ownerUrl),
      Error,
      `should refuse ${label}`,
    );
  }
});

// OWASP ASVS v5.0.0-12.3.2 (SEC-002).
test("no product code disables TLS certificate verification (SEC-002)", () => {
  const files = walkProductFiles([...PRODUCT_ROOTS, "scripts/ops"], true);
  assert.ok(files.length > 50);
  const violations: string[] = [];
  const patterns: readonly [string, RegExp][] = [
    ["rejectUnauthorized: false", /rejectUnauthorized\s*:\s*false/],
    ["NODE_TLS_REJECT_UNAUTHORIZED", /NODE_TLS_REJECT_UNAUTHORIZED/],
    ["verify=False", /verify\s*=\s*False/],
    ["unverified SSL context", /_create_unverified_context/],
    ["curl insecure flag", /\bcurl\b[^\n]*(?:\s-k\b|--insecure)/],
  ];
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    // The catalogue operator stops before connecting if certificate verification has been disabled.
    // Only that exact throwing statement is safe. Every other use of the setting is still reported.
    const checked =
      rel.replaceAll("\\", "/") === "scripts/ops/catalogue_carry_target.mjs"
        ? content.replace(
            /^\s*if \(env\.NODE_TLS_REJECT_UNAUTHORIZED === "0"\) throw new Error\("VERIFIED_DATABASE_TLS_REQUIRED"\);\s*$/m,
            "",
          )
        : content;
    for (const [label, pattern] of patterns) {
      if (pattern.test(checked)) violations.push(`${rel}: ${label}`);
    }
  }
  assert.deepEqual(violations, []);
});
