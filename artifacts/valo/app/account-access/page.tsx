import { headers } from "next/headers";
import ClientApp from "@/client-app";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { PublicLink } from "@/components/public-link";
import { metadataOrigin } from "@/lib/public-metadata";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/account-access");

function AccountAccessSsrShell() {
  return (
    <main id="main-content" className="mx-auto max-w-4xl px-5 py-14 lg:px-8">
      <p className="eyebrow">Help</p>
      <h1 className="font-display mt-2 text-4xl leading-tight sm:text-5xl">Trouble signing in</h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
        Ask for help signing in, verifying your email address, or reaching a suspended account. This route
        works whether or not you can sign in.
      </p>
      <p className="mt-6 text-sm text-muted-foreground">Loading the sign-in help form…</p>
      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <PublicLink href="/contact" className="btn btn-secondary">
          General contact page
        </PublicLink>
        <PublicLink href="/help" className="btn btn-ghost">
          Read Help &amp; FAQ
        </PublicLink>
      </div>
    </main>
  );
}

export default async function AccountAccessPage() {
  const headerList = await headers();
  const origin = metadataOrigin();
  const nonce = headerList.get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [
            { name: "Home", path: "/" },
            { name: "Trouble signing in" },
          ])}
          {...(nonce ? { nonce } : {})}
        />
      )}
      <ClientApp nonce={nonce} fallback={<AccountAccessSsrShell />} />
    </>
  );
}
