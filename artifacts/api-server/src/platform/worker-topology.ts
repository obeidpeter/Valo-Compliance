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

/** Word and AST-rendered PDF files both render inline without Chromium or a background worker. */
export function assertDocumentExportFormatAvailable(format: string | undefined) {
  if (workerPaused() && format !== "docx" && format !== "pdf")
    throw new ValoProblem(
      503,
      "Choose a Word or PDF file to export directly while background jobs are paused.",
    );
}

export function assertWorkerMayStart() {
  if (workerPaused()) throw Error("AUTOSCALE_WORKER_PAUSED");
}
