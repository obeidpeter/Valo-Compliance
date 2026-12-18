import { NextResponse, type NextRequest } from "next/server";
import { contentSecurityPolicy } from "./src/lib/content-security-policy";
import { indexablePath, launchedSite, NOINDEX } from "./src/lib/launch";

export function middleware(request: NextRequest) {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const nonce = btoa(String.fromCharCode(...bytes));
  const policy = contentSecurityPolicy(nonce),
    headers = new Headers(request.headers);
  // Overwrite both values: client-supplied nonces/policies are never authority.
  headers.set("x-valo-nonce", nonce);
  headers.set("Content-Security-Policy", policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy", policy);
  if (policy.includes("frame-ancestors 'none'")) response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Cache-Control", "private, no-store, max-age=0");
  response.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  // Browsers ignore HSTS on plain HTTP, so this is safe in local development.
  response.headers.set("Strict-Transport-Security", "max-age=31536000");
  // Every page stays out of search engines until the owner's approval of the launch is in the code; then
  // only the public pages may be indexed (docs/architecture/launch-change.md). next.config.mjs keeps the
  // paths this does not see out.
  const pathname = request.nextUrl.pathname;
  if (!(
    launchedSite() &&
    (indexablePath(pathname) || pathname === "/sitemap.xml" || pathname === "/robots.txt")
  ))
    response.headers.set("X-Robots-Tag", NOINDEX);
  return response;
}
export const config = {
  matcher: [
    "/((?!api(?:/|$)|_next/static|_next/image|favicon\\.ico|favicon\\.svg|logo\\.svg|og-image\\.png|apple-touch-icon\\.png|icon-192\\.png|icon-512\\.png|icon-512-maskable\\.png|manifest\\.webmanifest).*)",
  ],
};
