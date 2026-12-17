import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The repository's root and CI's workflow, in a module of their own, so that a script that needs only
 * these loads neither the rules checker, with the TypeScript compiler, nor the database job's runner.
 */
export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const WORKFLOW = ".github/workflows/valo-foundation.yml";
