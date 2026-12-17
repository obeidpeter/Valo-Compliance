import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { repositoryRoot } from "../repository";
import { isProductSource, posixRelative, sourceFiles } from "./shared";

/** Import graph of API server product source, keyed by repository-relative path. */
export function apiImportGraph(root = repositoryRoot): Map<string, Set<string>> {
  const base = join(root, "artifacts/api-server/src");
  const files = sourceFiles(base, isProductSource);
  const known = new Set(files);
  const graph = new Map<string, Set<string>>();
  for (const file of files) {
    const edges = new Set<string>();
    const text = readFileSync(file, "utf8");
    const pattern = /(?:\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)["'](\.[^"']+)["']/g;
    for (const match of text.matchAll(pattern)) {
      const target = resolve(dirname(file), match[1]!);
      for (const candidate of [`${target}.ts`, `${target}.tsx`, join(target, "index.ts"), target])
        if (known.has(candidate)) {
          edges.add(posixRelative(root, candidate));
          break;
        }
    }
    graph.set(posixRelative(root, file), edges);
  }
  return graph;
}

/** Strongly connected components with more than one member (Tarjan). */
export function importCycles(graph: Map<string, Set<string>>): string[][] {
  let index = 0;
  const order = new Map<string, number>(),
    low = new Map<string, number>(),
    stack: string[] = [],
    onStack = new Set<string>();
  const cycles: string[][] = [];
  const strongConnect = (node: string) => {
    order.set(node, index);
    low.set(node, index);
    index++;
    stack.push(node);
    onStack.add(node);
    for (const next of graph.get(node) ?? []) {
      if (!order.has(next)) {
        strongConnect(next);
        low.set(node, Math.min(low.get(node)!, low.get(next)!));
      } else if (onStack.has(next)) low.set(node, Math.min(low.get(node)!, order.get(next)!));
    }
    if (low.get(node) === order.get(node)) {
      const component: string[] = [];
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        component.push(member);
      } while (member !== node);
      if (component.length > 1) cycles.push(component.sort());
    }
  };
  for (const node of graph.keys()) if (!order.has(node)) strongConnect(node);
  return cycles.sort((a, b) => b.length - a.length || a[0]!.localeCompare(b[0]!));
}

export function cycleViolations(graph = apiImportGraph()): string[] {
  return importCycles(graph).map((cycle) => `${cycle[0]}:1 import-cycle import cycle: ${cycle.join(" -> ")}`);
}

const MODULES = "artifacts/api-server/src/modules/";

/**
 * module-boundary (decision 0001): product code outside a module imports it only through the
 * module's index.ts, so a module's other files can change without breaking callers. Imports
 * within a module are free; tests may reach a module's files directly.
 */
export function moduleBoundaryViolations(graph = apiImportGraph()): string[] {
  const moduleOf = (path: string) =>
    path.startsWith(MODULES) ? path.slice(MODULES.length).split("/")[0] : undefined;
  const violations: string[] = [];
  for (const [file, edges] of graph)
    for (const target of edges) {
      const owner = moduleOf(target);
      if (!owner || moduleOf(file) === owner || target === `${MODULES}${owner}/index.ts`) continue;
      violations.push(
        `${file}:1 module-boundary imports ${target.slice(MODULES.length)}; import modules/${owner} through its index.ts`,
      );
    }
  return violations.sort();
}
