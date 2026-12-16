import { headers } from "next/headers";
import ClientApp from "@/client-app";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { PublicLink } from "@/components/public-link";
import { metadataOrigin } from "@/lib/public-metadata";
import { checkerAvailability } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/checker");

/**
 * Server-rendered semantic shell for `/checker` so crawlers and slow connections receive real
 * heading, coverage summary, and navigation HTML before the interactive client app hydrates.
 */
function CheckerSsrShell({ rules }: { rules: string[] | null }) {
  return (
    <section
      className="mx-auto max-w-4xl px-5 py-14 lg:px-8"
      aria-busy="true"
      aria-label="Loading requirements checker"
    >
      <p className="eyebrow">Personalised guidance</p>
      <h1 className="font-display mt-2 text-4xl leading-tight sm:text-5xl">Check your requirements</h1>
      <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
        Answer a few questions about your business without creating an account to see which Nigerian
        regulatory requirements may apply, and why. Results come only from published rules checked against an
        official source, and are general information rather than legal advice.
      </p>
      {rules && rules.length > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Current published rule topics include: {rules.join(", ")}.
        </p>
      )}
      <p className="mt-6 text-sm text-muted-foreground">Loading the interactive checker…</p>
      <div className="mt-6 flex flex-wrap gap-3 text-sm">
        <PublicLink href="/compliance" className="btn btn-secondary">
          Browse business requirements
        </PublicLink>
        <PublicLink href="/library?type=template" className="btn btn-ghost">
          Browse templates
        </PublicLink>
      </div>
    </section>
  );
}

export default async function CheckerPage() {
  const [rules, headerList] = await Promise.all([checkerAvailability(), headers()]);
  const origin = metadataOrigin();
  const nonce = headerList.get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [
            { name: "Home", path: "/" },
            { name: "Check your requirements" },
          ])}
          {...(nonce ? { nonce } : {})}
        />
      )}
      <ClientApp nonce={nonce} fallback={<CheckerSsrShell rules={rules} />} />
    </>
  );
}
