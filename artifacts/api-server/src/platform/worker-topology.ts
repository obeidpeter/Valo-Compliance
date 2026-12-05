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

/** Word files render inline without Chromium; PDF files require the supervised background worker. */
export function assertDocumentExportFormatAvailable(format: string | undefined) {
  if (workerPaused() && format !== "docx")
    throw new ValoProblem(
      503,
      "Making new PDF files is paused while the background worker is off. Make a Word file instead, or use Print preview.",
    );
}

export function assertWorkerMayStart() {
  if (workerPaused()) throw Error("AUTOSCALE_WORKER_PAUSED");
}
