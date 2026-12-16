import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  planMigrations,
  releaseMigrationsFolder,
  shippedMigrations,
  type ShippedMigration,
} from "./database-migrations";

// Packaging, slice 3 (docs/architecture/packaging.md): what the release's migration command would do.

test("the release's migrations are in time order, each with the hash the migrator records for its file", () => {
  const folder = releaseMigrationsFolder(import.meta.dirname);
  assert.equal(folder, join(import.meta.dirname, "../../../../lib/db/drizzle"));
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as {
    entries: { tag: string; when: number }[];
  };
  const shipped = shippedMigrations(folder);
  assert.equal(shipped.length, journal.entries.length);
  assert.ok(shipped.length > 100, "the migrations were read");
  assert.deepEqual(
    shipped.map((m) => m.tag),
    journal.entries.map((e) => e.tag),
  );
  for (const m of shipped)
    assert.equal(
      m.hash,
      createHash("sha256")
        .update(readFileSync(join(folder, `${m.tag}.sql`)))
        .digest("hex"),
      m.tag,
    );
  // Each is newer than the one before it, so the migrator, which applies what is newer than the last it
  // recorded, never passes one over.
  const plan = planMigrations(shipped, null, 0);
  assert.deepEqual(plan, { ok: true, applied: 0, pending: shipped.map((m) => m.tag) });
});

test("a migration plan applies only what the ledger lacks, and refuses an untracked database, a changed or unknown migration and a journal out of time order", () => {
  const a = { tag: "0001_a", when: 1000, hash: "a".repeat(64) },
    b = { tag: "0002_b", when: 2000, hash: "b".repeat(64) },
    c = { tag: "0003_c", when: 3000, hash: "c".repeat(64) };
  const shipped: ShippedMigration[] = [a, b, c];
  const row = (m: ShippedMigration) => ({ hash: m.hash, created_at: String(m.when) });
  // An empty database takes every migration; a database whose ledger holds the first takes the rest; one
  // that holds them all takes none. PostgreSQL returns the ledger's times as text.
  assert.deepEqual(planMigrations(shipped, null, 0), {
    ok: true,
    applied: 0,
    pending: [a.tag, b.tag, c.tag],
  });
  assert.deepEqual(planMigrations(shipped, [row(a)], 40), { ok: true, applied: 1, pending: [b.tag, c.tag] });
  assert.deepEqual(planMigrations(shipped, [row(a), row(b), row(c)], 40), {
    ok: true,
    applied: 3,
    pending: [],
  });
  assert.deepEqual(planMigrations(shipped, [], 0), { ok: true, applied: 0, pending: [a.tag, b.tag, c.tag] });
  // A database with tables but no ledger, as the Replit development database is, is never migrated from
  // the start.
  assert.deepEqual(planMigrations(shipped, null, 1), { ok: false, refusal: "UNTRACKED_DATABASE_REFUSED" });
  // Nor is one whose ledger is empty, as a first migration that failed leaves it, beside tables of its own.
  assert.deepEqual(planMigrations(shipped, [], 1), { ok: false, refusal: "UNTRACKED_DATABASE_REFUSED" });
  // A recorded migration that is not the release's own, changed or at another time, refuses.
  assert.deepEqual(planMigrations(shipped, [{ ...row(a), hash: "d".repeat(64) }], 40), {
    ok: false,
    refusal: "APPLIED_MIGRATION_CHANGED",
    at: a.tag,
  });
  assert.deepEqual(planMigrations(shipped, [row(a), { ...row(b), created_at: "2001" }], 40), {
    ok: false,
    refusal: "APPLIED_MIGRATION_CHANGED",
    at: b.tag,
  });
  assert.deepEqual(planMigrations(shipped, [row(b)], 40), {
    ok: false,
    refusal: "APPLIED_MIGRATION_CHANGED",
    at: a.tag,
  });
  assert.deepEqual(
    planMigrations(shipped, [row(a), row(b), row(c), { hash: "e".repeat(64), created_at: "4000" }], 40),
    {
      ok: false,
      refusal: "UNKNOWN_MIGRATION_APPLIED",
    },
  );
  // A journal whose times do not rise would have the migrator pass one over.
  assert.deepEqual(planMigrations([a, c, b], null, 0), {
    ok: false,
    refusal: "MIGRATION_ORDER_INVALID",
    at: b.tag,
  });
  assert.deepEqual(planMigrations([a, { ...b, when: a.when }], [row(a)], 40), {
    ok: false,
    refusal: "MIGRATION_ORDER_INVALID",
    at: b.tag,
  });
});

test("a migration plan refuses a login that does not own every table there is, so the schema keeps one owner", () => {
  const a = { tag: "0001_a", when: 1000, hash: "a".repeat(64) },
    b = { tag: "0002_b", when: 2000, hash: "b".repeat(64) };
  const row = (m: ShippedMigration) => ({ hash: m.hash, created_at: String(m.when) });
  // The API's own login outside development owns no table, so every table is another's to it.
  assert.deepEqual(planMigrations([a, b], [row(a)], 40, 40), {
    ok: false,
    refusal: "MIGRATION_LOGIN_NOT_OWNER",
  });
  assert.deepEqual(planMigrations([a, b], [row(a)], 40, 1), {
    ok: false,
    refusal: "MIGRATION_LOGIN_NOT_OWNER",
  });
  assert.deepEqual(planMigrations([a, b], null, 3, 3), { ok: false, refusal: "MIGRATION_LOGIN_NOT_OWNER" });
  // The owner migrates; on an empty database there is no table to own, and its login creates them all.
  assert.deepEqual(planMigrations([a, b], [row(a)], 40, 0), { ok: true, applied: 1, pending: [b.tag] });
  assert.deepEqual(planMigrations([a, b], null, 0, 0), { ok: true, applied: 0, pending: [a.tag, b.tag] });
  // A journal out of time order is the release's own fault, refused before anything is asked of the login.
  assert.deepEqual(planMigrations([b, a], [row(a)], 40, 40), {
    ok: false,
    refusal: "MIGRATION_ORDER_INVALID",
    at: a.tag,
  });
});

test("the command finds the release's migrations beside it, as in the API image, and refuses without them", () => {
  const root = mkdtempSync(join(tmpdir(), "valo-migrations-folder-"));
  try {
    const dist = join(root, "artifacts/api-server/dist");
    mkdirSync(dist, { recursive: true });
    assert.throws(() => releaseMigrationsFolder(dist), /RELEASE_MIGRATIONS_NOT_FOUND/);
    mkdirSync(join(root, "lib/db/drizzle/meta"), { recursive: true });
    writeFileSync(join(root, "lib/db/drizzle/meta/_journal.json"), JSON.stringify({ entries: [] }));
    assert.equal(releaseMigrationsFolder(dist), join(root, "lib/db/drizzle"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
