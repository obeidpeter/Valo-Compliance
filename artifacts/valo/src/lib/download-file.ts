import { describeError } from "./describe-error";
import { fileSessionSignal } from "./file-session";

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const starMatch = /filename\*\s*=\s*UTF-8''([^;\r\n]+)/i.exec(header);
  if (starMatch?.[1]) {
    try {
      const decoded = decodeURIComponent(starMatch[1].trim()).replace(/[/\\]/g, "_");
      if (decoded) return decoded;
    } catch {
      // Fall back to quoted filename when percent-encoding is malformed.
    }
  }
  const plainMatch = /filename\s*=\s*(?:"([^"\r\n]+)"|([^;\s\r\n]+))/i.exec(header);
  const raw = (plainMatch?.[1] ?? plainMatch?.[2] ?? "").trim().replace(/[/\\]/g, "_");
  return raw || fallback;
}

export type DownloadOutcome = { ok: true } | { ok: false; message: string };

/**
 * Downloads an authenticated file via fetch + Blob so HTTP errors (401/403/404/410/503) render
 * cleanly inline instead of navigating the SPA away to a raw JSON error payload.
 */
export async function downloadAuthenticatedFile(
  url: string,
  fallbackName = "valo-download",
  signal?: AbortSignal,
): Promise<DownloadOutcome> {
  const session = fileSessionSignal();
  const request = signal ? AbortSignal.any([session, signal]) : session;
  try {
    const response = await fetch(url, { credentials: "same-origin", signal: request });
    request.throwIfAborted();
    if (!response.ok) {
      let body: unknown = null;
      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("json")) {
        body = await response.json().catch(() => {
          /* Malformed error JSON falls back to status-based describeError copy below. */
          return null;
        });
      } else {
        const text = await response.text().catch(() => {
          /* Unreadable error body falls back to status-based describeError copy below. */
          return "";
        });
        body = text ? { message: text.slice(0, 300) } : null;
      }
      return {
        ok: false,
        message: describeError({ status: response.status, data: body }).message,
      };
    }
    const blob = await response.blob();
    // A completed or cached response can still resolve after a sign-out.
    request.throwIfAborted();
    const filename = filenameFromDisposition(response.headers.get("content-disposition"), fallbackName);
    const objectUrl = URL.createObjectURL(blob);
    let revoked = false;
    const revoke = () => {
      if (revoked) return;
      revoked = true;
      URL.revokeObjectURL(objectUrl);
    };
    const revokeTimer = setTimeout(revoke, 60_000);
    request.addEventListener(
      "abort",
      () => {
        clearTimeout(revokeTimer);
        revoke();
      },
      { once: true },
    );
    const link = document.createElement("a");
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    return { ok: true };
  } catch (error) {
    if (request.aborted)
      return { ok: false, message: "Download cancelled. Sign in again if your session changed." };
    return { ok: false, message: describeError(error).message };
  }
}
