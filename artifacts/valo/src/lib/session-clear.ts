import { basePath } from "./env";
import { clearCheckerHandoff } from "./checker-handoff";
import { cancelFileDownloads } from "./file-session";

/**
 * Clears tab storage and requests a same-origin Clear-Site-Data header before Clerk finishes
 * signing out (OWASP ASVS 5.0.0 V14.3.1). Never blocks sign-out on transient failures.
 */
export async function clearBrowserSessionData(): Promise<void> {
  cancelFileDownloads();
  clearCheckerHandoff();
  try {
    window.sessionStorage.clear();
  } catch {
    // Private browsing or sandboxed contexts can deny storage access; the server header below still runs.
  }
  try {
    await fetch(`${basePath}/api/session/clear`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Best-effort browser cache clear; never prevent Clerk sign-out from completing.
  }
}
