import assert from "node:assert/strict";
import test from "node:test";
import { closeWindow, inWindow } from "./catalogue_carry_window.mjs";

function harness(enabled = false, sessions = 0) {
  const expiry = new Date("2030-01-02T00:10:00Z");
  const state = { enabled, sessions, restricted: true, until: null };
  const statements = [];
  const owner = {
    async query(statement, values = []) {
      statements.push(statement);
      if (statement.includes("from pg_roles")) return { rows: [{ ...state }] };
      if (statement.includes("date_trunc")) return { rows: [{ expires_at: expiry }] };
      if (statement.includes("::timestamptz=")) return { rows: [{ ok: values[0] === values[1] }] };
      if (statement.includes("format('ALTER ROLE"))
        return { rows: [{ sql: statement.includes("NOLOGIN") ? "close" : "open" }] };
      if (statement === "open") {
        state.enabled = true;
        state.until = expiry.toISOString();
      }
      if (statement === "close") {
        state.enabled = false;
        state.until = null;
      }
      return { rows: [] };
    },
  };
  let pending;
  return {
    owner,
    state,
    statements,
    journal: {
      async save(record) {
        pending = record;
      },
      async clear() {
        pending = undefined;
      },
    },
    pending: () => pending,
  };
}

test("a short-lived credential is closed on success or operator failure", async () => {
  for (const failing of [false, true]) {
    const h = harness();
    const run = inWindow(
      h.owner,
      "valo_publisher_login",
      h.journal,
      () => "SCRAM-SHA-256:fixture",
      async (password) => {
        assert.ok(password.length >= 32);
        assert.equal(h.state.enabled, true);
        assert.ok(!JSON.stringify(h.pending()).includes(password));
        if (failing) throw Error("SYNTHETIC_OPERATION_FAILED");
        return 7;
      },
    );
    if (failing) await assert.rejects(run, /SYNTHETIC_OPERATION_FAILED/);
    else assert.equal(await run, 7);
    assert.equal(h.state.enabled, false);
    assert.equal(h.pending(), undefined);
  }
});

test("an already enabled or in-use role is never overwritten", async () => {
  for (const h of [harness(true), harness(false, 1)]) {
    await assert.rejects(
      inWindow(
        h.owner,
        "valo_publisher_login",
        h.journal,
        () => "",
        async () => {},
      ),
      /ALREADY_IN_USE/,
    );
    assert.deepEqual(
      h.statements.filter((s) => s === "open" || s === "close"),
      [],
    );
    assert.equal(h.pending(), undefined);
  }
});

test("an unrecognized expiry leaves a changed role intact and emits a recovery error", async () => {
  const h = harness(true);
  h.state.until = "2030-01-02T00:20:00.000Z";
  await assert.rejects(
    closeWindow(h.owner, "valo_drafter_login", "2030-01-02T00:10:00.000Z"),
    /CHANGED_BY_ANOTHER/,
  );
  assert.ok(h.state.enabled);
});
