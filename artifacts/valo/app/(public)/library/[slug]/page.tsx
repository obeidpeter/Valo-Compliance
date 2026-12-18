import { headers } from "next/headers";
import type { BuildStatus, PublicBundleOffer, ReleasedTemplate } from "@workspace/api-client-react";
import {
  GetBuildStatusResponse,
  GetReleasedTemplateResponse,
  ListPublicBundlesResponse,
} from "@workspace/api-zod";
import {
  breadcrumbStructuredData,
  StructuredData,
  templateStructuredData,
} from "@/components/structured-data";
import { metadataOrigin } from "@/lib/public-metadata";
import { TemplateDetail } from "@/public-screens/template-detail";
import { readForPage } from "@/server/page-api";
import { templatePageMetadata } from "@/server/page-metadata";
import { segment } from "@/server/public-api";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params) {
  return templatePageMetadata((await params).slug);
}

export default async function TemplatePage({ params }: Params) {
  const { slug } = await params;
  const [read, status, bundlesRead] = await Promise.all([
    readForPage<ReleasedTemplate>(`/public/templates/${segment(slug)}`, GetReleasedTemplateResponse),
    readForPage<BuildStatus>("/public/status", GetBuildStatusResponse),
    readForPage<PublicBundleOffer[]>("/public/bundles", ListPublicBundlesResponse),
  ]);
  const matchingBundles =
    read.ok && bundlesRead.ok
      ? bundlesRead.data.filter((bundle) =>
          bundle.templates.some(
            (template) => template.edition === read.data.id || template.slug === read.data.slug,
          ),
        )
      : [];
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && read.ok && (
        <>
          <StructuredData
            data={breadcrumbStructuredData(origin, [
              { name: "Home", path: "/" },
              { name: "Templates", path: "/library?type=template" },
              { name: read.data.title },
            ])}
            {...(nonce ? { nonce } : {})}
          />
          <StructuredData
            data={templateStructuredData({
              origin,
              slug: read.data.slug,
              title: read.data.title,
              description: read.data.summary,
              dateModified: read.data.reviewedAt,
              formats: read.data.formats,
              ...(read.data.access ? { access: read.data.access } : {}),
              amountKobo: read.data.offer?.amountKobo ?? null,
            })}
            {...(nonce ? { nonce } : {})}
          />
        </>
      )}
      <TemplateDetail
        slug={slug}
        initial={read.ok ? read.data : read.reason === "not-found" ? "missing" : undefined}
        initialStatus={status.ok ? status.data : undefined}
        matchingBundles={matchingBundles}
      />
    </>
  );
}
