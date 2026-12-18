import type { ReactNode } from "react";
import { AccountLinks } from "@/islands/account";
import { ConnectionNotice } from "@/islands/connection-notice";
import { MobileDock } from "@/islands/dock";
import { IdentityLoader } from "@/islands/identity";
import { HeaderWithMenu } from "@/islands/menu";
import { MobileNav, PrimaryNav } from "@/islands/primary-nav";
import { PublicQuickFinderDialog } from "@/islands/public-quick-finder";
import { QuickFinderTrigger } from "@/islands/quick-finder";
import { ThemeToggle } from "@/islands/theme-toggle";
import { PublicLink } from "./public-link";
import { DevBanner, SiteFooter } from "./site-chrome";
import { WORDMARK_LINK_CLASS, WordmarkMark } from "./wordmark";

function HomeLink() {
  return (
    <PublicLink href="/" className={WORDMARK_LINK_CLASS} data-testid="link-home">
      <WordmarkMark />
    </PublicLink>
  );
}

/**
 * The frame of every server-rendered public page (decision 0011): the same banner, header, footer and
 * dock as the browser app's shell. The server renders all of it. Islands add what needs the browser:
 * the menu button, the current section in the header, and the account links and dock, which change
 * for a signed-in visitor only once the identity provider has loaded after the page.
 */
export function PublicShell({
  nonce,
  children,
  browseOnly,
  topics,
}: {
  nonce?: string | undefined;
  children: ReactNode;
  browseOnly: boolean;
  topics: string[] | null;
}) {
  return (
    <div className="flex min-h-[100dvh] flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-primary-foreground focus:shadow-lg"
        data-testid="link-skip-main"
      >
        Skip to main content
      </a>
      <DevBanner />
      <HeaderWithMenu
        row={
          <>
            <HomeLink />
            <PrimaryNav browseOnly={browseOnly} />
            <div className="hidden items-center gap-2 lg:flex">
              <QuickFinderTrigger />
              <AccountLinks place="header" />
            </div>
          </>
        }
        mobileAction={
          <QuickFinderTrigger
            iconOnly
            className="min-h-11 min-w-11 !px-2.5"
            testId="button-mobile-quick-finder"
          />
        }
        menu={
          <>
            <MobileNav browseOnly={browseOnly} />
            <div className="mt-4 flex flex-wrap gap-2">
              <AccountLinks place="menu" />
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-4">
              <QuickFinderTrigger compact testId="button-menu-quick-finder" />
              <ThemeToggle testId="button-menu-theme-toggle" />
            </div>
          </>
        }
      />
      <ConnectionNotice />
      <main id="main-content" tabIndex={-1} className="flex-1 outline-none">
        {children}
      </main>
      <SiteFooter LinkTo={PublicLink} wordmark={<HomeLink />} browseOnly={browseOnly} />
      <MobileDock browseOnly={browseOnly} topics={topics} />
      <PublicQuickFinderDialog browseOnly={browseOnly} />
      <IdentityLoader nonce={nonce} />
    </div>
  );
}
