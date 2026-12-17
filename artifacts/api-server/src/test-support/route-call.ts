/**
 * A request to the API under test, as the staff library's database test makes one for the fixtures it
 * hands it: to `path`, posting `body` when there is one, as the synthetic `actor`, with any further
 * `headers` (another site's origin, or a sign-in that is not recent).
 */
export type RouteCall = (
  path: string,
  body?: unknown,
  actor?: string,
  headers?: Record<string, string>,
) => Promise<Response>;
