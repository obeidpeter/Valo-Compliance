import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import * as schema from "@workspace/db/schema";
import {
  DATA_PROTECTION_LEVELS,
  processingInventory,
  tableProtectionLevels,
  tablesWithoutPersonalData,
} from "@workspace/valo-core";

// PRV-001 (docs/architecture/processing-inventory.md, slice 1): the processing inventory is checked
// against the database schema and the processor review, so that it says what the code actually stores.
const tables = new Map<string, PgTable>(
  (Object.values(schema) as unknown[])
    .filter((value): value is PgTable => is(value, PgTable))
    .map((table) => [getTableName(table), table]),
);
const inventoried = processingInventory.flatMap((activity) => activity.tables);
const unpersonal = Object.keys(tablesWithoutPersonalData);
/** A column that names a person, or a workspace, which belongs to one. A date to review by names no one. */
const namesSomeone = (column: string) =>
  /identity|email|actor|requester|owner|(?<!review)_by$|^workspace_id$/.test(column);

test("every table in the database schema is in the inventory or listed as holding no personal data, once", () => {
  const listed = [...inventoried, ...unpersonal];
  assert.deepEqual(
    [...tables.keys()].filter((name) => !listed.includes(name)).sort(),
    [],
    "tables the inventory does not account for",
  );
  assert.deepEqual(
    listed.filter((name, index) => listed.indexOf(name) !== index),
    [],
    "tables listed twice",
  );
});

test("every table the inventory names exists in the database schema", () => {
  assert.deepEqual(
    [...inventoried, ...unpersonal].filter((name) => !tables.has(name)),
    [],
  );
});

test("a table with a column naming a person or a workspace is never listed as holding no personal data", () => {
  const naming = unpersonal.flatMap((name) => {
    const columns = Object.values(getTableColumns(tables.get(name)!)).map((column) => column.name);
    const found = columns.filter(namesSomeone);
    return found.length ? [`${name}: ${found.join(", ")}`] : [];
  });
  assert.deepEqual(naming, []);
});

test("every table holding a workspace's rows is in the inventory", () => {
  const workspaceTables = [...tables].flatMap(([name, table]) =>
    Object.values(getTableColumns(table)).some((column) => column.name === "workspace_id") ? [name] : [],
  );
  assert.ok(workspaceTables.length > 20);
  assert.deepEqual(
    workspaceTables.filter((name) => !inventoried.includes(name)),
    [],
  );
});

test("every outside service the inventory names is in the processor review", () => {
  const review = readFileSync(
    new URL("../../../../../docs/valo/processor-review.md", import.meta.url),
    "utf8",
  );
  const rows = review
    .slice(review.indexOf("## Services"))
    .split("\n")
    .filter((line) => line.startsWith("| ") && !line.startsWith("| Service") && !line.startsWith("| ---"))
    .map((line) => line.split("|").map((cell) => cell.trim()));
  const services = rows.map((cells) => cells[1]!);
  assert.ok(services.includes("Replit") && services.includes("Paystack"), services.join(", "));
  const named = [...new Set(processingInventory.flatMap((activity) => activity.services))];
  assert.deepEqual(
    named.filter((service) => !services.includes(service)),
    [],
  );
  // A service the review says receives no customer data is never named as receiving any.
  const receivesNone = rows.filter((cells) => /no customer data/i.test(cells[3]!)).map((cells) => cells[1]!);
  assert.ok(receivesNone.includes("Healthchecks.io"), receivesNone.join(", "));
  assert.deepEqual(
    named.filter((service) => receivesNone.includes(service)),
    [],
  );
});

test("optional processing rests on a consent that starts it, and the service needs no consent", () => {
  for (const activity of processingInventory) {
    assert.equal(activity.basis === "consent", activity.consent !== null, activity.id);
    assert.ok(activity.purpose && activity.basisReason && activity.retention, activity.id);
    assert.ok(activity.data.length && activity.subjects.length && activity.tables.length, activity.id);
  }
  // PRV-001: the accounts, drafts, orders, AI and support are each recorded.
  for (const id of ["accounts", "documents", "orders", "ai_drafting", "support"])
    assert.ok(
      processingInventory.some((activity) => activity.id === id),
      id,
    );
  assert.equal(new Set(processingInventory.map((activity) => activity.id)).size, processingInventory.length);
});

test("every processing activity and table is assigned a protection level with encryption, integrity, retention, logging and access requirements (PRV-001)", () => {
  const compare = (a: string, b: string) => a.localeCompare(b);
  const levels = Object.keys(DATA_PROTECTION_LEVELS);
  assert.deepEqual(levels.sort(compare), ["confidential", "internal", "public", "restricted"]);
  for (const requirement of Object.values(DATA_PROTECTION_LEVELS)) {
    for (const field of ["summary", "encryption", "integrity", "retention", "logging", "access"] as const) {
      assert.ok(requirement[field].trim().length > 20, `${requirement.level}.${field}`);
    }
  }
  for (const activity of processingInventory) {
    assert.ok(activity.protectionLevel in DATA_PROTECTION_LEVELS, activity.id);
    // Personal-data processing activities are never public.
    assert.notEqual(activity.protectionLevel, "public", `${activity.id} holds personal data`);
  }
  assert.deepEqual(
    Object.keys(tableProtectionLevels).sort(compare),
    Object.keys(tablesWithoutPersonalData).sort(compare),
    "every non-personal table has exactly one protection level",
  );
  for (const [table, level] of Object.entries(tableProtectionLevels)) {
    assert.ok(
      level === "public" || level === "internal",
      `${table} should be public or internal, got ${level}`,
    );
  }
});

test("every external host allowed by the web app's content security policy is named in the processor review (PRV-002)", () => {
  const cspSource = readFileSync(
    new URL("../../../../valo/src/lib/content-security-policy.ts", import.meta.url),
    "utf8",
  );
  const review = readFileSync(
    new URL("../../../../../docs/valo/processor-review.md", import.meta.url),
    "utf8",
  );
  // Extract every external https:// host literal allowed in production CSP directives (excluding development-only Replit preview).
  const hosts = [
    ...new Set(
      [...cspSource.matchAll(/https:\/\/([a-z0-9*.-]+)(?::\*)?/gi)]
        .map((match) => match[1]!.toLowerCase())
        .filter((host) => host !== "replit.com" && host !== "*.replit.com"),
    ),
  ].sort((a, b) => a.localeCompare(b));
  assert.ok(hosts.length >= 4, `expected Clerk and Cloudflare CSP hosts, got ${hosts.join(", ")}`);
  for (const host of hosts) {
    assert.ok(
      review.toLowerCase().includes(host),
      `CSP host ${host} is not documented in docs/valo/processor-review.md`,
    );
  }
});
