import { environment } from "./settings";
import { ValoProblem } from "./valo-problem";

/** Autoscale serves web requests without a queue consumer. */
export function workerPaused(env: Record<string, string | undefined> = environment()) {
  return env.VALO_WORKER_TOPOLOGY === "replit-autoscale-web";
}

export function assertExportWorkerAvailable() {
  if (workerPaused())
    throw new ValoProblem(
      503,
      "New file exports are paused. You can still download ready files until they expire.",
    );
}

export function assertWorkerMayStart() {
  if (workerPaused()) throw Error("AUTOSCALE_WORKER_PAUSED");
}
