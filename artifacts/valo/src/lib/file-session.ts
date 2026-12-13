// Private workspace requests and the public catalogue use separate identity providers.
// Both invalidate this tab's file requests when their account boundary changes.
let downloads: AbortController | undefined;

export function fileSessionSignal() {
  downloads ??= new AbortController();
  return downloads.signal;
}

export function cancelFileDownloads() {
  const prior = downloads;
  downloads = undefined;
  prior?.abort();
}
