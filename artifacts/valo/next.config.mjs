import { readFileSync } from "node:fs";

/** @type {import('next').NextConfig} */
const replitHosts = [process.env.REPLIT_DEV_DOMAIN, process.env.REPLIT_DOMAINS]
  .filter(Boolean)
  .flatMap((v) => String(v).split(","))
  .map((v) => v.trim())
  .filter(Boolean);

const launchApprovalSource = readFileSync(
  new URL("../../lib/valo-core/src/launch-approval.ts", import.meta.url),
  "utf8",
);
const siteLaunched =
  process.env.NODE_ENV === "production" &&
  (!process.env.VALO_ENVIRONMENT || process.env.VALO_ENVIRONMENT === "production") &&
  !/LAUNCH_APPROVAL\b[^=]*=\s*null\b/.test(launchApprovalSource);

const PUBLIC_BRAND_ASSETS = [
  "/favicon.ico",
  "/favicon.svg",
  "/logo.svg",
  "/og-image.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-512-maskable.png",
];

const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  devIndicators: false,
  allowedDevOrigins: [...replitHosts, "*.replit.dev", "*.repl.co", "*.replit.app"],
  // Only public values are mapped. The Clerk secret key is never referenced here.
  env: {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
      process.env.VITE_CLERK_PUBLISHABLE_KEY || process.env.CLERK_PUBLISHABLE_KEY || "",
    NEXT_PUBLIC_CLERK_PROXY_URL: process.env.VITE_CLERK_PROXY_URL || process.env.CLERK_PROXY_URL || "",
    NEXT_PUBLIC_BASE_PATH: (process.env.BASE_PATH || "/").replace(/\/$/, ""),
    // The profile this build is for, which its banner names (docs/architecture/launch-profiles.md).
    NEXT_PUBLIC_VALO_ENVIRONMENT: process.env.VALO_ENVIRONMENT || "",
    NEXT_PUBLIC_VALO_WORKER_PAUSED: String(process.env.VALO_WORKER_TOPOLOGY === "replit-autoscale-web"),
  },
  transpilePackages: ["@workspace/api-client-react", "@workspace/api-zod"],
  experimental: {
    optimizePackageImports: [
      "@workspace/api-client-react",
      "@workspace/api-zod",
      "@workspace/valo-core",
      "lucide-react",
    ],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          // Browsers ignore HSTS on plain HTTP, so static files carry it everywhere HTTPS is served.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
      // Internal API, Next chunks, and manifest always stay out of search engines.
      ...["/api/:path*", "/_next/:path*", "/manifest.webmanifest"].map((source) => ({
        source,
        headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }],
      })),
      // Public icon and social preview assets carry cache/security headers; they stay noindex until launch
      // approval is in the code, then become indexable so Googlebot-Image/Favicon can read them.
      ...PUBLIC_BRAND_ASSETS.map((source) => ({
        source,
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          ...(siteLaunched ? [] : [{ key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" }]),
        ],
      })),
      {
        source: "/manifest.webmanifest",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // This page's address holds an unsubscribe link's token (docs/architecture/messages.md, part 4).
        // Nothing the page asks for, of Valo's own servers or anyone's, is told that address. This rule
        // comes after the one above, so that its policy is the one the page is sent with.
        source: "/unsubscribe",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
