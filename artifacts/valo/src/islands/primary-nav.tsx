"use client";

import { usePathname } from "next/navigation";
import { navigationLinks, inSection } from "@/components/site-chrome";
import { PublicLink } from "@/components/public-link";

/** The header's links, with the section the page belongs to marked as the current one. */
export function PrimaryNav({ browseOnly }: { browseOnly: boolean }) {
  const path = usePathname();
  return (
    <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary">
      {navigationLinks(browseOnly).map((n) => (
        <PublicLink
          key={n.id}
          href={n.href}
          current={inSection(n, path)}
          className="masthead-link"
          data-testid={"link-nav-" + n.id}
        >
          {n.label}
        </PublicLink>
      ))}
    </nav>
  );
}

/** The same links in the phone's menu. */
export function MobileNav({ browseOnly }: { browseOnly: boolean }) {
  const path = usePathname();
  return (
    <nav className="grid gap-1" aria-label="Mobile">
      {navigationLinks(browseOnly).map((n) => (
        <PublicLink
          key={n.id}
          href={n.href}
          current={inSection(n, path)}
          className="rounded-xl px-3 py-3 text-base hover:bg-secondary aria-[current=page]:bg-secondary aria-[current=page]:font-medium"
        >
          {n.label}
        </PublicLink>
      ))}
    </nav>
  );
}
