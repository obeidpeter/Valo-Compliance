/** What an API failure means to the person using the page, with no other dependency, so a page's
 * island can explain a failure without loading the rest of the app's helpers. */
type MaybeApiError = {
  status?: number;
  data?: unknown;
  message?: string;
  headers?: { get?: (name: string) => string | null } | undefined;
  response?: { headers?: { get?: (name: string) => string | null } | undefined } | undefined;
};

/** Raised by local client-side checks so `describeError` preserves the exact validation message
 * instead of treating a statusless `Error` as a network/offline failure. */
export class ClientValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientValidationError";
  }
}

export type ErrorKind =
  "offline" | "unauthenticated" | "forbidden" | "conflict" | "validation" | "notFound" | "server";

export interface DescribedError {
  kind: ErrorKind;
  status?: number;
  message: string;
  currentRevision?: number | undefined;
  retryAfterSeconds?: number | undefined;
  /** The failed request's reference in Valo's own records, to quote when reporting the failure. */
  reference?: string | undefined;
}

function parseRetryAfter(
  data: { retryAfter?: unknown } | null,
  headers?: MaybeApiError["headers"],
): number | undefined {
  if (
    data &&
    typeof data.retryAfter === "number" &&
    Number.isFinite(data.retryAfter) &&
    data.retryAfter > 0
  ) {
    return Math.ceil(data.retryAfter);
  }
  const raw = headers?.get?.("retry-after");
  if (raw) {
    const secs = Number(raw.trim());
    if (Number.isFinite(secs) && secs > 0) return Math.ceil(secs);
  }
  return undefined;
}

/**
 * Says what went wrong and what to do next. The server's own sentence is used where it sent one.
 * Nothing here promises that the customer's work is safe: this function cannot know what the page
 * holds, so the page says that itself where it is true.
 */
export function describeError(err: unknown): DescribedError {
  if (err instanceof ClientValidationError) {
    return { kind: "validation", message: err.message };
  }
  // Only where the browser says so. Outside a browser there is a `navigator` with no such flag,
  // and a missing flag is not a report of being offline.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return { kind: "offline", message: "You seem to be offline. Reconnect and try again." };
  }
  const e = (err ?? {}) as MaybeApiError;
  const status = typeof e.status === "number" ? e.status : undefined;
  const data = (e.data ?? null) as {
    error?: unknown;
    currentRevision?: unknown;
    requestId?: unknown;
    retryAfter?: unknown;
  } | null;
  const serverText = data && typeof data.error === "string" ? data.error : undefined;
  const currentRevision = data && typeof data.currentRevision === "number" ? data.currentRevision : undefined;
  const reference =
    data && typeof data.requestId === "string" && /^[A-Za-z0-9-]{1,64}$/.test(data.requestId)
      ? data.requestId
      : undefined;
  if (status === undefined) {
    const isAbort =
      err instanceof Error &&
      (err.name === "AbortError" || err.name === "TimeoutError" || /timed?\s*out/i.test(err.message));
    if (isAbort) {
      return {
        kind: "server",
        message: "The request timed out before Valo responded. Check what has saved and try again.",
      };
    }
    const isNetworkError =
      !(err instanceof Error) ||
      /failed to fetch|networkerror|load failed|fetch failed|network|econn|enotfound|err_internet|err_network/i.test(
        err.message,
      );
    if (!isNetworkError) {
      return {
        kind: "server",
        message: "Something went wrong while loading this. Try again in a moment.",
      };
    }
    return {
      kind: "offline",
      message: "Valo could not be reached. Check your connection and try again.",
    };
  }
  if (status === 401)
    return {
      kind: "unauthenticated",
      status,
      message: serverText ?? "You are not signed in, or your session has ended.",
    };
  if (status === 403) {
    return {
      kind: "forbidden",
      status,
      message:
        serverText ??
        "Your account cannot open this. Your email address may still need to be verified, or the account may be suspended.",
    };
  }
  if (status === 404)
    return {
      kind: "notFound",
      status,
      message: serverText ?? "We could not find that in your workspace.",
    };
  if (status === 409)
    return {
      kind: "conflict",
      status,
      message: serverText ?? "This was changed somewhere else after you opened it.",
      currentRevision,
    };
  if (status === 400 || status === 422)
    return {
      kind: "validation",
      status,
      message: serverText ?? "Some details were not accepted. Check them and try again.",
    };
  if (status === 429) {
    const retryAfterSeconds = parseRetryAfter(data, e.headers ?? e.response?.headers);
    const defaultMsg = retryAfterSeconds
      ? `Too many requests in a short time. Try again in about ${retryAfterSeconds} seconds.`
      : "Too many requests in a short time. Wait a moment and try again.";
    const message = serverText
      ? retryAfterSeconds && !/\d+\s*(?:second|minute|sec|min)/i.test(serverText)
        ? `${serverText.replace(/\.?$/, ".")} Try again in about ${retryAfterSeconds} seconds.`
        : serverText
      : defaultMsg;
    return {
      kind: "server",
      status,
      message,
      retryAfterSeconds,
    };
  }
  return {
    kind: "server",
    status,
    message: serverText ?? "Something went wrong at Valo. Try again in a moment.",
    reference,
  };
}
