/**
 * The sizes of the database pools: the default and the largest a configuration may give the two main
 * pools, the most each other pool opens in a process, and the parser of a configured size. Nothing here connects, so code that only counts
 * connections can import it without a database (`@workspace/db/pool-sizes`).
 */
export const DEFAULT_POOL_MAX = 10;
export const MAX_CONFIGURED_POOL_SIZE = 100;

/** Each of the drafting and review logins' pools (service-login.ts). */
export const SERVICE_LOGIN_POOL_MAX = 2;
/** The publisher's pool, in the one command that publishes (publisher-login.ts). */
export const PUBLISHER_POOL_MAX = 2;
/** The job queue's own pool, in the worker (the API's modules/exports). */
export const QUEUE_POOL_MAX = 3;
/** The erasure's lock pool (the API's modules/privacy). */
export const ERASURE_LOCK_POOL_MAX = 2;

/** Parses an explicit pool size (1–100) or falls back when unset. Refuses invalid values. */
export function configuredPoolMax(raw: string | undefined, fallback = DEFAULT_POOL_MAX): number {
  if (raw === undefined || raw === "") return fallback;
  if (raw.trim() !== raw || !/^[1-9][0-9]{0,2}$/.test(raw)) throw Error("INVALID_DB_POOL_MAX");
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_CONFIGURED_POOL_SIZE)
    throw Error("INVALID_DB_POOL_MAX");
  return value;
}
