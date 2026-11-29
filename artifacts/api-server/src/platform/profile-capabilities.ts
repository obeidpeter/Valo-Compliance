import { environment } from "./settings";
import { assertDevelopmentRuntime, runtimeProfile, type RuntimeProfile } from "./valo-development-runtime";

/**
 * What each profile may do (docs/architecture/launch-profiles.md, "What each guard becomes"). A product
 * guard in the API asks for one of these, never for development itself (repository rule
 * `profile-capability`), so that a profile is given a capability here, in one place, and the launch change
 * says in this table what it gives production.
 */
export const PROFILE_CAPABILITIES = {
  /** The test fixtures and crash harnesses, the stand-ins a test puts in place of a provider, the isolated
   * recovery drill, the editorial proof and the development site's own address. */
  "development-tooling": ["development"],
  /** Reading the catalogue and the library's released entries, and what a customer can buy from them,
   * each checked against the publication policies' files, which the API image carries (slice 2c). */
  "customer-features": ["development", "staging"],
  /** The request counts that the alerts read, wherever requests past the health check are served. */
  "request-counts": ["development", "staging"],
  /** Counting the timings the public pages report of real visits (docs/architecture/page-timing.md), where
   * VALO_PAGE_TIMING is also on. Staging and production get it only with the launch change. */
  "page-timings": ["development"],
  /** The operational jobs' schedule: the worker's timekeeper and its jobs, each only where the profile also
   * has the capability that job's own code asks for (modules/operations, `OPERATIONAL_DOMAIN_NEEDS`). */
  "operational-jobs": ["development", "staging"],
  /** Starting, resuming and reconciling an erasure. Staging's accounts are the identity provider's, whose
   * identifiers are not synthetic, so an erasure there waits for the owner (launch-profiles.md). */
  privacy: ["development"],
  /** Checkout and the payment provider's events in test mode, with a test key and the sandbox switch. */
  "test-payments": ["development", "staging"],
  /** The stand-in sender, which records a message as sent and sends nothing. */
  "message-stand-in": ["development", "staging"],
  /** The development mailer, which sends through the email provider's test mode, and its delivery reports. */
  "development-mailer": ["development"],
  /** The drafting assistant. */
  "customer-ai": ["development"],
  /** The finite AI allocation: its packages, the owner's approvals of them and the dispatcher that the
   * operator commands' reviews, evaluations and challenges go through. */
  "finite-ai": ["development"],
  /** The publisher, the staff library's editing, the owner's sign-offs and checks, the source register, its
   * captures, checks and reviews, the reviewed route, preparations and acceptance reviews. */
  "content-tools": ["development"],
} as const satisfies Record<string, readonly RuntimeProfile[]>;

export type Capability = keyof typeof PROFILE_CAPABILITIES;

/** Whether this process's profile has the capability. Settings that name no profile have none. */
export function allows(capability: Capability, env: Record<string, string | undefined> = environment()) {
  let profile: RuntimeProfile;
  try {
    profile = runtimeProfile(env);
  } catch {
    // Settings that name no profile (RUNTIME_PROFILE_INVALID) are refused every capability.
    return false;
  }
  return (PROFILE_CAPABILITIES[capability] as readonly RuntimeProfile[]).includes(profile);
}

/** Refuses unless this process's profile has the capability. One that only development has is refused as
 * development's own check refuses (`DEVELOPMENT_RUNTIME_REQUIRED`); any other, with
 * `PROFILE_CAPABILITY_REQUIRED`. */
export function assertCapability(
  capability: Capability,
  env: Record<string, string | undefined> = environment(),
): void {
  if (allows(capability, env)) return;
  const profiles: readonly RuntimeProfile[] = PROFILE_CAPABILITIES[capability];
  if (profiles.length === 1) assertDevelopmentRuntime(env);
  throw Object.assign(new Error(`This profile does not allow ${capability}`), {
    code: "PROFILE_CAPABILITY_REQUIRED",
    capability,
  });
}
