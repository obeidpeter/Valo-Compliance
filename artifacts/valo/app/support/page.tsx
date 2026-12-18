import { headers } from "next/headers";
import ClientApp from "@/client-app";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { PublicLink } from "@/components/public-link";
import { metadataOrigin } from "@/lib/public-metadata";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/support");

function SupportSsrShell() {
  return (
    <main id="main-content" className="mx-auto max-w-4xl px-5 py-14 lg:px-8">
      <p className="eyebrow">Help</p>
      <h1 className="font-display mt-2 text-4xl leading-tight sm:text-5xl">Report a problem</h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
        Your report is saved for a member of Valo&apos;s staff, and you get a reference at once. Cannot sign
        in? Use our Trouble signing in form instead.
      </p>
      <p className="mt-6 text-sm text-muted-foreground">Loading the support form…</p>
      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <PublicLink href="/account-access" className="btn btn-secondary">
          Trouble signing in
        </PublicLink>
        <PublicLink href="/help" className="btn btn-ghost">
          Read Help &amp; FAQ
        </PublicLink>
      </div>
    </main>
  );
}

export default async function SupportPage() {
  const headerList = await headers();
  const origin = metadataOrigin();
  const nonce = headerList.get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [{ name: "Home", path: "/" }, { name: "Report a problem" }])}
          {...(nonce ? { nonce } : {})}
        />
      )}
      <ClientApp nonce={nonce} fallback={<SupportSsrShell />} />
    </>
  );
}
