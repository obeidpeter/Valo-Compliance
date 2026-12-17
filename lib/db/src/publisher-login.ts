import pg from "pg";
import { serviceLogin } from "./service-login";
import { PUBLISHER_POOL_MAX } from "./pool-sizes";

/**
 * The database login the publisher connects as (VALO_PUBLISHER_DATABASE_URL). It may become the
 * publisher role and holds nothing itself. The database lets a content version become published
 * only in a session that logged in as this role (migration publisher_login), so the application's
 * own connection, which drafts and reviews, cannot publish whatever role it switches to.
 */
export const PUBLISHER_LOGIN_ROLE = "valo_publisher_login";
/** Set on the error raised when the publisher's connection is not configured, or names another
 * database. Logs keep codes, never messages. */
export const PUBLISHER_LOGIN_UNAVAILABLE_CODE = "VALO_PUBLISHER_LOGIN_UNAVAILABLE";

const publisherLogin = serviceLogin({
  role: PUBLISHER_LOGIN_ROLE,
  setting: "VALO_PUBLISHER_DATABASE_URL",
  unavailableCode: PUBLISHER_LOGIN_UNAVAILABLE_CODE,
  service: "publisher",
  // A release is one short transaction at a time.
  max: PUBLISHER_POOL_MAX,
});

/**
 * The publisher's connection string, checked before anything connects with it: it must log in as
 * the publisher login, and it must lead to the application's own database. A publisher pointed at
 * another database would publish there, or find nothing to publish here.
 */
export const publisherConnectionString = publisherLogin.connectionString;

/**
 * The publisher's own small pool, opened when the publisher first needs it. A login the database
 * refuses, as after an emergency revocation, fails with the publisher's own code.
 */
export const publisherPool = (options: pg.PoolConfig = {}) => publisherLogin.pool(options);

/** Closes the publisher's pool, if one was opened, with the shared pool. */
export const endPublisherPool = () => publisherLogin.end();
