import {
  AVAILABILITY_TARGET,
  CORE_JOURNEYS,
  monthBounds,
  monthlyAvailability,
  type AvailabilityGroup,
  type CheckResult,
  type Incident,
  type JourneyId,
  type Maintenance,
} from "./valo-availability";

/**
 * NFR-001's monthly report (docs/valo/availability.md): a finished month's figures from the synthetic
 * checks' lines, the incident log and the announced maintenance windows, each given explicitly, so that a
 * figure is never made without the log or the windows. It reads only what the calculation needs and
 * names a bad input by where it is, never by what it says: the log can describe customers.
 */
const JOURNEYS = new Set<string>(CORE_JOURNEYS.map((journey) => journey.id));
const GROUPS = new Set<string>(["core", "ai", "psp"]);
const isTime = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));

function refuse(code: string, where: string): never {
  throw Object.assign(Error(`${code} at ${where}`), { code });
}
function json(text: string, where: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The text itself is never repeated: only where it is.
    return refuse("AVAILABILITY_INPUT_NOT_JSON", where);
  }
}
function list(text: string, name: string): Record<string, unknown>[] {
  const value = json(text, name);
  if (!Array.isArray(value)) refuse("AVAILABILITY_INPUT_NOT_A_LIST", name);
  return value.map((entry, index) =>
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? (entry as Record<string, unknown>)
      : refuse("AVAILABILITY_ENTRY_INVALID", `${name} entry ${index + 1}`),
  );
}

/** The lines synthetic-checks.ts prints, one JSON object a line; blank lines are skipped. */
export function parseCheckLines(text: string, name: string): CheckResult[] {
  const results: CheckResult[] = [];
  text.split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    const where = `${name} line ${index + 1}`;
    const value = json(line, where);
    const { at, journey, ok } = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    if (!isTime(at) || typeof journey !== "string" || !JOURNEYS.has(journey) || typeof ok !== "boolean")
      refuse("AVAILABILITY_CHECK_LINE_INVALID", where);
    results.push({ at, journey: journey as JourneyId, ok });
  });
  return results;
}

/** The incident log as a JSON list: only each entry's id, group, start and end are read. */
export function parseIncidents(text: string): Incident[] {
  return list(text, "incident log").map((entry, index) => {
    const { id, group, start, end } = entry;
    if (
      typeof id !== "string" ||
      !/^[\w.-]{1,64}$/.test(id) ||
      typeof group !== "string" ||
      !GROUPS.has(group) ||
      !isTime(start) ||
      !(end === null || (isTime(end) && Date.parse(end) >= Date.parse(start)))
    )
      refuse("AVAILABILITY_INCIDENT_INVALID", `incident log entry ${index + 1}`);
    return { id, group: group as AvailabilityGroup, start, end };
  });
}

/** The announced maintenance windows as a JSON list of start, end and the time customers were told. */
export function parseMaintenance(text: string): Maintenance[] {
  return list(text, "maintenance windows").map((entry, index) => {
    const { start, end, announcedAt } = entry;
    if (!isTime(start) || !isTime(end) || !isTime(announcedAt) || Date.parse(end) <= Date.parse(start))
      refuse("AVAILABILITY_MAINTENANCE_INVALID", `maintenance window ${index + 1}`);
    return { start, end, announcedAt };
  });
}

/** The month's report: what was counted, and each group's figures from the calculation. */
export function availabilityReport(input: {
  month: string;
  checks: { name: string; text: string }[];
  incidents: string;
  maintenance: string;
  now?: number;
}) {
  const period = monthBounds(input.month);
  const now = input.now ?? Date.now();
  if (period.end > now) refuse("AVAILABILITY_MONTH_NOT_ENDED", input.month);
  if (!input.checks.length) refuse("AVAILABILITY_CHECKS_REQUIRED", "the checks");
  const results = input.checks.flatMap(({ name, text }) => parseCheckLines(text, name));
  const incidents = parseIncidents(input.incidents);
  const maintenance = parseMaintenance(input.maintenance);
  const inMonth = results.filter((r) => Date.parse(r.at) >= period.start && Date.parse(r.at) < period.end);
  const overlaps = (start: string, end: string | null) =>
    Date.parse(start) < period.end && (end === null ? now : Date.parse(end)) > period.start;
  return {
    month: input.month,
    target: AVAILABILITY_TARGET,
    checks: { lines: results.length, inMonth: inMonth.length, failed: inMonth.filter((r) => !r.ok).length },
    incidents: Object.fromEntries(
      (["core", "ai", "psp"] as const).map((group) => [
        group,
        incidents.filter((i) => i.group === group && overlaps(i.start, i.end)).length,
      ]),
    ),
    maintenanceWindows: maintenance.filter((w) => overlaps(w.start, w.end)).length,
    groups: monthlyAvailability({ month: input.month, results, incidents, maintenance, now }),
  };
}
