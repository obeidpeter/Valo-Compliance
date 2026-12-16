import type { SiteLink } from "./site-chrome";
import { SiteLinkTo } from "./site-link";
import { BreadcrumbsView, type BreadcrumbItem } from "./breadcrumbs-view";

export type { BreadcrumbItem };

/**
 * Accessible hierarchical trail for deep screens so users always know where they are and can jump
 * back to any parent section in one click.
 */
export function Breadcrumbs({
  items,
  className,
  linkComponent = SiteLinkTo,
}: {
  items: readonly BreadcrumbItem[];
  className?: string;
  linkComponent?: SiteLink;
}) {
  return <BreadcrumbsView items={items} className={className} linkComponent={linkComponent} />;
}
