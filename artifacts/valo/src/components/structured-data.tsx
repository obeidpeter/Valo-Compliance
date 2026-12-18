import { isValidElement, type ReactNode } from "react";

export type StructuredDataNode = Record<string, unknown>;

/** Serializes JSON-LD safely for inline `<script type="application/ld+json">` without raw HTML
 * injection or script-tag breakout. */
export function safeJsonLd(data: StructuredDataNode): string {
  return JSON.stringify(data)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/** Renders a schema.org JSON-LD script block cleanly in React 19 without dangerouslySetInnerHTML,
 * carrying the per-response CSP nonce so strict script-nonce and hostile-markup checks pass. */
export function StructuredData({
  data,
  nonce,
}: {
  data: StructuredDataNode | null | undefined;
  nonce?: string;
}) {
  if (!data) return null;
  return (
    <script type="application/ld+json" {...(nonce ? { nonce } : {})}>
      {safeJsonLd(data)}
    </script>
  );
}

/** Flattens visible ReactNode content (strings, numbers, nested links/elements) into clean plain text
 * so FAQPage structured data always matches what the visitor sees. */
export function extractNodeText(node: ReactNode): string {
  const parts: string[] = [];
  const walk = (value: ReactNode) => {
    if (value == null || typeof value === "boolean") return;
    if (typeof value === "string" || typeof value === "number") {
      parts.push(String(value));
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (isValidElement<{ children?: ReactNode }>(value)) {
      walk(value.props.children);
    }
  };
  walk(node);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export function websiteStructuredData(origin: string): StructuredDataNode {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "Valo",
        url: origin,
        logo: `${origin}/icon-512.png`,
        description: "Business documents and source-backed guidance for Nigerian small businesses.",
      },
      {
        "@type": "WebSite",
        "@id": `${origin}/#website`,
        name: "Valo",
        url: origin,
        inLanguage: "en-NG",
        publisher: { "@id": `${origin}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${origin}/library?q={search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
    ],
  };
}

export function breadcrumbStructuredData(
  origin: string,
  items: { name: string; path?: string }[],
): StructuredDataNode {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      ...(item.path ? { item: `${origin}${item.path}` } : {}),
    })),
  };
}

export function articleStructuredData(input: {
  origin: string;
  path: string;
  headline: string;
  description: string;
  dateModified?: string | null;
  section?: string | null;
}): StructuredDataNode {
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: input.headline,
    description: input.description,
    inLanguage: "en-NG",
    mainEntityOfPage: `${input.origin}${input.path}`,
    image: `${input.origin}/og-image.png`,
    author: {
      "@type": "Organization",
      name: "Valo",
      url: input.origin,
    },
    publisher: {
      "@type": "Organization",
      name: "Valo",
      url: input.origin,
      logo: {
        "@type": "ImageObject",
        url: `${input.origin}/icon-512.png`,
      },
    },
    ...(input.section ? { articleSection: input.section } : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
  };
}

export function faqStructuredData(entries: { question: string; answer: string }[]): StructuredDataNode {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: "en-NG",
    mainEntity: entries.map((entry) => ({
      "@type": "Question",
      name: entry.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: entry.answer,
      },
    })),
  };
}

function koboToSchemaPrice(amountKobo: number): string {
  const whole = Math.floor(amountKobo / 100);
  const kobo = Math.abs(amountKobo % 100);
  return `${whole}.${String(kobo).padStart(2, "0")}`;
}

export function templateStructuredData(input: {
  origin: string;
  slug: string;
  title: string;
  description: string;
  dateModified?: string | null;
  formats?: readonly ("docx" | "pdf")[];
  access?: "free" | "premium";
  amountKobo?: number | null;
}): StructuredDataNode {
  const url = `${input.origin}/library/${encodeURIComponent(input.slug)}`;
  const encodingFormats = (input.formats ?? []).map((format) =>
    format === "docx"
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : "application/pdf",
  );
  const offer =
    input.access === "free"
      ? {
          "@type": "Offer",
          priceCurrency: "NGN",
          price: "0",
          availability: "https://schema.org/InStock",
          url,
        }
      : typeof input.amountKobo === "number" && input.amountKobo > 0
        ? {
            "@type": "Offer",
            priceCurrency: "NGN",
            price: koboToSchemaPrice(input.amountKobo),
            availability: "https://schema.org/InStock",
            url,
          }
        : undefined;
  return {
    "@context": "https://schema.org",
    "@type": "DigitalDocument",
    name: input.title,
    description: input.description,
    url,
    inLanguage: "en-NG",
    isAccessibleForFree: input.access === "free",
    publisher: {
      "@type": "Organization",
      name: "Valo",
      url: input.origin,
      logo: {
        "@type": "ImageObject",
        url: `${input.origin}/icon-512.png`,
      },
    },
    ...(encodingFormats.length === 1
      ? { encodingFormat: encodingFormats[0] }
      : encodingFormats.length > 1
        ? { encodingFormat: encodingFormats }
        : {}),
    ...(input.dateModified ? { dateModified: input.dateModified } : {}),
    ...(offer ? { offers: offer } : {}),
  };
}
