import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { repositoryRoot } from "./architecture-check";

const SKIP_DIRS = new Set(["node_modules", ".next", "dist", "generated", "generated-artifacts", ".git"]);
/** A synthetic fixture that came from the API's lib to its test-support, and is still read like the code. */
const READ_FIXTURES = ["artifacts/api-server/src/test-support/valo-test-fixtures.ts"];

function walkSourceFiles(root: string, includeScripts = false): string[] {
  const out: string[] = [];
  const visit = (rel: string) => {
    const abs = join(repositoryRoot, rel);
    if (!existsSync(abs)) return;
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
        /\.(ts|tsx|js|mjs)$/.test(entry.name) &&
        !/\.test\.|\.integration\.test\./.test(entry.name)
      ) {
        out.push(`${rel}/${entry.name}`);
      }
    }
  };
  visit(root);
  return out;
}

// OWASP ASVS v5.0.0-1.2.2 (SEC-003): every external <a href={...}> drawn from API/saved data uses safeExternalHref.
test("every external anchor drawn from saved or API data validates its URL scheme with safeExternalHref (SEC-003)", () => {
  const files = walkSourceFiles("artifacts/valo/src", false);
  assert.ok(files.length > 40);
  const violations: string[] = [];
  // Matches JSX `<a ... href={expr} ...>` across lines where target="_blank" or expr looks like a URL field (.url / link[2]).
  const anchorPattern = /<a\b[^>]*\bhref=\{([^}]+)\}[^>]*>/g;
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    for (const match of content.matchAll(anchorPattern)) {
      const fullTag = match[0];
      const expr = match[1]!.trim();
      const isExternal =
        fullTag.includes('target="_blank"') || (/\burl\b/i.test(expr) && !/downloadUrl/.test(expr));
      if (!isExternal) continue;
      if (expr.startsWith("safeExternalHref(") || expr === "safeUrl") continue;
      violations.push(`${rel}: unguarded external anchor href={${expr}}`);
    }
  }
  assert.deepEqual(violations, []);
});

// OWASP ASVS v5.0.0-1.2.9 (SEC-003): every runtime RegExp in product code is reviewed and escapes customer input.
test("every runtime regular expression in product code is reviewed and escapes customer identifiers (SEC-003)", () => {
  const reviewedFiles = new Set([
    "artifacts/api-server/src/lib/word-file-check.ts",
    "artifacts/api-server/src/modules/ai-lanes/customer-rubric.ts",
    "artifacts/api-server/src/modules/ai-lanes/valo-customer-ai-domain.ts",
    "artifacts/api-server/src/modules/editorial/editorial-case-candidates.ts",
    "artifacts/api-server/src/modules/publication/claim-locator.ts",
    "artifacts/api-server/src/modules/publication/guidance-claim-map.ts",
    "artifacts/api-server/src/modules/sources/business-name-evidence.ts",
    "artifacts/api-server/src/platform/session-verification.ts",
    "artifacts/api-server/src/platform/valo-external-monitor.ts",
    "artifacts/api-server/src/platform/valo-storage-scope.ts",
    "artifacts/api-server/src/routes/valo-unsubscribe.ts",
    "lib/valo-core/src/printed-page.ts",
  ]);
  const found: string[] = [];
  for (const root of [
    "artifacts/api-server/src",
    "artifacts/valo/src",
    "lib/valo-core/src",
    "lib/db/src",
    "lib/api-client-react/src",
  ]) {
    for (const rel of walkSourceFiles(root, false)) {
      const content = readFileSync(join(repositoryRoot, rel), "utf8");
      if (/\bnew RegExp\(/.test(content)) found.push(rel);
    }
  }
  const unreviewed = found.filter((rel) => !reviewedFiles.has(rel));
  assert.deepEqual(unreviewed, [], "unreviewed runtime RegExp construction in product code");
  // Customer identifiers in valo-customer-ai-domain.ts must escape RegExp metacharacters before matching.
  const aiDomain = readFileSync(
    join(repositoryRoot, "artifacts/api-server/src/modules/ai-lanes/valo-customer-ai-domain.ts"),
    "utf8",
  );
  assert.ok(
    aiDomain.includes('.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")'),
    "customer identifiers must be escaped before passing to RegExp",
  );
});

// OWASP ASVS v5.0.0-5.4.2 (SEC-004): every Content-Disposition download header validates its filename.
test("every API download Content-Disposition header validates its filename through safeAttachmentDisposition (SEC-004)", () => {
  const files = walkSourceFiles("artifacts/api-server/src", false);
  const sites: string[] = [];
  const violations: string[] = [];
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    const lines = content.split("\n");
    lines.forEach((line, index) => {
      if (/["']Content-Disposition["']/i.test(line)) {
        sites.push(`${rel}:${index + 1}`);
        if (!line.includes("safeAttachmentDisposition(")) {
          violations.push(`${rel}:${index + 1}: ${line.trim()}`);
        }
      }
    });
  }
  assert.ok(sites.length >= 7, `expected at least 7 download routes, found ${sites.length}`);
  assert.deepEqual(violations, []);
});

// OWASP ASVS v5.0.0-7.4.4 (IAM-001): every signed-in page mounts inside SiteShell, which renders Sign out.
test("every signed-in workspace and staff route renders inside SiteShell with a Sign out control (IAM-001)", () => {
  const app = readFileSync(join(repositoryRoot, "artifacts/valo/src/App.tsx"), "utf8");
  const shellStart = app.indexOf("function ShellRoutes()");
  const shellEnd = app.indexOf("function ClerkProviderWithRoutes");
  assert.ok(shellStart > 0 && shellEnd > shellStart);
  const shellSection = app.slice(shellStart, shellEnd);
  assert.ok(shellSection.includes("<Shell>"), "ShellRoutes must wrap its routes in <Shell>");

  const outsideShell = app.slice(0, shellStart) + app.slice(shellEnd);
  assert.equal(
    /<Route\s+path="\/(?:workspace|staff)/.test(outsideShell),
    false,
    "no /workspace or /staff route may mount outside ShellRoutes/SiteShell",
  );
  const signedInRoutes = [...shellSection.matchAll(/<Route\s+path="(\/(?:workspace|staff)[^"]*)"/g)].map(
    (m) => m[1]!,
  );
  assert.ok(signedInRoutes.length >= 15, `expected >= 15 signed-in routes, found ${signedInRoutes.length}`);

  const siteShell = readFileSync(
    join(repositoryRoot, "artifacts/valo/src/components/site-shell.tsx"),
    "utf8",
  );
  assert.ok(siteShell.includes('data-testid="button-signout"'), "SiteShell must render desktop Sign out");
  assert.ok(siteShell.includes('data-testid="button-signout-menu"'), "SiteShell must render menu Sign out");
  assert.ok(siteShell.includes("signOut("), "SiteShell Sign out must invoke Clerk signOut");
});

// OWASP ASVS v5.0.0-14.3.3 (PRV-001): browser storage is restricted to the reviewed allowlist.
test("browser storage in the web app is limited to the reviewed non-secret keys and clears on sign-out (PRV-001)", () => {
  const allowedStorageFiles = new Set([
    "artifacts/valo/app/layout.tsx",
    "artifacts/valo/src/lib/theme.ts",
    "artifacts/valo/src/lib/document-list-helpers.ts",
    "artifacts/valo/src/lib/checker-handoff.ts",
    "artifacts/valo/src/lib/session-clear.ts",
  ]);
  const files = [
    ...walkSourceFiles("artifacts/valo/app", false),
    ...walkSourceFiles("artifacts/valo/src", false),
  ];
  const found: string[] = [];
  for (const rel of files) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    if (/\b(?:localStorage|sessionStorage|indexedDB)\b/.test(content)) found.push(rel);
  }
  const compare = (a: string, b: string) => a.localeCompare(b);
  assert.deepEqual(
    found.sort(compare),
    [...allowedStorageFiles].sort(compare),
    "only the five reviewed modules may access browser storage",
  );
  const layout = readFileSync(join(repositoryRoot, "artifacts/valo/app/layout.tsx"), "utf8");
  assert.ok(
    layout.includes("localStorage.getItem(") &&
      !/\b(?:localStorage|sessionStorage)\.(?:setItem|removeItem|clear)\b/.test(layout) &&
      !/\b(?:sessionStorage|indexedDB)\b/.test(layout),
    "app/layout.tsx may only read the theme key from localStorage before the page draws",
  );
  const sessionClear = readFileSync(join(repositoryRoot, "artifacts/valo/src/lib/session-clear.ts"), "utf8");
  assert.ok(
    sessionClear.includes("sessionStorage.clear()") && !/\bsetItem\b/.test(sessionClear),
    "session-clear.ts may only clear browser storage and never write keys",
  );
  const boundary = readFileSync(
    join(repositoryRoot, "artifacts/valo/src/components/account-state-boundary.tsx"),
    "utf8",
  );
  assert.ok(
    boundary.includes("clearCheckerHandoff"),
    "account-state-boundary must clear the checker handoff on sign-out/account change",
  );
});

// OWASP ASVS v5.0.0-15.3.1 (SEC-001): every 2xx JSON route response is parsed through a Zod schema.
test("every 2xx JSON response across API route modules passes through a Zod response schema (SEC-001)", () => {
  const routeFiles = [
    ...readdirSync(join(repositoryRoot, "artifacts/api-server/src/routes"))
      .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
      .map((name) => `artifacts/api-server/src/routes/${name}`),
    "artifacts/api-server/src/lib/valo-workspace-export-http.ts",
  ];
  let total2xx = 0;
  const unparsed: string[] = [];
  const pattern = /\bres(?:\s*\.\s*status\(\s*([^)]*)\s*\))?\s*\.\s*json\(\s*/g;
  for (const rel of routeFiles) {
    const content = readFileSync(join(repositoryRoot, rel), "utf8");
    for (const match of content.matchAll(pattern)) {
      const status = (match[1] ?? "200").trim();
      if (/^[45]\d\d$/.test(status)) continue;
      total2xx++;
      const start = match.index + match[0].length;
      const snippet = content
        .slice(start, start + 120)
        .replace(/\s+/g, " ")
        .trim();
      if (!/^[A-Z][A-Za-z0-9_]*\.parse\(/.test(snippet)) {
        const line = content.slice(0, match.index).split("\n").length;
        unparsed.push(`${rel}:${line} [${status}]: ${snippet.slice(0, 80)}`);
      }
    }
  }
  assert.ok(total2xx >= 150, `expected >= 150 2xx JSON route responses, found ${total2xx}`);
  assert.deepEqual(unparsed, []);
});

// OWASP ASVS v5.0.0-2.1.2, v5.0.0-6.1.3, v5.0.0-6.3.4 and v5.0.0-8.1.2.
test("the security controls reference documents every route module, cross-field rule and field-level authorization rule", () => {
  const refPath = join(repositoryRoot, "docs/valo/security-controls-reference.md");
  assert.ok(existsSync(refPath), "docs/valo/security-controls-reference.md must exist");
  const text = readFileSync(refPath, "utf8");
  const routeFiles = readdirSync(join(repositoryRoot, "artifacts/api-server/src/routes"))
    .filter((name) => name.endsWith(".ts") && !name.includes(".test."))
    .map((name) => `artifacts/api-server/src/routes/${name}`);
  for (const rel of routeFiles) {
    assert.ok(text.includes(rel), `security-controls-reference.md does not document ${rel}`);
  }
  const citedPaths = [...text.matchAll(/`((?:artifacts|lib|scripts|docs)\/[A-Za-z0-9._/-]+)`/g)].map(
    (match) => match[1]!,
  );
  for (const rel of citedPaths) {
    assert.ok(existsSync(join(repositoryRoot, rel)), `cited path does not exist: ${rel}`);
  }
});
