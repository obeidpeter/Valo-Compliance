import type { RichCheckerFacts } from "./rich-checker";

const STORAGE_KEY = "valo-checker-handoff-v1";
export const CHECKER_HANDOFF_TTL_MS = 30 * 60 * 1000;

export type CheckerHandoff = {
  facts: RichCheckerFacts;
  skipped: string[];
  amountText: string;
};

type StoredHandoff = CheckerHandoff & { v: 1; savedAt: number };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserLocalStorage(): StorageLike | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function browserSessionStorage(): StorageLike | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

function defaultStorage(): StorageLike | null {
  return browserLocalStorage() ?? browserSessionStorage();
}

/** Temporarily store anonymous answers across tabs (for email-verification redirects) with a 30-minute TTL. */
export function stashCheckerHandoff(
  payload: CheckerHandoff,
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): boolean {
  if (!storage) return false;
  try {
    const record: StoredHandoff = { v: 1, ...payload, savedAt: now };
    storage.setItem(STORAGE_KEY, JSON.stringify(record));
    return true;
  } catch {
    clearCheckerHandoff(storage);
    return false;
  }
}

function parseHandoffFrom(storage: StorageLike, now: number): CheckerHandoff | "expired" | null {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredHandoff> | null;
    if (
      !parsed ||
      parsed.v !== 1 ||
      typeof parsed.savedAt !== "number" ||
      now < parsed.savedAt - 60_000 ||
      !parsed.facts ||
      typeof parsed.facts !== "object" ||
      !Array.isArray(parsed.skipped) ||
      typeof parsed.amountText !== "string"
    ) {
      storage.removeItem(STORAGE_KEY);
      return null;
    }
    if (now - parsed.savedAt >= CHECKER_HANDOFF_TTL_MS) {
      storage.removeItem(STORAGE_KEY);
      return "expired";
    }
    return {
      facts: parsed.facts,
      skipped: parsed.skipped.filter((k): k is string => typeof k === "string"),
      amountText: parsed.amountText,
    };
  } catch {
    clearCheckerHandoff(storage);
    return null;
  }
}

/** Read a valid, unexpired anonymous handoff (checking localStorage and legacy sessionStorage by default). */
export function readCheckerHandoff(
  storage?: StorageLike | null,
  now = Date.now(),
): CheckerHandoff | "expired" | null {
  if (storage !== undefined) {
    return storage ? parseHandoffFrom(storage, now) : null;
  }
  const primary = browserLocalStorage();
  const secondary = browserSessionStorage();
  if (primary) {
    const found = parseHandoffFrom(primary, now);
    if (found !== null) return found;
  }
  if (secondary) {
    return parseHandoffFrom(secondary, now);
  }
  return null;
}

export function peekCheckerHandoff(storage?: StorageLike | null, now?: number): CheckerHandoff | null {
  const handoff = readCheckerHandoff(storage, now);
  return handoff === "expired" ? null : handoff;
}

/** Clear any stashed anonymous handoff from browser storage (both localStorage and sessionStorage by default). */
export function clearCheckerHandoff(storage?: StorageLike | null): void {
  const targets =
    storage !== undefined ? (storage ? [storage] : []) : [browserLocalStorage(), browserSessionStorage()];
  for (const target of targets) {
    if (!target) continue;
    try {
      target.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage access errors.
    }
  }
}
