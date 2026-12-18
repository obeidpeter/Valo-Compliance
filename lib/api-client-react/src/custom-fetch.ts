import { captureRequestScope, assertRequestScope, combineRequestSignals } from "./request-scope";
// Infer from each host's fetch declarations (browser or Node test runtime).
type RequestInfo = Parameters<typeof fetch>[0];
type HeadersInit = NonNullable<ConstructorParameters<typeof Headers>[0]>;
export type CustomFetchOptions = RequestInit & {
  responseType?: "json" | "text" | "blob" | "auto";
};

export type ErrorType<T = unknown> = ApiError<T>;

export type BodyType<T> = T;

export type AuthTokenGetter = (options?: { skipCache?: boolean }) => Promise<string | null> | string | null;

const NO_BODY_STATUS = new Set([204, 205, 304]);
const DEFAULT_JSON_ACCEPT = "application/json, application/problem+json";
const DEFAULT_READ_TIMEOUT_MS = 25_000;
const DEFAULT_MUTATION_TIMEOUT_MS = 35_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;

function createRequestTimeout(ms: number) {
  const controller = new AbortController();
  const timer: unknown = setTimeout(() => {
    controller.abort(new DOMException("The request timed out before Valo responded.", "TimeoutError"));
  }, ms);
  if (
    typeof timer === "object" &&
    timer !== null &&
    "unref" in timer &&
    typeof (timer as { unref?: unknown }).unref === "function"
  ) {
    (timer as { unref: () => void }).unref();
  }
  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer as ReturnType<typeof setTimeout>),
  };
}

// ---------------------------------------------------------------------------
// Module-level configuration
// ---------------------------------------------------------------------------

let _baseUrl: string | null = null;
let _authTokenGetter: AuthTokenGetter | null = null;

/**
 * Set a base URL that is prepended to every relative request URL
 * (i.e. paths that start with `/`).
 *
 * Useful for Expo bundles that need to call a remote API server.
 * Pass `null` to clear the base URL.
 */
export function setBaseUrl(url: string | null): void {
  _baseUrl = url ? url.replace(/\/+$/, "") : null;
}

/**
 * Register a getter that supplies a bearer auth token.  Before every fetch
 * the getter is invoked; when it returns a non-null string, an
 * `Authorization: Bearer <token>` header is attached to the request.
 *
 * Useful for Expo bundles making token-gated API calls.
 * Pass `null` to clear the getter.
 *
 * NOTE: This function should never be used in web applications where session
 * token cookies are automatically associated with API calls by the browser.
 */
export function setAuthTokenGetter(getter: AuthTokenGetter | null): void {
  _authTokenGetter = getter;
}

function isRequest(input: RequestInfo | URL): input is Request {
  return typeof Request !== "undefined" && input instanceof Request;
}

function resolveMethod(input: RequestInfo | URL, explicitMethod?: string): string {
  if (explicitMethod) return explicitMethod.toUpperCase();
  if (isRequest(input)) return input.method.toUpperCase();
  return "GET";
}

// Use loose check for URL — some runtimes (e.g. React Native) polyfill URL
// differently, so `instanceof URL` can fail.
function isUrl(input: RequestInfo | URL): input is URL {
  return typeof URL !== "undefined" && input instanceof URL;
}

function applyBaseUrl(input: RequestInfo | URL): RequestInfo | URL {
  if (!_baseUrl) return input;
  const url = resolveUrl(input);
  // Only prepend to relative paths (starting with /)
  if (!url.startsWith("/")) return input;

  const absolute = `${_baseUrl}${url}`;
  if (typeof input === "string") return absolute;
  if (isUrl(input)) return new URL(absolute);
  return new Request(absolute, input as Request);
}

function resolveUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (isUrl(input)) return input.toString();
  return input.url;
}

// Generated functions encode each path parameter, but an empty, "." or ".." parameter
// still changes the endpoint: "/api/workspace/documents/" is the document list, and
// browsers resolve "/api/workspace/documents/.." to "/api/workspace/". URL parsing also
// treats "%2e" as a dot, drops tabs and newlines and reads "\" as "/".
const DOT_SEGMENT = /^(?:\.|%2e){1,2}$/i;

/** Refuses a request path with an empty or dot segment before anything is sent. */
export function assertRequestPath(url: string): void {
  const path = url
    .replace(/[\t\n\r]/g, "")
    .replace(/^[a-z][a-z\d+.-]*:\/\/[^/\\?#]*/i, "")
    .split(/[?#]/, 1)[0]!;
  const segments = path === "" ? [] : (/^[/\\]/.test(path) ? path.slice(1) : path).split(/[/\\]/);
  if (segments.some((segment) => segment === "" || DOT_SEGMENT.test(segment)))
    throw new TypeError("customFetch: a path parameter is empty or a dot segment.");
}

function mergeHeaders(...sources: Array<HeadersInit | undefined>): Headers {
  const headers = new Headers();

  for (const source of sources) {
    if (!source) continue;
    new Headers(source).forEach((value, key) => {
      headers.set(key, value);
    });
  }

  return headers;
}

function getMediaType(headers: Headers): string | null {
  const value = headers.get("content-type");
  return value ? value.split(";", 1)[0]!.trim().toLowerCase() : null; // split always returns one part.
}

function isJsonMediaType(mediaType: string | null): boolean {
  return mediaType === "application/json" || Boolean(mediaType?.endsWith("+json"));
}

function isTextMediaType(mediaType: string | null): boolean {
  return Boolean(
    mediaType &&
    (mediaType.startsWith("text/") ||
      mediaType === "application/xml" ||
      mediaType === "text/xml" ||
      mediaType.endsWith("+xml") ||
      mediaType === "application/x-www-form-urlencoded"),
  );
}

// Use strict equality: in browsers, `response.body` is `null` when the
// response genuinely has no content.  In React Native, `response.body` is
// always `undefined` because the ReadableStream API is not implemented —
// even when the response carries a full payload readable via `.text()` or
// `.json()`.  Loose equality (`== null`) matches both `null` and `undefined`,
// which causes every React Native response to be treated as empty.
function hasNoBody(response: Response, method: string): boolean {
  if (method === "HEAD") return true;
  if (NO_BODY_STATUS.has(response.status)) return true;
  if (response.headers.get("content-length") === "0") return true;
  if (response.body === null) return true;
  return false;
}

function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function looksLikeJson(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

function getStringField(value: unknown, key: string): string | undefined {
  if (!value || typeof value !== "object") return undefined;

  const candidate = (value as Record<string, unknown>)[key];
  if (typeof candidate !== "string") return undefined;

  const trimmed = candidate.trim();
  return trimmed === "" ? undefined : trimmed;
}

function truncate(text: string, maxLength = 300): string {
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

function buildErrorMessage(response: Response, data: unknown): string {
  const prefix = `HTTP ${response.status} ${response.statusText}`;

  if (typeof data === "string") {
    const text = data.trim();
    return text ? `${prefix}: ${truncate(text)}` : prefix;
  }

  const title = getStringField(data, "title");
  const detail = getStringField(data, "detail");
  const message =
    getStringField(data, "message") ??
    getStringField(data, "error_description") ??
    getStringField(data, "error");

  if (title && detail) return `${prefix}: ${title} — ${detail}`;
  if (detail) return `${prefix}: ${detail}`;
  if (message) return `${prefix}: ${message}`;
  if (title) return `${prefix}: ${title}`;

  return prefix;
}

export class ApiError<T = unknown> extends Error {
  override readonly name = "ApiError";
  readonly status: number;
  readonly statusText: string;
  readonly data: T | null;
  readonly headers: Headers;
  readonly response: Response;
  readonly method: string;
  readonly url: string;

  constructor(response: Response, data: T | null, requestInfo: { method: string; url: string }) {
    super(buildErrorMessage(response, data));
    Object.setPrototypeOf(this, new.target.prototype);

    this.status = response.status;
    this.statusText = response.statusText;
    this.data = data;
    this.headers = response.headers;
    this.response = response;
    this.method = requestInfo.method;
    this.url = response.url || requestInfo.url;
  }
}

export class ResponseParseError extends Error {
  override readonly name = "ResponseParseError";
  readonly status: number;
  readonly statusText: string;
  readonly headers: Headers;
  readonly response: Response;
  readonly method: string;
  readonly url: string;
  readonly rawBody: string;
  override readonly cause: unknown;

  constructor(
    response: Response,
    rawBody: string,
    cause: unknown,
    requestInfo: { method: string; url: string },
  ) {
    super(
      `Failed to parse response from ${requestInfo.method} ${response.url || requestInfo.url} ` +
        `(${response.status} ${response.statusText}) as JSON`,
    );
    Object.setPrototypeOf(this, new.target.prototype);

    this.status = response.status;
    this.statusText = response.statusText;
    this.headers = response.headers;
    this.response = response;
    this.method = requestInfo.method;
    this.url = response.url || requestInfo.url;
    this.rawBody = rawBody;
    this.cause = cause;
  }
}

async function parseJsonBody(
  response: Response,
  requestInfo: { method: string; url: string },
): Promise<unknown> {
  const raw = await response.text();
  const normalized = stripBom(raw);

  if (normalized.trim() === "") {
    return null;
  }

  try {
    return JSON.parse(normalized);
  } catch (cause) {
    throw new ResponseParseError(response, raw, cause, requestInfo);
  }
}

async function parseErrorBody(response: Response, method: string): Promise<unknown> {
  if (hasNoBody(response, method)) {
    return null;
  }

  const mediaType = getMediaType(response.headers);

  // Fall back to text when blob() is unavailable (e.g. some React Native builds).
  if (mediaType && !isJsonMediaType(mediaType) && !isTextMediaType(mediaType)) {
    return typeof response.blob === "function" ? response.blob() : response.text();
  }

  const raw = await response.text();
  const normalized = stripBom(raw);
  const trimmed = normalized.trim();

  if (trimmed === "") {
    return null;
  }

  if (isJsonMediaType(mediaType) || looksLikeJson(normalized)) {
    try {
      return JSON.parse(normalized);
    } catch {
      return raw;
    }
  }

  return raw;
}

function inferResponseType(response: Response): "json" | "text" | "blob" {
  const mediaType = getMediaType(response.headers);

  if (isJsonMediaType(mediaType)) return "json";
  if (isTextMediaType(mediaType) || mediaType == null) return "text";
  return "blob";
}

async function parseSuccessBody(
  response: Response,
  responseType: "json" | "text" | "blob" | "auto",
  requestInfo: { method: string; url: string },
): Promise<unknown> {
  if (hasNoBody(response, requestInfo.method)) {
    return null;
  }

  const effectiveType = responseType === "auto" ? inferResponseType(response) : responseType;

  switch (effectiveType) {
    case "json":
      return parseJsonBody(response, requestInfo);

    case "text": {
      const text = await response.text();
      return text === "" ? null : text;
    }

    case "blob":
      if (typeof response.blob !== "function") {
        throw new TypeError(
          "Blob responses are not supported in this runtime. " + 'Use responseType "json" or "text" instead.',
        );
      }
      return response.blob();
  }
}

export async function customFetch<T = unknown>(
  input: RequestInfo | URL,
  options: CustomFetchOptions = {},
): Promise<T> {
  // Before the base URL or any URL parsing, which would already have resolved dot segments.
  assertRequestPath(resolveUrl(input));
  const accountScope = captureRequestScope();
  input = applyBaseUrl(input);
  const { responseType = "auto", headers: headersInit, ...init } = options;

  const method = resolveMethod(input, init.method);

  if (init.body != null && (method === "GET" || method === "HEAD")) {
    throw new TypeError(`customFetch: ${method} requests cannot have a body.`);
  }

  const headers = mergeHeaders(isRequest(input) ? input.headers : undefined, headersInit);

  if (typeof init.body === "string" && !headers.has("content-type") && looksLikeJson(init.body)) {
    headers.set("content-type", "application/json");
  }
  // The server takes a change only as JSON from Valo's own pages (`sameOriginMutation`), and it reads
  // a request with no body as not JSON. So a change with nothing to send, such as saving a template,
  // sends an empty JSON object. Without it, the server refuses the change as not sent the way Valo's
  // pages send one.
  if (init.body == null && !isRequest(input) && method !== "GET" && method !== "HEAD") {
    init.body = "{}";
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  }

  if (responseType === "json" && !headers.has("accept")) {
    headers.set("accept", DEFAULT_JSON_ACCEPT);
  }

  // A caller's own credentials never opt into session refresh or session invalidation.
  const explicitAuth = headers.has("authorization");
  const tokenGetter = explicitAuth ? null : _authTokenGetter;
  const attachedToken = tokenGetter ? await tokenGetter() : null;
  if (attachedToken) headers.set("authorization", `Bearer ${attachedToken}`);

  const requestInfo = { method, url: resolveUrl(input) };

  assertRequestScope(accountScope);
  const timeout = createRequestTimeout(
    method === "GET" || method === "HEAD" ? DEFAULT_READ_TIMEOUT_MS : DEFAULT_MUTATION_TIMEOUT_MS,
  );
  const cancellation = combineRequestSignals(
    init.signal,
    isRequest(input) ? input.signal : undefined,
    accountScope?.signal,
    timeout.signal,
  );
  try {
    let response = await fetch(input, { ...init, method, headers, signal: cancellation.signal });
    assertRequestScope(accountScope);
    // If a short-lived bearer token rotated mid-session, attempt one token refresh before
    // invalidating the mounted account boundary (which would discard unsaved editor state).
    // Request bodies and streams can already be consumed. Our generated JSON calls use strings.
    const replayable =
      typeof init.body === "string" || (init.body == null && (!isRequest(input) || input.body == null));
    if (
      response.status === 401 &&
      attachedToken &&
      tokenGetter &&
      tokenGetter === _authTokenGetter &&
      replayable
    ) {
      cancellation.signal.throwIfAborted();
      const refreshed = await tokenGetter({ skipCache: true });
      assertRequestScope(accountScope);
      cancellation.signal.throwIfAborted();
      if (refreshed && refreshed !== attachedToken && tokenGetter === _authTokenGetter) {
        const retryHeaders = new Headers(headers);
        retryHeaders.set("authorization", `Bearer ${refreshed}`);
        response = await fetch(input, {
          ...init,
          method,
          headers: retryHeaders,
          signal: cancellation.signal,
        });
        assertRequestScope(accountScope);
      }
    }
    if (response.status === 401 && !explicitAuth && tokenGetter === _authTokenGetter) {
      accountScope?.onUnauthorized?.();
    }
    if (!response.ok) {
      const errorData = await parseErrorBody(response, method);
      assertRequestScope(accountScope);
      throw new ApiError(response, errorData, requestInfo);
    }
    const result = await parseSuccessBody(response, responseType, requestInfo);
    assertRequestScope(accountScope);
    return result as T;
  } finally {
    timeout.clear();
    cancellation.dispose();
  }
}

/**
 * Authenticated `fetch` wrapper for binary downloads and Web Share calls.
 * Attaches the active Clerk Bearer token (when registered) and retries once with a freshly minted
 * token on 401 so idle tabs recover seamlessly instead of failing with an authentication error.
 */
export function fetchWithAuth(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  let accountScope: ReturnType<typeof captureRequestScope>;
  try {
    accountScope = captureRequestScope();
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
  const headers = mergeHeaders(isRequest(input) ? input.headers : undefined, init.headers);
  const explicitAuth = headers.has("authorization");
  const tokenGetter = explicitAuth ? null : _authTokenGetter;

  // Preserve the caller's signal and single-microtask dispatch when neither a Bearer token getter
  // nor an active account scope is registered (cookie-only or isolated unit tests).
  if (!tokenGetter && !accountScope) {
    return fetch(input, init);
  }

  return fetchWithAuthScoped(input, init, headers, explicitAuth, tokenGetter, accountScope);
}

async function fetchWithAuthScoped(
  input: RequestInfo | URL,
  init: RequestInit,
  headers: Headers,
  explicitAuth: boolean,
  tokenGetter: AuthTokenGetter | null,
  accountScope: ReturnType<typeof captureRequestScope>,
): Promise<Response> {
  const attachedToken = tokenGetter ? await tokenGetter() : null;
  if (attachedToken) headers.set("authorization", `Bearer ${attachedToken}`);

  assertRequestScope(accountScope);
  // Use AbortSignal.any instead of a manually disposed controller so aborts still propagate while
  // the caller streams response.blob() after fetchWithAuth resolves the response headers.
  const timeout = createRequestTimeout(DEFAULT_DOWNLOAD_TIMEOUT_MS);
  const activeSignals = [
    init.signal,
    isRequest(input) ? input.signal : undefined,
    accountScope?.signal,
    timeout.signal,
  ].filter((s): s is AbortSignal => !!s);
  const signal: AbortSignal | null =
    activeSignals.length === 0
      ? null
      : activeSignals.length === 1
        ? activeSignals[0]!
        : AbortSignal.any(activeSignals);

  try {
    let response = await fetch(input, { ...init, headers, signal });
    assertRequestScope(accountScope);
    const replayable =
      typeof init.body === "string" || (init.body == null && (!isRequest(input) || input.body == null));
    if (
      response.status === 401 &&
      attachedToken &&
      tokenGetter &&
      tokenGetter === _authTokenGetter &&
      replayable
    ) {
      signal?.throwIfAborted();
      const refreshed = await tokenGetter({ skipCache: true });
      assertRequestScope(accountScope);
      signal?.throwIfAborted();
      if (refreshed && refreshed !== attachedToken && tokenGetter === _authTokenGetter) {
        const retryHeaders = new Headers(headers);
        retryHeaders.set("authorization", `Bearer ${refreshed}`);
        response = await fetch(input, { ...init, headers: retryHeaders, signal });
        assertRequestScope(accountScope);
      }
    }
    if (response.status === 401 && !explicitAuth && tokenGetter === _authTokenGetter) {
      accountScope?.onUnauthorized?.();
    }
    return response;
  } finally {
    timeout.clear();
  }
}
