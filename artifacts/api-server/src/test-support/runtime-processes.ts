/** How the production and staging rehearsal drills wait on, and stop, the processes they start. */
import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";

/** The process's exit code, once it has exited. */
export async function exited(child: ChildProcess) {
  if (child.exitCode !== null) return child.exitCode;
  return new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
}
/** The promise's value, or "timed-out" once `ms` have passed. */
export async function within<T>(promise: Promise<T>, ms: number): Promise<T | "timed-out"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<"timed-out">((done) => {
        timer = setTimeout(() => done("timed-out"), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
/**
 * Sends a running process SIGTERM and waits for it to exit. One still running after 85 seconds is killed,
 * and the stop fails with RUNTIME_DRAIN_FAILED; one that exits with any code but 0 fails its assertion.
 */
export async function stop(child: ChildProcess | undefined) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      exited(child),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(Error("RUNTIME_DRAIN_FAILED"));
        }, 85000);
        timer.unref();
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  assert.equal(child.exitCode, 0);
}
