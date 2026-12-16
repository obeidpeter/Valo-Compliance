import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_FACTS } from "./checker";
import {
  CHECKER_HANDOFF_TTL_MS,
  clearCheckerHandoff,
  peekCheckerHandoff,
  readCheckerHandoff,
  stashCheckerHandoff,
} from "./checker-handoff";

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    size: () => map.size,
  };
}

test("stashCheckerHandoff round-trips valid answers and clears on expiry or clearCheckerHandoff", () => {
  const store = memoryStorage();
  const t0 = 1_700_000_000_000;
  const payload = {
    facts: { ...EMPTY_FACTS, state: "Lagos" as const, employees: "6" },
    skipped: ["lga"],
    amountText: "2500000",
  };

  stashCheckerHandoff(payload, store, t0);
  assert.deepEqual(peekCheckerHandoff(store, t0 + 1000), payload);

  // Expired handoffs are rejected and removed.
  assert.equal(peekCheckerHandoff(store, t0 + CHECKER_HANDOFF_TTL_MS + 1), null);
  assert.equal(store.size(), 0);

  // Explicit clearing removes stored data immediately.
  stashCheckerHandoff(payload, store, t0);
  assert.equal(store.size(), 1);
  clearCheckerHandoff(store);
  assert.equal(peekCheckerHandoff(store, t0), null);
  assert.equal(store.size(), 0);
});

test("peekCheckerHandoff discards corrupt JSON or invalid shapes safely", () => {
  const store = memoryStorage();
  store.setItem("valo-checker-handoff-v1", "{bad-json");
  assert.equal(peekCheckerHandoff(store), null);
  assert.equal(store.size(), 0);

  store.setItem("valo-checker-handoff-v1", JSON.stringify({ v: 2, savedAt: Date.now() }));
  assert.equal(peekCheckerHandoff(store), null);
  assert.equal(store.size(), 0);
});

test("a failed write clears any previous handoff and reports failure before navigation", () => {
  const store = memoryStorage();
  const payload = { facts: EMPTY_FACTS, skipped: [], amountText: "" };
  assert.equal(stashCheckerHandoff(payload, store), true);
  assert.equal(
    stashCheckerHandoff(payload, {
      ...store,
      setItem() {
        throw new Error("storage unavailable");
      },
    }),
    false,
  );
  assert.equal(peekCheckerHandoff(store), null);
  assert.equal(stashCheckerHandoff(payload, null), false);
  assert.equal(stashCheckerHandoff(payload, store, 1), true);
  assert.equal(readCheckerHandoff(store, 1 + CHECKER_HANDOFF_TTL_MS), "expired");
  assert.equal(store.size(), 0);
});

test("default browser storage keeps the handoff in this tab only, never in localStorage, and clears both storages on sign-out", () => {
  const local = memoryStorage();
  const session = memoryStorage();
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "localStorage", { value: local, configurable: true });
  Object.defineProperty(globalThis, "sessionStorage", { value: session, configurable: true });
  try {
    const payload = {
      facts: { ...EMPTY_FACTS, state: "Lagos" as const, employees: "4" },
      skipped: [],
      amountText: "1000000",
    };
    assert.equal(stashCheckerHandoff(payload), true);
    assert.equal(session.size(), 1);
    assert.equal(local.size(), 0);
    assert.deepEqual(peekCheckerHandoff(), payload);

    // A copy an earlier build kept in localStorage is removed unread and never stands in for this tab's.
    local.setItem("valo-checker-handoff-v1", session.getItem("valo-checker-handoff-v1")!);
    session.removeItem("valo-checker-handoff-v1");
    assert.equal(peekCheckerHandoff(), null);
    assert.equal(local.size(), 0);

    // Sign-out clears this tab's copy and any copy an earlier build kept in localStorage.
    assert.equal(stashCheckerHandoff(payload), true);
    local.setItem("valo-checker-handoff-v1", session.getItem("valo-checker-handoff-v1")!);
    clearCheckerHandoff();
    assert.equal(local.size(), 0);
    assert.equal(session.size(), 0);

    // Where tab storage cannot be opened, nothing is kept: the answers never fall back to localStorage.
    Object.defineProperty(globalThis, "sessionStorage", {
      get() {
        throw new Error("Synthetic storage denied");
      },
      configurable: true,
    });
    assert.equal(stashCheckerHandoff(payload), false);
    assert.equal(local.size(), 0);
    assert.equal(readCheckerHandoff(), null);
  } finally {
    if (prevLocal) Object.defineProperty(globalThis, "localStorage", prevLocal);
    else delete (globalThis as Record<string, unknown>).localStorage;
    if (prevSession) Object.defineProperty(globalThis, "sessionStorage", prevSession);
    else delete (globalThis as Record<string, unknown>).sessionStorage;
  }
});
