import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { repositoryRoot } from "../repository";
import { WEB, isProductSource, lineOf, parse, posixJoin, posixRelative, sourceFiles } from "./shared";

const CLERK = /^@clerk\//;

type WebFile = { client: boolean; imports: { specifier: string; line: number; dynamic: boolean }[] };

/** Each web app product file's value imports (type-only ones carry no code) and whether it is a
 * "use client" file, keyed by repository-relative path. */
function webFiles(root: string): Map<string, WebFile> {
  const files = new Map<string, WebFile>();
  for (const dir of ["src", "app"])
    for (const full of sourceFiles(join(root, WEB, dir), isProductSource)) {
      const path = posixRelative(root, full);
      const source = parse(path, readFileSync(full, "utf8"));
      const first = source.statements[0];
      const client =
        !!first &&
        ts.isExpressionStatement(first) &&
        ts.isStringLiteral(first.expression) &&
        first.expression.text === "use client";
      const imports: WebFile["imports"] = [];
      const add = (literal: ts.Node, dynamic: boolean) => {
        if (ts.isStringLiteral(literal))
          imports.push({ specifier: literal.text, line: lineOf(source, literal.getStart()), dynamic });
      };
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node)) {
          const clause = node.importClause;
          const typeOnly =
            !!clause &&
            (clause.isTypeOnly ||
              (!clause.name &&
                !!clause.namedBindings &&
                ts.isNamedImports(clause.namedBindings) &&
                clause.namedBindings.elements.length > 0 &&
                clause.namedBindings.elements.every((element) => element.isTypeOnly)));
          if (!typeOnly) add(node.moduleSpecifier, false);
        } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly)
          add(node.moduleSpecifier, false);
        else if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments[0]
        )
          add(node.arguments[0], true);
        ts.forEachChild(node, visit);
      };
      visit(source);
      files.set(path, { client, imports });
    }
  return files;
}

/** The files of a walk of the web app where the server code of the public pages starts. */
const entriesOf = (files: Map<string, WebFile>) =>
  [...files.keys()].filter(
    (path) =>
      path.startsWith(`${WEB}src/server/`) ||
      path.startsWith(`${WEB}app/(public)/`) ||
      path === `${WEB}app/layout.tsx` ||
      path === `${WEB}app/sitemap.ts`,
  );

/** Where the server code of the public pages starts: the server-only folder, the public routes, the
 * root layout and the sitemap. */
export function publicServerEntries(root = repositoryRoot): string[] {
  return entriesOf(webFiles(root));
}

/**
 * public-server (decision 0011): a server-rendered public page holds only what any anonymous visitor
 * may see, and the identity provider runs in the browser alone.
 *
 * - The server code a public page runs (its route files and what they import, up to a "use client"
 *   file) imports neither the identity SDK (`@clerk/*`) nor the browser's API client
 *   (`@workspace/api-client-react`), whose base address and token getter are module-level settings
 *   that every request on a server would share. It reads the API through src/server/public-api.ts.
 * - A "use client" island such a page renders, and every file it imports, loads the identity SDK only
 *   with import(), after the page is interactive: an island's module code also runs in the server's
 *   render, and the content must not wait for the SDK. Files an island loads with import() are not
 *   part of the page's first render, so they are not checked.
 */
export function publicServerViolations(root = repositoryRoot): string[] {
  const files = webFiles(root);
  const resolveWeb = (from: string, specifier: string) => {
    const base = specifier.startsWith("@/")
      ? posixJoin(WEB, "src", specifier.slice(2))
      : specifier.startsWith(".")
        ? posixJoin(dirname(from), specifier)
        : undefined;
    if (!base) return undefined;
    return [
      `${base}.ts`,
      `${base}.tsx`,
      posixJoin(base, "index.ts"),
      posixJoin(base, "index.tsx"),
      base,
    ].find((p) => files.has(p));
  };
  const violations = new Set<string>();
  const seen = new Set<string>();
  const visit = (path: string, mode: "server" | "island") => {
    if (seen.has(`${mode} ${path}`)) return;
    seen.add(`${mode} ${path}`);
    for (const { specifier, line, dynamic } of files.get(path)?.imports ?? []) {
      const target = resolveWeb(path, specifier);
      if (!target) {
        if (mode === "server" && (CLERK.test(specifier) || specifier === "@workspace/api-client-react"))
          violations.add(
            `${path}:${line} public-server server code of a public page imports ${specifier}; read the API through src/server/public-api.ts, as an anonymous visitor`,
          );
        else if (mode === "island" && CLERK.test(specifier) && !dynamic)
          violations.add(
            `${path}:${line} public-server an island of a public page imports ${specifier} as it loads; load it with import() once the page is interactive`,
          );
        continue;
      }
      if (mode === "island" && dynamic) continue;
      visit(target, files.get(target)!.client ? "island" : mode);
    }
  };
  for (const entry of entriesOf(files)) visit(entry, files.get(entry)!.client ? "island" : "server");
  return [...violations].sort();
}

/** The one file of the web app that writes dates, times, amounts and counts. */
export const WEB_FORMATTER = `${WEB}src/lib/format.ts`;
const LOCALE_METHODS = new Set(["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]);
const INTL_FORMATS = new Set(["DateTimeFormat", "NumberFormat", "RelativeTimeFormat"]);

/**
 * web-formatting (NFR-008): the web app writes dates, times, amounts and counts through
 * src/lib/format.ts alone: on a Lagos clock, the month as a word, amounts in naira. A file that calls
 * toLocaleString, toLocaleDateString or toLocaleTimeString, or uses Intl.DateTimeFormat,
 * Intl.NumberFormat or Intl.RelativeTimeFormat, writes them its own way: in the viewer's own locale
 * and time zone, or differently on the server and in the browser.
 */
export function webFormattingViolations(path: string, text: string): string[] {
  if (path === WEB_FORMATTER) return [];
  const source = parse(path, text);
  const violations: string[] = [];
  const flag = (node: ts.Node, what: string) =>
    violations.push(
      `${path}:${lineOf(source, node.getStart())} web-formatting ${what} writes a date, amount or count its own way; use src/lib/format.ts`,
    );
  const visit = (node: ts.Node) => {
    if (ts.isPropertyAccessExpression(node)) {
      const name = node.name.text;
      if (LOCALE_METHODS.has(name) && ts.isCallExpression(node.parent) && node.parent.expression === node)
        flag(node.name, `${name}()`);
      else if (INTL_FORMATS.has(name) && ts.isIdentifier(node.expression) && node.expression.text === "Intl")
        flag(node, `Intl.${name}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function webFormattingReport(root = repositoryRoot): string[] {
  return ["src", "app"].flatMap((dir) =>
    sourceFiles(join(root, WEB, dir), isProductSource).flatMap((file) =>
      webFormattingViolations(posixRelative(root, file), readFileSync(file, "utf8")),
    ),
  );
}
