import { environment } from "./settings";

/** Domains reserved for testing and documentation (RFC 2606 and RFC 6761), which no real mailbox uses:
 * the ones the tests' and fixtures' addresses must use too (scripts/src/valo/synthetic-data.test.ts). */
const RESERVED_DOMAIN = /(^|\.)(example\.(com|org|net)|test|example|invalid|localhost)$/i;

/** Whether a domain is reserved for testing, or under one that is. */
export function reservedDomain(domain: string): boolean {
  return RESERVED_DOMAIN.test(domain);
}

/** Whether an email address is at a domain reserved for testing. */
export function syntheticAddress(address: string): boolean {
  const at = address.lastIndexOf("@");
  return at > 0 && at < address.length - 1 && reservedDomain(address.slice(at + 1));
}

/** Whether this process lets in an identity whose verified main email address is `address`. Staging lets
 * in only synthetic identities, so no real person's account reaches its database
 * (docs/architecture/launch-profiles.md, slice 1b); every other profile lets in whoever the identity
 * provider verified, as before. */
export function admitsIdentity(
  address: string,
  env: Record<string, string | undefined> = environment(),
): boolean {
  return env.VALO_ENVIRONMENT !== "staging" || syntheticAddress(address);
}
