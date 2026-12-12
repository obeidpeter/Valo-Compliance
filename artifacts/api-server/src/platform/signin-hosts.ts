/**
 * The sign-in provider's addresses that the API reaches: its Frontend API, which the production proxy
 * forwards the site's sign-in requests to (`clerkProxyMiddleware`), and its Backend API.
 */
export const CLERK_FAPI = "https://frontend-api.clerk.dev";
/** Where @clerk/express sends the API's own requests, such as for the keys that check a session: the
 * address it takes while CLERK_API_URL is unset, which no setting of this deployment sets. */
export const CLERK_BACKEND_API = "https://api.clerk.com";
