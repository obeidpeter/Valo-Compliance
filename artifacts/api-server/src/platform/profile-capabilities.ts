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
  /** Reading the catalogue and the library's released entries, and what a customer can buy from them. */
  "customer-features": ["development"],
  /** Starting, resuming and reconciling an erasure. */
  privacy: ["development"],
  /** Checkout and the payment provider's events in test mode, with a test key and the sandbox switch. */
  "test-payments": ["development"],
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

/** Refuses unless this process's profile has the capability. Every capability is development's alone
 * until the next slice gives staging its own, so it is refused as development's own check refuses
 * (`DEVELOPMENT_RUNTIME_REQUIRED`). */
export function assertCapability(
  capability: Capability,
  env: Record<string, string | undefined> = environment(),
): void {
  if (!allows(capability, env)) assertDevelopmentRuntime(env);
}
