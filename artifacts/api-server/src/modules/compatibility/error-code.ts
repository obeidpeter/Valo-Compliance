/** The code an error carries, or its kind: never its message, which may name a path or an address. */
export function codeOf(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[0-9A-Z_]{1,64}$/.test(code)) return code;
  return error instanceof Error ? error.name : "UNKNOWN";
}
