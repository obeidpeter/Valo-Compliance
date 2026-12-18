function readBasePath(): string {
  try {
    return process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  } catch {
    // Bare browser test bundles (such as catalogue-browser.ts) do not define process.
    return "";
  }
}

export const basePath = readBasePath().replace(/\/$/, "");

export function backgroundJobsPaused(): boolean {
  try {
    return process.env.NEXT_PUBLIC_VALO_WORKER_PAUSED === "true";
  } catch {
    return false;
  }
}
