/**
 * A site origin from configuration: a plain https origin, or http where the caller allows it (development's
 * tooling), with no credentials, path, query or fragment. Anything else is no origin.
 */
export function parseSiteOrigin(raw: string | undefined, allowHttp: boolean): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (
      !["https:", "http:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.pathname !== "/" ||
      parsed.search ||
      parsed.hash
    )
      return undefined;
    if (!allowHttp && parsed.protocol !== "https:") return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}
