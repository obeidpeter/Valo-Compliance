import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { repositoryRoot } from "../repository";
import {
  SOURCE_ROOTS,
  WEB,
  isProductSource,
  libraryDirs,
  lineOf,
  parse,
  parseTsx,
  posixPath,
  posixRelative,
  productSourceUnder,
  sourceFiles,
} from "./shared";

function commentsIn(source: ts.SourceFile, node: ts.Node): string {
  const text = source.getFullText();
  const ranges = [
    ...(ts.getLeadingCommentRanges(text, node.getFullStart()) ?? []),
    ...(ts.getTrailingCommentRanges(text, node.getEnd()) ?? []),
  ];
  const own = node.getText(source);
  const inside = own.match(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g) ?? [];
  return [...ranges.map((r) => text.slice(r.pos, r.end)), ...inside].join("\n");
}

/** The statement containing a node, whose leading comments explain the whole statement. */
function enclosingStatement(node: ts.Node): ts.Node {
  let current = node;
  while (
    current.parent &&
    !ts.isBlock(current.parent) &&
    !ts.isSourceFile(current.parent) &&
    !ts.isCaseClause(current.parent) &&
    !ts.isDefaultClause(current.parent)
  )
    current = current.parent;
  return current;
}

/** Returns silent-catch violations for one source text. */
export function silentCatchViolations(path: string, text: string): string[] {
  const source = parseTsx(path, text);
  const violations: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCatchClause(node)) {
      const explained = commentsIn(source, node.block).trim().length > 0;
      if (node.block.statements.length === 0 && !explained)
        violations.push(
          `${path}:${lineOf(source, node.getStart(source))} silent-catch empty catch block needs a comment explaining why the error is ignored`,
        );
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "catch" &&
      node.arguments.length === 1
    ) {
      const handler = node.arguments[0]!;
      if (
        (ts.isArrowFunction(handler) || ts.isFunctionExpression(handler)) &&
        handler.parameters.length === 0
      ) {
        const body = handler.body;
        const empty =
          (ts.isBlock(body) && body.statements.length === 0) ||
          (!ts.isBlock(body) &&
            (body.kind === ts.SyntaxKind.UndefinedKeyword ||
              (ts.isIdentifier(body) && body.text === "undefined") ||
              body.kind === ts.SyntaxKind.NullKeyword));
        if (empty && !commentsIn(source, enclosingStatement(node)).trim())
          violations.push(
            `${path}:${lineOf(source, node.getStart(source))} silent-catch .catch handler discards the rejection without an explanatory comment`,
          );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function silentCatchReport(root = repositoryRoot): string[] {
  return SOURCE_ROOTS.flatMap((dir) =>
    sourceFiles(join(root, dir), isProductSource).flatMap((file) =>
      silentCatchViolations(posixRelative(root, file), readFileSync(file, "utf8")),
    ),
  );
}

/**
 * The places that hand a browser HTML, each with why what it hands over cannot run (SEC-003,
 * docs/architecture/hostile-input.md, part 4). The linter's react/no-danger keeps raw HTML out of JSX.
 */
export const RAW_HTML_ENTRIES: Record<string, string> = {};
const HTML_PROPERTIES = new Set(["innerHTML", "outerHTML"]);
const HTML_METHODS = new Set(["insertAdjacentHTML", "createContextualFragment", "setContent"]);

/** Each place a file puts text into a page as HTML, or hands a browser HTML. */
function htmlSinks(path: string, text: string) {
  const source = parse(path, text);
  const found: { line: number; what: string }[] = [];
  const add = (node: ts.Node, what: string) => found.push({ line: lineOf(source, node.getStart()), what });
  const visit = (node: ts.Node) => {
    if (
      ts.isBinaryExpression(node) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
      ts.isPropertyAccessExpression(node.left) &&
      HTML_PROPERTIES.has(node.left.name.text)
    )
      add(node.left.name, node.left.name.text);
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const name = node.expression.name.text;
      if (HTML_METHODS.has(name)) add(node.expression.name, `${name}()`);
      else if (
        (name === "write" || name === "writeln") &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "document"
      )
        add(node.expression.name, `document.${name}()`);
    }
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && /^srcdoc$/i.test(node.name.text))
      add(node.name, node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * raw-html (SEC-003): product code puts no text into a page as HTML, and hands a browser HTML only in
 * the reviewed places above. Valo has no rich text: every text a person types is drawn as text.
 */
export function rawHtmlViolations(
  path: string,
  text: string,
  entries: Record<string, string> = RAW_HTML_ENTRIES,
): string[] {
  if (entries[path] !== undefined) return [];
  return htmlSinks(path, text).map(
    ({ line, what }) =>
      `${path}:${line} raw-html ${what} puts text into a page as HTML; draw it as text, or add a reviewed entry`,
  );
}

export function rawHtmlReport(root = repositoryRoot): string[] {
  const files = productSourceUnder(root, [
    "artifacts/api-server/src",
    `${WEB}src`,
    `${WEB}app`,
    ...libraryDirs(root),
  ]);
  const violations = files.flatMap((file) =>
    rawHtmlViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
  // A reviewed entry that hands a browser no HTML any more is taken out, so the list stays true.
  for (const path of Object.keys(RAW_HTML_ENTRIES)) {
    const full = join(root, path);
    if (!statSync(full, { throwIfNoEntry: false }) || !htmlSinks(path, readFileSync(full, "utf8")).length)
      violations.push(`${path} raw-html is reviewed, but hands a browser no HTML; take it off the list`);
  }
  return violations;
}

/**
 * The places that build SQL text while the program runs, each with how many there are and why the text
 * cannot come from a request (SEC-003, docs/architecture/hostile-input.md, part 4). Everywhere else,
 * values reach the database as parameters, through Drizzle or its `sql` template.
 */
export const RAW_SQL_ENTRIES: Record<string, { texts: number; reason: string }> = {
  "artifacts/api-server/src/modules/ai-lanes/inference-history-loader.ts": {
    texts: 1,
    reason: "names one of two AI run tables from a fixed list",
  },
  "artifacts/api-server/src/modules/ai/inference-allocation-package.ts": {
    texts: 9,
    reason:
      "the inference ledger's schema name, checked against ^[a-z_][a-z0-9_]*$ before any query names it",
  },
  "artifacts/api-server/src/modules/ai/inference-batch-dispatch.ts": {
    texts: 4,
    reason:
      "the inference ledger's schema name, checked against ^[a-z_][a-z0-9_]*$ before any query names it",
  },
  "artifacts/api-server/src/modules/ai/inference-budget-store.ts": {
    texts: 6,
    reason:
      "the inference ledger's schema name, checked against ^[a-z_][a-z0-9_]*$ before any query names it",
  },
  "artifacts/api-server/src/modules/editorial/editorial-lifecycle-sandbox.ts": {
    texts: 2,
    reason: "names a disposable development database made from a random UUID",
  },
  "artifacts/api-server/src/modules/editorial/editorial-permission-evaluation.ts": {
    texts: 1,
    reason: "sets a role from the fixed list editorialRestrictedRoles",
  },
  "artifacts/api-server/src/modules/recovery/valo-recovery-erasure.ts": {
    texts: 3,
    reason:
      "names tables from a fixed list, and columns read from pg_attribute and checked against ^[a-z_]+$",
  },
  "artifacts/api-server/src/scripts/apply-refund-lifecycle.ts": {
    texts: 1,
    reason: "an operator command that applies the SQL of a committed migration file",
  },
  "artifacts/api-server/src/scripts/customer-experience-journey.ts": {
    texts: 1,
    reason: "removes a synthetic workspace's rows over a fixed list of tables",
  },
  "artifacts/api-server/src/scripts/inference-dispatch-crash-child.ts": {
    texts: 1,
    reason: "names an isolated ledger schema checked against ^finite_[a-f0-9]{32}$",
  },
  "artifacts/api-server/src/scripts/isolated-recovery.ts": {
    texts: 2,
    reason: "counts rows in tables from the recovery drill's fixed list",
  },
  "artifacts/api-server/src/scripts/privacy-case-proof.ts": {
    texts: 1,
    reason: "removes a synthetic workspace's rows over a fixed list of tables",
  },
  "artifacts/api-server/src/scripts/zod-upgrade-proof.ts": {
    texts: 1,
    reason: "removes a synthetic workspace's rows over a fixed list of tables",
  },
  "lib/db/src/index.ts": {
    texts: 1,
    reason: "writes the scope key's validity, a constant interval",
  },
};

/** Each place a file builds SQL text while the program runs: `sql.raw` of anything but a fixed string,
 * and a query whose text is a template with substitutions or a joined string. Text built elsewhere and
 * passed by name is not read here. */
function sqlTexts(path: string, text: string) {
  const source = parse(path, text);
  const found: { line: number; what: string }[] = [];
  const built = (node: ts.Expression | undefined) =>
    node !== undefined &&
    (ts.isTemplateExpression(node) ||
      (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken));
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const [first] = node.arguments;
      const name = node.expression.name.text;
      if (
        name === "raw" &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "sql" &&
        !(first && (ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)))
      )
        found.push({ line: lineOf(source, node.getStart()), what: "sql.raw()" });
      else if (name === "query" && built(first))
        found.push({ line: lineOf(source, node.getStart()), what: "a query built from text" });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/**
 * raw-sql (SEC-003): product code builds no SQL text while the program runs, but in the reviewed places
 * above, each with as many such texts as its entry gives.
 */
export function rawSqlViolations(path: string, text: string): string[] {
  const found = sqlTexts(path, text);
  const entry = RAW_SQL_ENTRIES[path];
  if (entry && entry.texts === found.length) return [];
  if (entry)
    return [
      `${path} raw-sql builds ${found.length} SQL text(s) while it runs; its review lists ${entry.texts}, so review the change`,
    ];
  return found.map(
    ({ line, what }) =>
      `${path}:${line} raw-sql ${what} builds SQL from text; pass values as parameters, or add a reviewed entry`,
  );
}

export function rawSqlReport(root = repositoryRoot): string[] {
  const files = productSourceUnder(root, ["artifacts/api-server/src", ...libraryDirs(root)]);
  const read = new Set(files.map((file) => posixRelative(root, file)));
  const violations = files.flatMap((file) =>
    rawSqlViolations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
  for (const path of Object.keys(RAW_SQL_ENTRIES))
    if (!read.has(path))
      violations.push(`${path} raw-sql is reviewed, but is not product source; take it off the list`);
  return violations;
}

/** The child_process functions that run their command through a shell. */
const SHELL_FUNCTIONS = new Set(["exec", "execSync"]);
const CHILD_PROCESS = new Set(["child_process", "node:child_process"]);

const isChildProcess = (node: ts.Node | undefined) =>
  node !== undefined && ts.isStringLiteralLike(node) && CHILD_PROCESS.has(node.text);

/** The name of an object literal's property, when it is written out. */
function propertyName(name: ts.PropertyName) {
  return ts.isIdentifier(name) || ts.isStringLiteralLike(name) ? name.text : undefined;
}

/**
 * Each place a file starts a shell: it takes exec or execSync from child_process, by import, require
 * or a dynamic import, or, in a file that takes anything from child_process, it writes a `shell`
 * option, which would make spawn, execFile or their synchronous forms run the command through a
 * shell. The option is refused wherever it is written in such a file, since a call may reach it
 * through a wrapper such as promisify.
 */
function shellStarts(path: string, text: string) {
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : /\.m?js$/.test(path) ? ts.ScriptKind.JS : ts.ScriptKind.TS,
  );
  const found: { line: number; what: string }[] = [];
  const add = (node: ts.Node, what: string) => found.push({ line: lineOf(source, node.getStart()), what });
  /** Local names bound to the whole of child_process. */
  const modules = new Set<string>();
  let takesChildProcess = false;
  const fromBinding = (binding: ts.BindingName) => {
    if (ts.isIdentifier(binding)) modules.add(binding.text);
    else if (ts.isObjectBindingPattern(binding))
      for (const element of binding.elements) {
        const taken = element.propertyName ?? element.name;
        if (ts.isIdentifier(taken) && SHELL_FUNCTIONS.has(taken.text))
          add(element, `${taken.text}() from child_process`);
      }
  };
  const takes = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && isChildProcess(node.moduleSpecifier)) {
      takesChildProcess = true;
      const clause = node.importClause;
      if (clause?.name) modules.add(clause.name.text);
      const bindings = clause?.namedBindings;
      if (bindings && ts.isNamespaceImport(bindings)) modules.add(bindings.name.text);
      if (bindings && ts.isNamedImports(bindings))
        for (const element of bindings.elements) {
          const taken = (element.propertyName ?? element.name).text;
          if (SHELL_FUNCTIONS.has(taken)) add(element, `${taken}() from child_process`);
        }
    }
    if (
      ts.isCallExpression(node) &&
      isChildProcess(node.arguments[0]) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))
    ) {
      takesChildProcess = true;
      let parent = node.parent;
      while (ts.isAwaitExpression(parent) || ts.isParenthesizedExpression(parent)) parent = parent.parent;
      if (ts.isVariableDeclaration(parent)) fromBinding(parent.name);
      else if (ts.isPropertyAccessExpression(parent) && SHELL_FUNCTIONS.has(parent.name.text))
        add(parent.name, `${parent.name.text}() from child_process`);
    }
    ts.forEachChild(node, takes);
  };
  takes(source);
  if (!takesChildProcess) return found;
  const uses = (node: ts.Node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      modules.has(node.expression.text) &&
      SHELL_FUNCTIONS.has(node.name.text)
    )
      add(node.name, `${node.name.text}() from child_process`);
    if (
      (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      propertyName(node.name) === "shell"
    )
      add(node.name, "a shell option");
    ts.forEachChild(node, uses);
  };
  uses(source);
  return found.sort((a, b) => a.line - b.line);
}

/**
 * no-shell (small hardening, part 4): product code starts no shell. A program is started with its
 * arguments as a list (execFile, spawn, fork or their synchronous forms), so no text it is given is
 * read as a command.
 */
export function noShellViolations(path: string, text: string): string[] {
  return shellStarts(path, text).map(
    ({ line, what }) =>
      `${path}:${line} no-shell ${what} runs a command through a shell; give execFile or spawn the program and its arguments`,
  );
}

const isProductModule = (path: string) =>
  isProductSource(path) ||
  (path.endsWith(".mjs") && !path.endsWith(".test.mjs") && !posixPath(path).includes("/test-support/"));

export function noShellReport(root = repositoryRoot): string[] {
  const dirs = [
    "artifacts/api-server/src",
    `${WEB}src`,
    `${WEB}app`,
    ...libraryDirs(root),
    "lib/db/scripts",
    "scripts/src",
    "scripts/ops",
  ];
  const files = dirs.flatMap((dir) => {
    const full = join(root, dir);
    return statSync(full, { throwIfNoEntry: false })?.isDirectory() ? sourceFiles(full, isProductModule) : [];
  });
  return files.flatMap((file) => noShellViolations(posixRelative(root, file), readFileSync(file, "utf8")));
}
