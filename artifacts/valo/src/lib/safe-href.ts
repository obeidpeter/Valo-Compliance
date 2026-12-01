function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

/**
 * Link-scheme guards for URLs drawn from saved or API data (OWASP ASVS v5.0.0-1.2.2).
 * Prevents javascript:, data:, vbscript:, http:, credential-bearing or protocol-relative URLs
 * from being rendered into anchor href attributes.
 */
export function safeExternalHref(url: string | null | undefined): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed || hasControlCharacter(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return undefined;
    if (!parsed.hostname || parsed.username || parsed.password) return undefined;
    return parsed.pathname === "/" && !trimmed.endsWith("/") && !parsed.search && !parsed.hash
      ? parsed.origin
      : parsed.href;
  } catch {
    return undefined;
  }
}

export function safeInternalHref(path: string | null | undefined): string | undefined {
  if (typeof path !== "string") return undefined;
  const trimmed = path.trim();
  if (!trimmed || hasControlCharacter(trimmed) || trimmed.includes("\\")) return undefined;
  if (trimmed.startsWith("#")) return trimmed;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  return undefined;
}
