import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

export function lineOf(source: ts.SourceFile, position: number) {
  return source.getLineAndCharacterOfPosition(position).line + 1;
}

/** Parses a source text as TSX, whatever its extension. */
export const parseTsx = (path: string, text: string) =>
  ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
/** Parses a source text as TSX or TS, by its extension. */
export const parse = (path: string, text: string) =>
  ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

export function sourceFiles(directory: string, include: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".next" || entry === "generated") continue;
    const full = join(directory, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full, include));
    else if (include(full)) out.push(full);
  }
  return out.sort();
}

export const posixPath = (value: string) => value.replaceAll("\\", "/");
export const posixRelative = (from: string, to: string) => posixPath(relative(from, to));
export const posixJoin = (...parts: string[]) => posixPath(join(...parts));

const isSource = (path: string) =>
  /\.(ts|tsx)$/.test(path) && !path.endsWith(".d.ts") && !path.endsWith(".generated.ts");
/**
 * Test support that is still read like the code: the rehearsal drills' process helpers, which came from
 * the API's operator scripts, and a synthetic fixture that came from its lib.
 */
const READ_FIXTURES = [
  "artifacts/api-server/src/test-support/runtime-processes.ts",
  "artifacts/api-server/src/test-support/valo-test-fixtures.ts",
];
export const isProductSource = (path: string) =>
  isSource(path) &&
  !/\.test\.tsx?$/.test(path) &&
  (!posixPath(path).includes("/test-support/") ||
    READ_FIXTURES.some((fixture) => `/${posixPath(path)}`.endsWith(`/${fixture}`)));

/** Runs a rule over each product source file of the API. */
export function apiProductReport(
  root: string,
  violations: (path: string, text: string) => string[],
): string[] {
  return sourceFiles(join(root, "artifacts/api-server/src"), isProductSource).flatMap((file) =>
    violations(posixRelative(root, file), readFileSync(file, "utf8")),
  );
}

/**
 * The folders whose product source the silent-catch and history-reseed rules read. Each must exist:
 * sourceFiles throws on a missing one, so a moved folder fails the check instead of going unread.
 */
export const SOURCE_ROOTS = [
  "artifacts/api-server/src",
  "artifacts/valo/src",
  "artifacts/valo/app",
  "lib/valo-core/src",
  "lib/valo-records/src",
  "lib/db/src",
  "scripts/src",
];

export const WEB = "artifacts/valo/";

/**
 * Product source under the folders given, where the launch-approval, raw-html and raw-sql rules read.
 * Unlike sourceFiles, it skips a folder that is not there.
 */
export function productSourceUnder(root: string, dirs: string[]) {
  return dirs.flatMap((dir) => {
    const full = join(root, dir);
    return statSync(full, { throwIfNoEntry: false })?.isDirectory() ? sourceFiles(full, isProductSource) : [];
  });
}
export const libraryDirs = (root: string) =>
  readdirSync(join(root, "lib"))
    .map((name) => `lib/${name}/src`)
    .filter((dir) => statSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory());
