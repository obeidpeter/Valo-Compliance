import type { ComponentType, ReactNode } from "react";
import { QuickFinderTrigger } from "@/islands/quick-finder";
import { ThemeToggle } from "@/islands/theme-toggle";
import { basePath } from "@/lib/env";
import { launchedSite } from "@/lib/launch";

/**
 * The site's header links, footer and development banner, shared by the browser app's shell and the
 * server-rendered public pages' shell (decision 0011), so both show the same site. Each shell passes
 * the link component it navigates with.
 */
export type SiteLink = ComponentType<{
  href: string;
  className?: string;
  children?: ReactNode;
  "data-testid"?: string;
}>;

/**
 * The header's links: what a visitor can do, in the customer's words. `under` lists the addresses a
 * link's section covers, so every page of the section marks it as the current one.
 */
export const NAV = [
  { id: "documents", href: "/library?type=template", label: "Templates", under: ["/library"] },
  { id: "checker", href: "/checker", label: "Check requirements", under: ["/checker"] },
  {
    id: "guidance",
    href: "/compliance",
    label: "Guides & industries",
    under: ["/compliance", "/resources", "/industries"],
  },
  { id: "pricing", href: "/pricing", label: "Pricing", under: ["/pricing"] },
  {
    id: "help",
    href: "/help",
    label: "Help",
    under: [
      "/help",
      "/glossary",
      "/updates",
      "/free-invoice-template-nigeria",
      "/quotation-template-nigeria",
      "/employment-contract-nigeria",
      "/business-registration-nigeria",
      "/nafdac-preparation",
      "/contact",
      "/support",
      "/account-access",
    ],
  },
] as const;

/** An unavailable check should lead to reading, on both the public and signed-in site shells. */
export const navigationLinks = (browseOnly: boolean) =>
  NAV.map((link) =>
    browseOnly && link.id === "checker"
      ? { ...link, href: "/library?type=guidance", label: "Requirements", under: [] }
      : link,
  );

/** Whether the page at this address belongs to the section a header link opens. */
export const inSection = (section: { under: readonly string[] }, path: string) =>
  section.under.some((start) => path === start || path.startsWith(start + "/"));

/** The pages the header's Guidance link groups, with the name each has on the guidance tabs. */
export const GUIDANCE_PAGES = [
  { href: "/compliance", label: "Overview" },
  { href: "/resources", label: "By topic" },
  { href: "/industries", label: "By industry" },
] as const;

export const FOOTER_COLUMNS = [
  {
    title: "Product",
    links: [
      ["/library?type=template", "Templates"],
      ["/checker", "Check requirements"],
      ["/compliance", "Guides & industries"],
      ["/pricing", "Pricing"],
    ],
  },
  {
    title: "Help",
    links: [
      ["/help", "Help centre"],
      ["/glossary", "Business glossary"],
      ["/updates", "Guide updates"],
      ["/contact", "Contact us"],
      ["/account-access", "Trouble signing in"],
    ],
  },
  {
    title: "Company",
    links: [
      ["/about", "About Valo"],
      ["/services", "Services"],
      ["/privacy", "Privacy"],
      ["/terms", "Terms"],
    ],
  },
] as const;

/** A tab that joins the pages of one section, filled on the page shown. The guidance pages and the
 * workspace's sections use the same tabs. */
export const sectionTab = (current: boolean) =>
  "inline-flex min-h-11 items-center rounded-full border px-4 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring " +
  (current ? "border-foreground bg-foreground text-background" : "border-border hover:bg-secondary");

/** A button of the phone's bar. Its words may wrap, so the two buttons fit side by side on the
 * narrowest phone. */
export const DOCK_BUTTON = "btn min-h-11 w-full px-2 text-center text-sm leading-tight whitespace-normal";

/** The banner every page opens with. A build names its copy of Valo as it names its sign-in key: staging's
 * build says it is staging (docs/architecture/launch-profiles.md), and every other build what it has said,
 * until the launched site, which has none (docs/architecture/launch-change.md). */
export function DevBanner({ profile = process.env.NEXT_PUBLIC_VALO_ENVIRONMENT }: { profile?: string } = {}) {
  if (launchedSite()) return null;
  const staging = profile === "staging";
  return (
    <div
      className="border-b border-border bg-foreground px-4 py-2 text-center text-[0.78rem] text-background/85"
      data-testid="text-dev-banner"
    >
      <span className="font-mono uppercase tracking-wider text-background">
        {staging ? "Staging" : "Development build"}
      </span>
      <span className="mx-2 opacity-40">/</span>
      {staging ? (
        "A test copy of Valo. Sign in with a test account, and use made-up details only."
      ) : (
        <>
          Not launched. Use made-up details only — no real customer or confidential data.{" "}
          <a
            href={`${basePath}/development`}
            className="whitespace-nowrap text-background underline underline-offset-2"
            data-testid="link-dev-notes"
          >
            Developer notes
          </a>
        </>
      )}
    </div>
  );
}

export function SiteFooter({
  LinkTo,
  wordmark,
  browseOnly,
}: {
  LinkTo: SiteLink;
  wordmark: ReactNode;
  browseOnly?: boolean;
}) {
  return (
    <footer className="border-t border-border bg-sidebar pb-[calc(env(safe-area-inset-bottom)+5.5rem)] lg:pb-0">
      <div className="mx-auto grid max-w-7xl gap-10 px-5 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr] lg:px-8">
        <div>
          {wordmark}
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted-foreground">
            Business documents and source-backed guidance for Nigerian small businesses.
          </p>
        </div>
        {FOOTER_COLUMNS.map((column) => (
          <FooterCol
            key={column.title}
            LinkTo={LinkTo}
            {...column}
            links={column.links.filter(([href]) => !browseOnly || href !== "/checker")}
          />
        ))}
      </div>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-5 text-xs text-muted-foreground lg:px-8">
        <p>Valo does not provide legal, tax or accounting advice, and no regulator endorses it.</p>
        <div className="flex flex-wrap items-center gap-2">
          <QuickFinderTrigger compact testId="button-footer-quick-finder" />
          <ThemeToggle />
        </div>
      </div>
    </footer>
  );
}

function FooterCol({
  title,
  links,
  LinkTo,
}: {
  title: string;
  links: readonly (readonly [string, string])[];
  LinkTo: SiteLink;
}) {
  return (
    <div>
      <p className="eyebrow mb-4">{title}</p>
      <ul className="grid gap-2.5 text-sm">
        {links.map(([href, label]) => (
          <li key={href}>
            <LinkTo href={href} className="text-foreground/80 hover:text-foreground">
              {label}
            </LinkTo>
          </li>
        ))}
      </ul>
    </div>
  );
}
