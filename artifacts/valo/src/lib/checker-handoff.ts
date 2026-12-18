import type { RichCheckerFacts } from "./rich-checker";

const STORAGE_KEY = "valo-checker-handoff-v1";
export const CHECKER_HANDOFF_TTL_MS = 30 * 60 * 1000;

export type CheckerHandoff = {
  facts: RichCheckerFacts;
  skipped: string[];
  amountText: string;
  returnStep?: number;
};

type StoredHandoff = CheckerHandoff & { v: 1; savedAt: number };

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Only to remove a copy an earlier build kept there: WRK-001 limits localStorage to display preferences. */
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
  return browserSessionStorage();
}

/** Temporarily store anonymous answers in this browser tab only when the visitor opts to sign up or sign in. */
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
      ...(typeof parsed.returnStep === "number" &&
      Number.isInteger(parsed.returnStep) &&
      parsed.returnStep >= 0
        ? { returnStep: parsed.returnStep }
        : {}),
    };
  } catch {
    clearCheckerHandoff(storage);
    return null;
  }
}

/**
 * Read a valid, unexpired anonymous handoff from this browser tab without mutating it unless invalid/expired.
 * By default it first removes, unread, any copy an earlier build kept in localStorage.
 */
export function readCheckerHandoff(
  storage?: StorageLike | null,
  now = Date.now(),
): CheckerHandoff | "expired" | null {
  if (storage !== undefined) {
    return storage ? parseHandoffFrom(storage, now) : null;
  }
  clearCheckerHandoff(browserLocalStorage());
  const tab = browserSessionStorage();
  return tab ? parseHandoffFrom(tab, now) : null;
}

export function peekCheckerHandoff(storage?: StorageLike | null, now?: number): CheckerHandoff | null {
  const handoff = readCheckerHandoff(storage, now);
  return handoff === "expired" ? null : handoff;
}

/**
 * Clear any stashed anonymous handoff from this browser tab, and by default any copy an earlier build kept in
 * localStorage.
 */
export function clearCheckerHandoff(storage?: StorageLike | null): void {
  const targets =
    storage !== undefined ? (storage ? [storage] : []) : [browserLocalStorage(), browserSessionStorage()];
  for (const target of targets) {
    if (!target) continue;
    try {
      target.removeItem(STORAGE_KEY);
      target.removeItem(AUTH_RETURN_STORAGE_KEY);
    } catch {
      // Ignore storage access errors.
    }
  }
}

const AUTH_RETURN_STORAGE_KEY = "valo:auth-return-v1";
const AUTH_RETURN_TTL_MS = 30 * 60 * 1000;

/** Read a short-lived post-sign-in destination kept in this tab while Clerk steps run. */
export function readStoredAuthReturn(
  storage: StorageLike | null = browserSessionStorage(),
  now = Date.now(),
): { start: string | null; returnTo: string | null } {
  if (!storage) return { start: null, returnTo: null };
  try {
    const raw = storage.getItem(AUTH_RETURN_STORAGE_KEY);
    if (!raw) return { start: null, returnTo: null };
    const parsed = JSON.parse(raw) as { start?: unknown; returnTo?: unknown; savedAt?: unknown };
    if (typeof parsed.savedAt !== "number" || now - parsed.savedAt > AUTH_RETURN_TTL_MS) {
      storage.removeItem(AUTH_RETURN_STORAGE_KEY);
      return { start: null, returnTo: null };
    }
    return {
      start: typeof parsed.start === "string" ? parsed.start : null,
      returnTo: typeof parsed.returnTo === "string" ? parsed.returnTo : null,
    };
  } catch {
    // Storage may be unavailable in private browsing or locked webviews.
    return { start: null, returnTo: null };
  }
}

/** Remember a validated internal post-sign-in destination for this tab only. */
export function writeStoredAuthReturn(
  value: { start: string | null; returnTo: string | null },
  storage: StorageLike | null = browserSessionStorage(),
  now = Date.now(),
): void {
  if (!storage) return;
  try {
    storage.setItem(AUTH_RETURN_STORAGE_KEY, JSON.stringify({ ...value, savedAt: now }));
  } catch {
    // Ignore storage errors; URL params still apply for this mount.
  }
}

/** Clear any stored post-sign-in destination once the user reaches the workspace. */
export function clearStoredAuthReturn(storage: StorageLike | null = browserSessionStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(AUTH_RETURN_STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
