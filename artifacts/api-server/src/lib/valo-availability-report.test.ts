import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CORE_JOURNEYS, monthlyAvailability } from "./valo-availability";
import {
  availabilityReport,
  parseCheckLines,
  parseIncidents,
  parseMaintenance,
} from "./valo-availability-report";

const MINUTE = 60_000;
const NOVEMBER = Date.UTC(2026, 10, 1);
const OCTOBER = Date.UTC(2026, 9, 1);
/** Every journey checked once a minute for the month's first `minutes` minutes; `failing` names the
 * health check's failed minutes. */
function lines(minutes: number, failing: number[] = [], start = NOVEMBER) {
  const out: string[] = [];
  for (let m = 0; m < minutes; m++)
    for (const journey of CORE_JOURNEYS)
      out.push(
        JSON.stringify({
          at: new Date(start + m * MINUTE + 5_000).toISOString(),
          journey: journey.id,
          ok: !(journey.id === "health" && failing.includes(m)),
        }),
      );
  return out.join("\n") + "\n";
}
const incidents = JSON.stringify([
  { id: "INC-AI-1", group: "ai", start: "2026-11-02T10:00:00Z", end: "2026-11-02T10:30:00Z", saw: "private" },
  { id: "INC-OLD", group: "core", start: "2026-10-01T00:00:00Z", end: "2026-10-01T01:00:00Z" },
]);
const maintenance = JSON.stringify([
  { start: "2026-11-10T01:00:00Z", end: "2026-11-10T02:00:00Z", announcedAt: "2026-11-05T09:00:00Z" },
]);
const now = Date.UTC(2026, 11, 2);

test("a finished month's report counts the checks' lines, the incident log and the maintenance windows it was given, with the calculation's figures", () => {
  const checks = lines(60, [10, 11]);
  const report = availabilityReport({
    month: "2026-11",
    checks: [{ name: "checks-a.jsonl", text: checks }],
    incidents,
    maintenance,
    now,
  });
  assert.deepEqual(report.checks, { lines: 300, inMonth: 300, failed: 2 });
  assert.deepEqual(report.incidents, { core: 0, ai: 1, psp: 0 });
  assert.equal(report.maintenanceWindows, 1);
  assert.equal(report.target, 0.995);
  // The figures are the calculation's own, on the same inputs.
  assert.deepEqual(
    report.groups,
    monthlyAvailability({
      month: "2026-11",
      results: parseCheckLines(checks, "checks-a.jsonl"),
      incidents: parseIncidents(incidents),
      maintenance: parseMaintenance(maintenance),
      now,
    }),
  );
  const core = report.groups.find((g) => g.group === "core")!;
  // Two confirmed failed minutes in the 60 that were measured; the rest of the month is unmeasured.
  assert.equal(core.downMinutes, 2);
  assert.equal(core.eligibleMinutes, 60);
  assert.equal(core.availability, 58 / 60);
  assert.equal(core.meetsTarget, false);
  const ai = report.groups.find((g) => g.group === "ai")!;
  assert.equal(ai.downMinutes, 30);
  // Lines from two files read as one month, and nothing of an incident but its four fields is read.
  const split = availabilityReport({
    month: "2026-11",
    checks: [
      { name: "a.jsonl", text: lines(30, [10, 11]) },
      { name: "b.jsonl", text: lines(60).split("\n").slice(150).join("\n") },
    ],
    incidents,
    maintenance,
    now,
  });
  assert.deepEqual(split.groups, report.groups);
  assert.doesNotMatch(JSON.stringify(report), /private|INC-AI-1/);
});

test("an input that is not what the report reads is refused by where it is, never by what it says", () => {
  const secret = "synthetic-private-detail";
  const refused = (fn: () => unknown, code: string, where: RegExp) =>
    assert.throws(fn, (error: Error & { code?: string }) => {
      assert.equal(error.code, code);
      assert.match(error.message, where);
      assert.doesNotMatch(error.message, new RegExp(secret));
      return true;
    });
  const good = lines(2);
  refused(
    () => parseCheckLines(good + `{"at":"${secret}"}\n`, "c.jsonl"),
    "AVAILABILITY_CHECK_LINE_INVALID",
    /c\.jsonl line 11$/,
  );
  refused(() => parseCheckLines(`not json ${secret}\n`, "c.jsonl"), "AVAILABILITY_INPUT_NOT_JSON", /line 1$/);
  refused(
    () =>
      parseCheckLines(JSON.stringify({ at: "2026-11-01T00:00:00Z", journey: secret, ok: true }), "c.jsonl"),
    "AVAILABILITY_CHECK_LINE_INVALID",
    /line 1$/,
  );
  refused(
    () =>
      parseCheckLines(
        JSON.stringify({ at: "2026-11-01T00:00:00Z", journey: "health", ok: "yes" }),
        "c.jsonl",
      ),
    "AVAILABILITY_CHECK_LINE_INVALID",
    /line 1$/,
  );
  for (const entry of [
    { id: "INC-1", group: secret, start: "2026-11-01T00:00:00Z", end: null },
    { id: `${secret} with spaces`, group: "core", start: "2026-11-01T00:00:00Z", end: null },
    { id: "INC-1", group: "core", start: "2026-11-02T00:00:00Z", end: "2026-11-01T00:00:00Z" },
    { id: "INC-1", group: "core", start: "yesterday", end: null },
  ])
    refused(
      () => parseIncidents(JSON.stringify([entry])),
      "AVAILABILITY_INCIDENT_INVALID",
      /incident log entry 1$/,
    );
  refused(
    () => parseIncidents(JSON.stringify({ log: secret })),
    "AVAILABILITY_INPUT_NOT_A_LIST",
    /incident log$/,
  );
  refused(
    () =>
      parseMaintenance(
        JSON.stringify([
          { start: "2026-11-10T02:00:00Z", end: "2026-11-10T01:00:00Z", announcedAt: "2026-11-01T00:00:00Z" },
        ]),
      ),
    "AVAILABILITY_MAINTENANCE_INVALID",
    /maintenance window 1$/,
  );
  // A month that has not ended, one that is not a month, and a report without checks are refused too.
  refused(
    () =>
      availabilityReport({
        month: "2026-12",
        checks: [{ name: "c", text: good }],
        incidents: "[]",
        maintenance: "[]",
        now,
      }),
    "AVAILABILITY_MONTH_NOT_ENDED",
    /2026-12$/,
  );
  assert.throws(
    () =>
      availabilityReport({
        month: "2026-13",
        checks: [{ name: "c", text: good }],
        incidents: "[]",
        maintenance: "[]",
        now,
      }),
    /AVAILABILITY_INVALID_MONTH/,
  );
  refused(
    () => availabilityReport({ month: "2026-11", checks: [], incidents: "[]", maintenance: "[]", now }),
    "AVAILABILITY_CHECKS_REQUIRED",
    /the checks$/,
  );
});

test("the report command needs every input, reads the files it is given, and prints the report or a refusal's code alone", () => {
  const directory = mkdtempSync(join(tmpdir(), "valo-availability-report-"));
  try {
    const file = (name: string, text: string) => {
      const path = join(directory, name);
      writeFileSync(path, text);
      return path;
    };
    // The command reads the real clock, so it reports a month that has ended.
    const checks = file("checks-2026-10.jsonl", lines(60, [10, 11], OCTOBER));
    const log = file("incidents.json", incidents);
    const windows = file("maintenance.json", maintenance);
    const run = (...args: string[]) =>
      spawnSync(
        process.execPath,
        ["--import", "tsx", resolve("src/scripts/availability-report.ts"), ...args],
        {
          encoding: "utf8",
          env: { PATH: process.env.PATH ?? "" },
          timeout: 60_000,
        },
      );
    const made = run("--month", "2026-10", "--checks", checks, "--incidents", log, "--maintenance", windows);
    assert.equal(made.status, 0, made.stderr);
    const report = JSON.parse(made.stdout);
    assert.equal(report.month, "2026-10");
    assert.deepEqual(report.checks, { lines: 300, inMonth: 300, failed: 2 });
    assert.equal(report.groups[0].group, "core");
    for (const args of [
      ["--month", "2026-10", "--checks", checks, "--incidents", log],
      ["--month", "2026-10", "--checks", checks, "--maintenance", windows],
      ["--month", "2026-10", "--incidents", log, "--maintenance", windows],
      [
        "--month",
        "2026-10",
        "--month",
        "2026-10",
        "--checks",
        checks,
        "--incidents",
        log,
        "--maintenance",
        windows,
      ],
      ["--month", "2026-10", "--checks", checks, "--incidents", log, "--maintenance", windows, "--all"],
    ]) {
      const refused = run(...args);
      assert.equal(refused.status, 1);
      assert.equal(refused.stdout, "");
      assert.equal(refused.stderr.trim(), "AVAILABILITY_REPORT_USAGE");
    }
    const missing = run(
      "--month",
      "2026-10",
      "--checks",
      join(directory, "absent.jsonl"),
      "--incidents",
      log,
      "--maintenance",
      windows,
    );
    assert.equal(missing.status, 1);
    assert.equal(missing.stdout, "");
    assert.equal(missing.stderr.trim(), "ENOENT");
    const bad = file("bad.jsonl", "not a check line, synthetic-private-detail\n");
    const badRun = run("--month", "2026-10", "--checks", bad, "--incidents", log, "--maintenance", windows);
    assert.equal(badRun.status, 1);
    assert.equal(badRun.stdout, "");
    assert.equal(badRun.stderr.trim(), "AVAILABILITY_INPUT_NOT_JSON at bad.jsonl line 1");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
