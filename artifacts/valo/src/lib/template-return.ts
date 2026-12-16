/** The sign-in address on a template's page, which carries the template so the visitor comes back to it. */
export const templateSignInPath = (slug: string) =>
  "/sign-in?start=" + encodeURIComponent("template-" + slug);

/** Back to the template's own page after sign-in or sign-up. Nothing for an address that is not a
 * template's: a slug never holds a slash, a query or a fragment, and is never "." or "..". */
export function templateStartPath(start: string | null | undefined) {
  const match = /^template-([^/\\?#]+)$/.exec(start ?? "");
  return match && match[1] !== "." && match[1] !== ".."
    ? "/library/" + encodeURIComponent(match[1]!)
    : undefined;
}
