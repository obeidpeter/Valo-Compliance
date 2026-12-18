import { ChevronRight } from "lucide-react";
import type { SiteLink } from "./site-chrome";
import { cn } from "@/lib/utils";

export type BreadcrumbItem = {
  label: string;
  href?: string;
  testId?: string;
};

/** Server-safe breadcrumb list for pages that supply their own link component (such as PublicLink). */
export function BreadcrumbsView({
  items,
  className,
  linkComponent: Link,
}: {
  items: readonly BreadcrumbItem[];
  className?: string | undefined;
  linkComponent: SiteLink;
}) {
  if (items.length === 0) return null;
  return (
    <nav
      aria-label="Breadcrumb"
      className={cn("min-w-0 max-w-full text-sm text-muted-foreground", className)}
    >
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={`${item.label}-${index}`} className="flex max-w-full min-w-0 items-center gap-1.5">
              {index > 0 && <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden="true" />}
              {item.href && !isLast ? (
                <Link
                  href={item.href}
                  className="inline-flex min-h-11 min-w-11 items-center rounded-sm px-1 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:min-h-8 sm:min-w-0 sm:px-0"
                  {...(item.testId ? { "data-testid": item.testId } : {})}
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  className={cn(
                    "block min-w-0 max-w-full truncate sm:max-w-md",
                    isLast && "font-medium text-foreground",
                  )}
                  aria-current={isLast ? "page" : undefined}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
