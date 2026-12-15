/**
 * The public pages the server renders (decision 0011), each with its own route under app/(public).
 * Every other page renders in the browser app. Moving between the two loads the new page in full: a
 * server-rendered page links to a browser page with a plain link, the browser app links to a
 * server-rendered page with a plain link, and the browser app hands any other way it reaches one to
 * the server with a reload (components/server-page.tsx).
 */
export const SERVER_PAGES: readonly string[] = [
  "/",
  "/terms",
  "/about",
  "/glossary",
  "/updates",
  "/free-invoice-template-nigeria",
  "/quotation-template-nigeria",
  "/employment-contract-nigeria",
  "/business-registration-nigeria",
  "/nafdac-preparation",
  "/help",
  "/contact",
  "/privacy",
  "/pricing",
  "/library",
  "/resources",
  "/industries",
  "/compliance",
  "/services",
];

/** The released items' own pages, which the server renders too. */
const SERVER_ITEM_PAGE = /^\/(library|resources|industries)\/[^/]+$/;

/**
 * The page a page timing report names (docs/architecture/page-timing.md): a server-rendered page by its
 * path, and a released item's page by its section followed by /*, never the item. Null for any other page.
 */
export function pageTimingPage(path: string) {
  if (SERVER_PAGES.includes(path)) return path;
  const item = SERVER_ITEM_PAGE.exec(path);
  return item ? `/${item[1]}/*` : null;
}

/** Whether the server renders the page at this address, ignoring its query and fragment. */
export function isServerPage(href: string) {
  const path = href.split(/[?#]/)[0] ?? "";
  return SERVER_PAGES.includes(path) || SERVER_ITEM_PAGE.test(path);
}
