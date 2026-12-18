import { headers } from "next/headers";
import ClientApp from "@/client-app";
import { WORDMARK_LINK_CLASS, WordmarkMark } from "@/components/wordmark";
import { SiteFooter } from "@/components/site-chrome";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { PublicLink } from "@/components/public-link";
import { metadataOrigin } from "@/lib/public-metadata";
import { checkerAvailability } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/checker");

/**
 * Server-rendered semantic shell for `/checker` wrapped in the site's masthead/footer frame so
 * crawlers and slow connections receive real content without layout shift when the app hydrates.
 */
function CheckerSsrShell({ rules }: { rules: string[] | null }) {
  const browseOnly = rules !== null && rules.length === 0;
  const wordmark = (
    <PublicLink href="/" className={WORDMARK_LINK_CLASS} data-testid="link-home">
      <WordmarkMark />
    </PublicLink>
  );
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <header className="masthead">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-5 lg:px-8">
          {wordmark}
          <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
            <PublicLink href="/library?type=template" className="masthead-link">
              Templates
            </PublicLink>
            <PublicLink href="/checker" className="masthead-link">
              Check requirements
            </PublicLink>
            <PublicLink href="/compliance" className="masthead-link">
              Guides &amp; industries
            </PublicLink>
            <PublicLink href="/pricing" className="masthead-link">
              Pricing
            </PublicLink>
            <PublicLink href="/help" className="masthead-link">
              Help
            </PublicLink>
          </nav>
        </div>
      </header>
      <main id="main-content" className="flex-1">
        <section
          className="mx-auto max-w-6xl px-5 py-10 lg:px-8 lg:py-14"
          aria-busy="true"
          aria-label="Loading requirements check"
        >
          <p className="eyebrow">Personalised guidance</p>
          <h1 className="font-display mt-2 text-4xl leading-tight sm:text-5xl">Check your requirements</h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Answer a few questions about your business without creating an account to see which Nigerian
            regulatory requirements may apply, and why. Results come only from published rules checked against
            an official source, and are general information rather than legal advice.
          </p>
          {rules && rules.length > 0 && (
            <p className="mt-4 text-sm text-muted-foreground">
              Current published rule topics include: {rules.join(", ")}.
            </p>
          )}
          <p className="mt-6 text-sm text-muted-foreground">Loading the interactive check…</p>
          <div className="mt-6 flex flex-wrap gap-3 text-sm">
            <PublicLink href="/compliance" className="btn btn-secondary">
              Browse business requirements
            </PublicLink>
            <PublicLink href="/library?type=template" className="btn btn-ghost">
              Browse templates
            </PublicLink>
          </div>
        </section>
      </main>
      <SiteFooter LinkTo={PublicLink} wordmark={wordmark} browseOnly={browseOnly} />
    </div>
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
