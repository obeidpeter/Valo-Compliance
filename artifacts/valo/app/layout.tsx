import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { launchedSite, siteDescription } from "@/lib/launch";
import "../src/fonts.css";
import "../src/index.css";

export const metadata: Metadata = {
  title: "Valo — Documents and business requirements",
  description: siteDescription(launchedSite()),
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f7f4ee" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG">
      <body>{children}</body>
    </html>
  );
}
