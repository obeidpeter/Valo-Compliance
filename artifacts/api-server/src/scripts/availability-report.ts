/**
 * NFR-001's monthly availability report (docs/valo/availability.md), run by the operator for a finished
 * month on the files the checks and the log are kept in:
 *   availability-report.ts --month 2026-12 --checks <lines> [--checks <more lines>] \
 *     --incidents <incident log> --maintenance <maintenance windows>
 * Each input is required; an empty log or window list is written as []. It prints the report as JSON and
 * changes nothing. A refusal prints only its code and where the input was bad, never what it says.
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { availabilityReport } from "../lib/valo-availability-report";

try {
  const args = process.argv.slice(2);
  const given: Record<string, string[]> = {
    "--month": [],
    "--checks": [],
    "--incidents": [],
    "--maintenance": [],
  };
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!,
      value = args[i + 1];
    if (!Object.hasOwn(given, flag) || value === undefined) throw Error("AVAILABILITY_REPORT_USAGE");
    given[flag]!.push(value);
  }
  const [month, incidents, maintenance] = (["--month", "--incidents", "--maintenance"] as const).map(
    (flag) => (given[flag]!.length === 1 ? given[flag]![0]! : undefined),
  );
  if (!month || !incidents || !maintenance || !given["--checks"]!.length)
    throw Error("AVAILABILITY_REPORT_USAGE");
  const report = availabilityReport({
    month,
    checks: given["--checks"]!.map((path) => ({ name: basename(path), text: readFileSync(path, "utf8") })),
    incidents: readFileSync(incidents, "utf8"),
    maintenance: readFileSync(maintenance, "utf8"),
  });
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} catch (error) {
  const message = error instanceof Error ? error.message : "";
  const code = (error as { code?: unknown } | null)?.code;
  // A refusal of its own names its code and where; a file that cannot be read, only its code.
  console.error(
    /^AVAILABILITY_[A-Z_]+( at [\w .:-]{1,120})?$/.test(message)
      ? message
      : typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code)
        ? code
        : "AVAILABILITY_REPORT_FAILED",
  );
  process.exitCode = 1;
}
