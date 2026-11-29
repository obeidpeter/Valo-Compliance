import { initializeApplicationRuntime } from "../platform/valo-runtime-activation";
import { deployedPreflight } from "../platform/valo-production-readiness";
import { launchedProduction } from "../platform/profile-capabilities";
import { runtimeProfile } from "../platform/valo-development-runtime";
import { environment } from "../platform/settings";
const args = process.argv.slice(2);
const OPTIONS = ["--configuration-only", "--activate-rehearsal", "--activate-staging"];
if (args.length > 1 || (args.length === 1 && !OPTIONS.includes(args[0]!))) {
  console.error("USAGE: production-preflight [--configuration-only|--activate-rehearsal|--activate-staging]");
  process.exitCode = 1;
} else {
  // Each activation is for one profile (docs/architecture/launch-profiles.md): the rehearsal's for
  // production and staging's for staging. A process of the other profile refuses before it connects.
  const staging = args[0] === "--activate-staging";
  const report = deployedPreflight(environment(), staging ? "staging" : "production");
  console.log(JSON.stringify(report, null, 2));
  // Default invocation remains nonzero while launch evidence/approval is absent.
  if (args[0] === "--activate-rehearsal" || staging) {
    try {
      if (runtimeProfile() !== (staging ? "staging" : "production"))
        throw Error("PREFLIGHT_PROFILE_MISMATCH");
      await initializeApplicationRuntime();
      // A production build opens to customers only once the owner's approval of the launch is in the code,
      // and then only on the database the launch command made production's (docs/architecture/launch-change.md).
      const launched = !staging && launchedProduction();
      console.log(
        JSON.stringify(
          staging
            ? { profile: "staging", runtimeReady: true, launchReady: false }
            : { runtimeReady: true, launchReady: launched, customerTrafficEnabled: launched },
        ),
      );
    } catch (error) {
      const mismatch = error instanceof Error && error.message === "PREFLIGHT_PROFILE_MISMATCH";
      console.error(
        mismatch
          ? "PREFLIGHT_PROFILE_MISMATCH"
          : staging
            ? "STAGING_PREFLIGHT_FAILED"
            : "PRODUCTION_REHEARSAL_PREFLIGHT_FAILED",
      );
      process.exitCode = 1;
    }
  } else process.exitCode = report.configurationValid ? (args[0] === "--configuration-only" ? 0 : 2) : 1;
}
