import type { Metadata } from "next";
import { PublicLink } from "@/components/public-link";
import { PageHeader } from "@/components/page-parts";

export const metadata: Metadata = {
  title: "Page not found — Valo",
  robots: { index: false, follow: false },
};

export default function PublicNotFound() {
  return (
    <div className="mx-auto max-w-3xl px-5 py-16 lg:px-8">
      <PageHeader eyebrow="404" title="Page not found">
        The template, guide, or page you requested is not currently published or has been moved.
      </PageHeader>
      <div className="mt-8 flex flex-wrap gap-3">
        <PublicLink href="/library?type=template" className="btn btn-primary">
          Browse templates
        </PublicLink>
        <PublicLink href="/resources" className="btn btn-secondary">
          Browse guides
        </PublicLink>
        <PublicLink href="/" className="btn btn-ghost">
          Go to home
        </PublicLink>
      </div>
    </div>
  );
}
