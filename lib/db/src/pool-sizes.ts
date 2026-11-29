/**
 * The sizes of the database pools: the default and the largest a configuration may give the two main
 * pools, and the parser of a configured size. Nothing here connects, so code that only counts
 * connections can import it without a database (`@workspace/db/pool-sizes`).
 */
export const DEFAULT_POOL_MAX = 10;
export const MAX_CONFIGURED_POOL_SIZE = 100;

/** Parses an explicit pool size (1–100) or falls back when unset. Refuses invalid values. */
export function configuredPoolMax(raw: string | undefined, fallback = DEFAULT_POOL_MAX): number {
  if (raw === undefined || raw === "") return fallback;
  if (raw.trim() !== raw || !/^[1-9][0-9]{0,2}$/.test(raw)) throw Error("INVALID_DB_POOL_MAX");
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_CONFIGURED_POOL_SIZE)
    throw Error("INVALID_DB_POOL_MAX");
  return value;
}
