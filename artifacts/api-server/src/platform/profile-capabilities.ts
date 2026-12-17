import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { LIVE_EMAIL_APPROVAL, type LiveEmailApproval } from "@workspace/valo-core/live-email-approval";
import {
  LIVE_PAYMENTS_APPROVAL,
  type LivePaymentsApproval,
} from "@workspace/valo-core/live-payments-approval";
import { environment } from "./settings";
import { workerPaused } from "./worker-topology";
import { assertDevelopmentRuntime, runtimeProfile, type RuntimeProfile } from "./valo-development-runtime";

/** Public copy is descriptive. API permissions always come from the runtime guards. */
export function publicRuntimeStatus(env: Record<string, string | undefined> = environment()) {
  const paused = workerPaused(env);
  const profile = runtimeProfile(env);
  const notice =
    profile === "development"
      ? "Development only. Use fictional data only."
      : profile === "staging"
        ? "Staging. Use test accounts and fictional data only."
        : launchedProduction(env)
          ? "Valo is available to customers."
          : "Private production rehearsal. Customer access is closed.";
  return { notice: paused ? notice + " Background jobs are paused." : notice, backgroundJobsPaused: paused };
}

export function previewWorker(env: Record<string, string | undefined> = environment()) {
  return env.VALO_WORKER_TOPOLOGY === "replit-workspace-preview" && allows("development-tooling", env);
}

/**
 * What each profile may do (docs/architecture/launch-profiles.md, "What each guard becomes"). A product
 * guard in the API asks for one of these, never for development itself (repository rule
 * `profile-capability`), so that a profile is given a capability here, in one place. What the launch change gives
 * production is LAUNCH_CAPABILITIES below, given only once the owner's approval of the launch is in the code.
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
  /** The payment jobs: the provider's events, refunds, disputes, answers to disputes and the reconciliation,
   * wherever payments are taken, in test mode or, in a launched production with the owner's approval of live
   * payments, in live mode (docs/architecture/live-payments.md). */
  payments: ["development", "staging"],
  /** The stand-in sender, which records a message as sent and sends nothing. Its profiles also take the email
   * provider's delivery reports, and the one the development mailer does not have, staging, is the Resend
   * sender's staging profile, which emails only the allowed domains (`portableEmailProfile`,
   * `emailWebhooksAllowed`). */
  "message-stand-in": ["development", "staging"],
  /** The development mailer, which sends through the email provider's test mode, and its delivery reports. Its
   * profile is also the Resend sender's development profile (`portableEmailProfile`). */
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

/**
 * What the launch change gives production (docs/architecture/launch-change.md), only once the owner's approval of
 * the launch is in the code (`LAUNCH_APPROVAL`): what customers use, the request counts the alerts read, erasure,
 * the operational jobs' schedule, each job still only where its own code's capability is given, and page timing,
 * still behind its own setting. Payments, messages, customer AI and the content tools each wait for an approval of
 * their own, and production never gets development's tools.
 */
export const LAUNCH_CAPABILITIES = [
  "customer-features",
  "privacy",
  "request-counts",
  "operational-jobs",
  "page-timings",
] as const satisfies readonly Capability[];

/** What the owner's approval of live payments adds to a launched production (docs/architecture/live-payments.md):
 * the payment jobs. Live payments themselves are `livePayments` below; test payments never run in production. */
export const LIVE_PAYMENTS_CAPABILITIES = ["payments"] as const satisfies readonly Capability[];

/** The word that turns live payments on (VALO_LIVE_PAYMENTS), where the owner has approved them. */
export const LIVE_PAYMENTS_WORD = "approved-live-payments";

/** The word that turns live production email on (VALO_LIVE_EMAIL), where the owner has approved it. */
export const LIVE_EMAIL_WORD = "approved-live-email";

/** The profile determines the mode of stored orders, even when the worker and checkout are paused.
 * This classification never authorises a provider request. Only allows() grants a capability. */
export function profileHasTestOrders(env: Record<string, string | undefined> = environment()) {
  try {
    return (PROFILE_CAPABILITIES["test-payments"] as readonly RuntimeProfile[]).includes(runtimeProfile(env));
  } catch {
    // Invalid profiles get the same generic payment refusal as before.
    return false;
  }
}

/** Whether this process may take live payments: a launched production whose code holds the owner's approval of
 * live payments. Only a test passes an approval; everything else reads the ones in the code. Whether it takes
 * them is also its switch's and its key's to say (modules/commerce, `paymentsMode`). */
export function livePayments(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
): boolean {
  return !workerPaused(env) && payments !== null && launchedProduction(env, approval);
}

/** Whether this process may send live production email: a launched production with an active worker
 * whose code holds the owner's explicit live-email approval. */
export function liveEmail(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  email: LiveEmailApproval | null = LIVE_EMAIL_APPROVAL,
): boolean {
  return !workerPaused(env) && email !== null && launchedProduction(env, approval);
}

/** Which email delivery profile applies for the portable HTTPS Resend adapter: development,
 * domain-allowlisted staging, or owner-approved launched production. */
export function portableEmailProfile(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  email: LiveEmailApproval | null = LIVE_EMAIL_APPROVAL,
): "development" | "staging" | "production" | null {
  if (allows("development-mailer", env)) return "development";
  if (allows("message-stand-in", env)) return "staging";
  if (liveEmail(env, approval, email)) return "production";
  return null;
}

/** Whether this process may accept signed email provider delivery webhooks (development, staging, or
 * owner-approved live-email production; never production rehearsal or unapproved production). */
export function emailWebhooksAllowed(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  email: LiveEmailApproval | null = LIVE_EMAIL_APPROVAL,
): boolean {
  return (
    allows("development-mailer", env) || allows("message-stand-in", env) || liveEmail(env, approval, email)
  );
}

/** Whether this process is production after the owner has approved the launch. Only a test passes an approval;
 * everything else reads the one in the code. Settings that name no profile are never launched. */
export function launchedProduction(
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
) {
  if (approval === null) return false;
  try {
    return runtimeProfile(env) === "production";
  } catch {
    // Settings that name no profile (RUNTIME_PROFILE_INVALID) are no launched production.
    return false;
  }
}

/** Whether this process's profile has the capability: the table's, and in production after the launch, the launch
 * capabilities too, and the payment jobs once live payments are approved as well. Settings that name no profile
 * have none. */
export function allows(
  capability: Capability,
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
) {
  let profile: RuntimeProfile;
  try {
    profile = runtimeProfile(env);
  } catch {
    // Settings that name no profile (RUNTIME_PROFILE_INVALID) are refused every capability.
    return false;
  }
  if (
    workerPaused(env) &&
    (capability === "payments" || capability === "test-payments" || capability === "operational-jobs")
  )
    return false;
  if ((PROFILE_CAPABILITIES[capability] as readonly RuntimeProfile[]).includes(profile)) return true;
  if (profile !== "production" || approval === null) return false;
  return (
    (LAUNCH_CAPABILITIES as readonly Capability[]).includes(capability) ||
    (payments !== null && (LIVE_PAYMENTS_CAPABILITIES as readonly Capability[]).includes(capability))
  );
}

/** Refuses unless this process's profile has the capability. One that only development has is refused as
 * development's own check refuses (`DEVELOPMENT_RUNTIME_REQUIRED`); any other, with
 * `PROFILE_CAPABILITY_REQUIRED`. */
export function assertCapability(
  capability: Capability,
  env: Record<string, string | undefined> = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  payments: LivePaymentsApproval | null = LIVE_PAYMENTS_APPROVAL,
): void {
  if (allows(capability, env, approval, payments)) return;
  const profiles: readonly RuntimeProfile[] = PROFILE_CAPABILITIES[capability];
  if (profiles.length === 1) assertDevelopmentRuntime(env);
  throw Object.assign(new Error(`This profile does not allow ${capability}`), {
    code: "PROFILE_CAPABILITY_REQUIRED",
    capability,
  });
}
