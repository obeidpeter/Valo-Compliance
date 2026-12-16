/**
 * Writes each guided template's golden samples, the pages their files print, to
 * `src/test-support/golden-samples/` (docs/architecture/acceptance-pack.md, slice 3):
 * `pnpm --filter @workspace/api-server run golden-samples:write`.
 *
 * Run it only when a change to what a template prints is meant, and read the difference before
 * committing it: the comparison in CI is only as good as that reading. It removes a kept sample that
 * no longer has a sample. It never runs in CI, which compares and never writes.
 */
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GOLDEN_DIRECTORY, goldenSamples, goldenText } from "../test-support/golden-samples";

if (process.env.CI) throw new Error("The golden samples are written by hand, never in CI.");
const samples = await goldenSamples();
await mkdir(GOLDEN_DIRECTORY, { recursive: true });
const names = new Set(samples.map((sample) => `${sample.name}.txt`));
for (const file of await readdir(GOLDEN_DIRECTORY))
  if (file.endsWith(".txt") && !names.has(file)) await rm(join(GOLDEN_DIRECTORY, file));
for (const sample of samples)
  await writeFile(join(GOLDEN_DIRECTORY, `${sample.name}.txt`), goldenText(sample));
console.log(`Wrote ${samples.length} golden samples to ${GOLDEN_DIRECTORY}.`);
