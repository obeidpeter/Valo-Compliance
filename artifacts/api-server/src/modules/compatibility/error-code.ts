/** The code an error carries, or the one its cause carries, as a failed fetch's does (ENOTFOUND,
 * ECONNREFUSED, CERT_HAS_EXPIRED), or a message that is itself a code, as this codebase's own checks
 * throw, or else its kind: never another message, which may name a path or an address. */
export function codeOf(error: unknown) {
  for (const candidate of [error, (error as { cause?: unknown } | null)?.cause]) {
    const code = (candidate as { code?: unknown } | null)?.code;
    if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/.test(code)) return code;
  }
  if (error instanceof Error && /^[A-Z][A-Z0-9_]{2,63}$/.test(error.message)) return error.message;
  return error instanceof Error ? error.name : "UNKNOWN";
}
