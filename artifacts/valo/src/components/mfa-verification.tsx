import { useState } from "react";
import { useReverification } from "@clerk/react";
import { isReverificationCancelledError } from "@clerk/react/errors";
import { customFetch, ApiError } from "@workspace/api-client-react";
import { Link, useLocation } from "wouter";

export function MfaVerification({ onVerified }: { onVerified?: () => void } = {}) {
  const [location] = useLocation();
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<{ kind: "status" | "error"; text: string } | null>(null);
  const verify = useReverification(async () => {
    try {
      return await customFetch<{ verified: true; checkedAt: string }>("/api/session/mfa", {
        cache: "no-store",
      });
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.status === 403 &&
        (error.data as { code?: string })?.code === "MFA_REVERIFICATION_REQUIRED"
      )
        return error.data as { clerk_error: unknown };
      throw error;
    }
  });
  async function check() {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await verify();
      if (!result || !("verified" in result) || result.verified !== true)
        throw Error("MFA verification did not complete.");
      setNotice({
        kind: "status",
        text: location.startsWith("/staff")
          ? "Both sign-in factors were verified recently. Staff permissions are checked separately."
          : "Your second sign-in factor has been verified for this session.",
      });
      onVerified?.();
    } catch (error) {
      const cancelled = isReverificationCancelledError(error);
      setNotice({
        kind: cancelled ? "status" : "error",
        text: cancelled
          ? "Verification cancelled. No permissions changed."
          : error instanceof ApiError
            ? String(
                (error.data as { error?: string })?.error ??
                  "Verification could not be completed. Try again.",
              )
            : "Verification could not be completed. Try again.",
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="my-4 space-y-3">
      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void check()}>
        {busy ? "Verifying…" : "Verify MFA"}
      </button>
      <p className="text-sm">
        Use your authenticator or another enrolled second factor.
        {location !== "/workspace/account" && (
          <>
            {" "}
            <Link href="/workspace/account" className="underline">
              Manage sign-in security
            </Link>
            .
          </>
        )}
      </p>
      {notice && (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          className={notice.kind === "error" ? "text-sm text-destructive" : "text-sm"}
        >
          {notice.text}
        </p>
      )}
    </div>
  );
}
