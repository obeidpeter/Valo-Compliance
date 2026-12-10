import type { Metadata, Viewport } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { launchedSite, siteDescription } from "@/lib/launch";
import { THEME_STORAGE_KEY } from "@/lib/theme";
import "../src/fonts.css";
import "../src/index.css";

const THEME_INIT_SCRIPT = `try{if(localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})==="dark"){document.documentElement.classList.add("dark");document.documentElement.style.colorScheme="dark"}}catch{}`;

export const metadata: Metadata = {
  title: "Valo — Documents and business requirements",
  description: siteDescription(launchedSite()),
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f4ee" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1a17" },
  ],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const nonce = await headers()
    .then((h) => h.get("x-valo-nonce") ?? undefined)
    .catch(() => {
      /* Prerendered static routes have no request headers; dynamic requests supply the CSP nonce. */
      return undefined;
    });
  return (
    <html lang="en-NG" suppressHydrationWarning>
      <head>
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
