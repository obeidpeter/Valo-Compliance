/** "1,250,000.5" naira -> "125000050" kobo, string math only. Returns null when invalid/blank. */
export function nairaToKobo(input: string): string | null {
  const s = input.trim().replace(/[,\s]/g, "");
  if (!s) return null;
  const m = /^(\d{1,22})(?:\.(\d{0,2}))?$/.exec(s);
  if (!m) return null;
  const kobo = (m[1] + (m[2] ?? "").padEnd(2, "0")).replace(/^0+(?=\d)/, "");
  return kobo.length > 24 ? null : kobo;
}

/**
 * Like `nairaToKobo`, but also strips a leading currency prefix ("₦" or "NGN") for fields where
 * users commonly paste amounts from bank alerts or messages (e.g. "₦1,250,000.50").
 */
export function parsePastedNairaToKobo(input: string): string | null {
  return nairaToKobo(input.trim().replace(/^(?:₦|ngn)\s*/i, ""));
}

export function koboToNaira(kobo: string | null | undefined): string {
  if (!kobo) return "";
  const p = kobo.padStart(3, "0");
  const n = p.slice(0, -2).replace(/^0+(?=\d)/, "");
  const k = p.slice(-2);
  return k === "00" ? n : n + "." + k;
}
