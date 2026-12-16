/**
 * A PostgreSQL error as the driver reports it: the driver's wrapper keeps the database's error as its
 * cause.
 */
export function postgresError(error: unknown) {
  const e = error as { cause?: { code?: string; constraint?: string }; code?: string; constraint?: string };
  return e.cause ?? e;
}

/** A PostgreSQL error's code, through the driver's wrapper. */
export const postgresCode = (error: unknown) => postgresError(error).code;
