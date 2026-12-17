import { clerkClient, getAuth } from "@clerk/express";
import type { Request } from "express";
import { ValoProblem } from "./valo-problem";
import { admitsIdentity } from "./synthetic-identities";

export type ManagedSessionDependencies = {
  auth: (req: Request) => {
    userId: string | null;
    sessionId: string | null;
    sessionClaims?: { fva?: unknown } | null;
    has: (check: { reverification: "strict_mfa" }) => boolean;
  };
  session: (id: string) => Promise<{ status: string; userId: string }>;
  user: (id: string) => Promise<{
    id: string;
    banned: boolean;
    locked: boolean;
    twoFactorEnabled?: boolean;
    primaryEmailAddressId: string | null;
    emailAddresses: { id: string; emailAddress: string; verification: { status: string } | null }[];
  }>;
  /** Whose verified main address may sign in: everyone's, except in staging (admitsIdentity). */
  admits?: (address: string) => boolean;
};

/** Clerk's strict_mfa deliberately falls back to one factor for unenrolled users.
 * Staff access must not downgrade. Only verified token claims and the live user
 * record can establish both factors; request headers/body are never consulted. */
export function hasRecentBothFactors(ages: unknown): boolean {
  return (
    Array.isArray(ages) &&
    ages.length === 2 &&
    ages.every((age) => Number.isInteger(age) && age >= 0 && age < 10)
  );
}

export type VerifiedStaffActor = {
  identityId: string;
  mfaEnrolled: boolean;
  verifiedAt: number;
  recentMfa: boolean;
};

/** Reads a session and its user from Clerk each time it is asked. The staff, customer and download
 * session checks all read through it. */
export const clerkSessionReader = {
  session: (id: string) => clerkClient.sessions.getSession(id),
  user: (id: string) => clerkClient.users.getUser(id),
};

const defaultManagedSessionDependencies: ManagedSessionDependencies = {
  auth: getAuth,
  ...clerkSessionReader,
};

export function makeVerifiedStaffSession(
  deps: ManagedSessionDependencies = defaultManagedSessionDependencies,
) {
  const reuseGateVerification = deps === defaultManagedSessionDependencies;
  return async (req: Request): Promise<VerifiedStaffActor> => {
    if (reuseGateVerification) {
      const fromGate = (req as { res?: { locals?: { verifiedStaff?: VerifiedStaffActor } } }).res?.locals
        ?.verifiedStaff;
      if (fromGate) return fromGate;
    }
    const auth = deps.auth(req);
    if (!auth.userId || !auth.sessionId) throw new ValoProblem(401, "Sign in to a verified account.");
    const [session, user] = await Promise.all([deps.session(auth.sessionId), deps.user(auth.userId)]);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
    if (
      session.status !== "active" ||
      session.userId !== auth.userId ||
      user.id !== auth.userId ||
      user.banned ||
      user.locked ||
      primary?.verification?.status !== "verified"
    )
      throw new ValoProblem(403, "An active verified session is required.");
    // Staging lets in test accounts only, staff's included (docs/architecture/launch-profiles.md, slice 1b).
    if (!(deps.admits ?? ((address: string) => admitsIdentity(address)))(primary.emailAddress))
      throw new ValoProblem(403, "This copy of Valo is for testing. Only test accounts can sign in to it.");
    const mfaEnrolled = user.twoFactorEnabled === true;
    return {
      identityId: user.id,
      mfaEnrolled,
      verifiedAt: Date.now(),
      recentMfa:
        mfaEnrolled &&
        hasRecentBothFactors(auth.sessionClaims?.fva) &&
        auth.has({ reverification: "strict_mfa" }),
    };
  };
}
export const verifiedStaffSession = makeVerifiedStaffSession();
