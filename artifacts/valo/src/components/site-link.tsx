import { createContext, createElement, useContext, type ComponentProps } from "react";
import { Link } from "wouter";
import { basePath } from "@/lib/env";
import { isServerPage } from "@/lib/server-pages";
import type { SiteLink } from "./site-chrome";

/**
 * Navigation link for the browser app: uses Wouter for SPA routes and a direct anchor
 * for server-rendered public pages so clicking them never flashes a blank `<ServerPage />` reload.
 */
export const AppLink: SiteLink = ({ href, className, children, "data-testid": testId }) =>
  isServerPage(href) ? (
    <a href={basePath + href} className={className} data-testid={testId}>
      {children}
    </a>
  ) : (
    <Link href={href} className={className} data-testid={testId}>
      {children}
    </Link>
  );

/**
 * The link component a shared component links with. In the browser app it is `AppLink` (SPA router
 * for app routes, plain link for server-rendered public pages). A server-rendered public page
 * provides its own (decision 0011), so the same component links correctly on both kinds of page.
 */
export const SiteLinkContext = createContext<SiteLink>(AppLink);

/** A link made with the page's link component. One component renders it, so a component that
 * links never creates a component while it renders. */
export function SiteLinkTo(props: ComponentProps<SiteLink>) {
  return createElement(useContext(SiteLinkContext), props);
}
