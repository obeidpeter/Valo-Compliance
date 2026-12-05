import type { BuildStatus } from "@workspace/api-client-react";
import { GetBuildStatusResponse } from "@workspace/api-zod";
import { PageHeader } from "@/components/page-parts";
import { PublicLink } from "@/components/public-link";
import { launchedSite } from "@/lib/launch";
import { PaymentsStatus } from "@/islands/payments-status";
import { readForPage } from "@/server/page-api";
import { fixedPageMetadata } from "@/server/page-metadata";

export const generateMetadata = () => fixedPageMetadata("/pricing");

export default async function Pricing() {
  const status = await readForPage<BuildStatus>("/public/status", GetBuildStatusResponse);
  return (
    <div className="mx-auto max-w-5xl px-5 py-14 lg:px-8">
      <PageHeader eyebrow="Pricing" title="Free and paid templates">
        Free editions are labelled Free. Each paid edition with an offer shows its one-time price in naira and
        the licence for using that edition.
      </PageHeader>
      <div className="directory-grid md:grid-cols-2">
        <div className="bg-card p-6 sm:p-8">
          <h2 className="font-display text-3xl">Choose a template</h2>
          <p className="mt-3 text-muted-foreground">
            Open a template to check its file format and terms. Sign in to download a free edition or find an
            edition you already own in My templates.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <PublicLink href="/library?type=template&access=free" className="btn btn-primary">
              Browse free templates
            </PublicLink>
            <PublicLink href="/library?type=template&access=premium" className="btn btn-ghost">
              View paid editions and prices
            </PublicLink>
          </div>
        </div>
        <div className="bg-accent p-6 sm:p-8">
          <h2 className="eyebrow">Real payments</h2>
          <PaymentsStatus live={status.ok ? status.data.livePaymentsEnabled : null} />
          <p className="mt-3 text-muted-foreground">
            You can check requirements without an account. Sign in to save a result or a document.{" "}
            {launchedSite() ? null : "Use made-up business details on this preview."}
          </p>
        </div>
      </div>
    </div>
  );
}
