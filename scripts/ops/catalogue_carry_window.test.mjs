import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import {
  closeWindow,
  connectWindowClient,
  inWindow,
  prepareNeonPassword,
  requiresNeonPassword,
} from "./catalogue_carry_window.mjs";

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
      if (statement === "open" || statement.startsWith("select pg_temp.valo_open_catalogue_login(")) {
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

test("native role secrets are opt-in only on the exact private provider hostname", () => {
  for (const host of ["localhost", "unrelated.neon.tech", "ep-invented.eu-central-1.aws.neon.tech"]) {
    const url = "postgresql://" + host + "/test";
    assert.equal(requiresNeonPassword(url, undefined), false);
    for (const value of ["0", "yes", "1"])
      assert.throws(() => requiresNeonPassword(url, value), /PINNED_PRIMARY/);
  }
});

test("a server-generated native password never appears in client statements, bind parameters or journal", async () => {
  for (const failing of [false, true]) {
    const h = harness();
    const query = h.owner.query.bind(h.owner);
    const secret = "vA7_" + "f".repeat(64);
    const bound = [];
    h.owner.query = async (statement, ...parameters) => {
      bound.push(...parameters.flat());
      const result = await query(statement, ...parameters);
      if (statement.startsWith("select pg_temp.valo_open_catalogue_login(")) {
        assert.deepEqual(parameters, [["valo_drafter_login", "2030-01-02T00:10:00.000Z"]]);
        return { rows: [{ credential: secret }] };
      }
      return result;
    };
    const run = inWindow(
      h.owner,
      "valo_drafter_login",
      h.journal,
      () => assert.fail("prehashed verifier used"),
      async (password) => {
        assert.equal(password, secret);
        assert.ok(!JSON.stringify(h.pending()).includes(password));
        assert.ok(h.state.enabled);
        if (failing) throw new Error("SYNTHETIC_OPERATION_FAILED");
      },
      true,
    );
    if (failing) await assert.rejects(run, /SYNTHETIC_OPERATION_FAILED/);
    else await run;
    assert.ok(h.statements.every((statement) => !statement.includes(secret)));
    assert.ok(!bound.includes(secret));
    assert.equal(h.state.enabled, false);
    assert.equal(h.pending(), undefined);
  }
});

const host = "localhost";
function transport() {
  return { encrypted: true, authorized: true, getPeerCertificate: () => ({ subjectaltname: "DNS:" + host }) };
}
test("binding is required when requested and it must be the mechanism negotiated with the trusted server", async () => {
  for (const negotiated of ["SCRAM-SHA-256", "SCRAM-SHA-256-PLUS"]) {
    let closed = false;
    class Client {
      constructor(options) {
        assert.equal(options.enableChannelBinding, true);
        this.connection = new EventEmitter();
        this.connection.stream = transport();
        this.connectionParameters = { ssl: true, host };
      }
      async connect() {
        this.saslSession = { mechanism: negotiated };
        this.connection.emit("authenticationSASLContinue");
        this.saslSession = null;
      }
      async end() {
        closed = true;
      }
    }
    const run = connectWindowClient(Client, "postgresql://localhost/db?channel_binding=require", "fixture");
    if (negotiated === "SCRAM-SHA-256-PLUS") assert.ok(await run);
    else {
      await assert.rejects(run, /CHANNEL_BINDING_REQUIRED/);
      assert.ok(closed);
    }
  }
});

test("the owner-session preparation rejects any connection without verified TLS", async () => {
  const seen = [];
  const owner = {
    connection: { stream: { ...transport(), authorized: false } },
    connectionParameters: { ssl: true, host },
    async query(text) {
      seen.push(text);
    },
  };
  await assert.rejects(prepareNeonPassword(owner), /VERIFIED_DATABASE_TLS_REQUIRED/);
  assert.equal(seen.length, 0);
});
