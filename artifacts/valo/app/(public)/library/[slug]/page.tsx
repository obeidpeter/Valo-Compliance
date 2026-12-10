import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { BuildStatus, ReleasedTemplate } from "@workspace/api-client-react";
import { GetBuildStatusResponse, GetReleasedTemplateResponse } from "@workspace/api-zod";
import { breadcrumbStructuredData, StructuredData } from "@/components/structured-data";
import { metadataOrigin } from "@/lib/public-metadata";
import { TemplateDetail } from "@/public-screens/template-detail";
import { readForPage } from "@/server/page-api";
import { detailPageMetadata } from "@/server/page-metadata";
import { segment } from "@/server/public-api";

type Params = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Params) {
  return detailPageMetadata(`/library/${encodeURIComponent((await params).slug)}`);
}

export default async function TemplatePage({ params }: Params) {
  const { slug } = await params;
  const [read, status] = await Promise.all([
    readForPage<ReleasedTemplate>(`/public/templates/${segment(slug)}`, GetReleasedTemplateResponse),
    readForPage<BuildStatus>("/public/status", GetBuildStatusResponse),
  ]);
  if (!read.ok && read.reason === "not-found") notFound();
  const origin = metadataOrigin();
  const nonce = (await headers()).get("x-valo-nonce") ?? undefined;
  return (
    <>
      {origin && read.ok && (
        <StructuredData
          data={breadcrumbStructuredData(origin, [
            { name: "Home", path: "/" },
            { name: "Templates", path: "/library" },
            { name: read.data.title },
          ])}
          {...(nonce ? { nonce } : {})}
        />
      )}
      <TemplateDetail
        slug={slug}
        initial={read.ok ? read.data : read.reason === "not-found" ? "missing" : undefined}
        initialStatus={status.ok ? status.data : undefined}
      />
    </>
  );
}
