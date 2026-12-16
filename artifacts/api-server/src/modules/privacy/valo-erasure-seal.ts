import { createHash, createHmac, timingSafeEqual, randomUUID } from "node:crypto";
export type ErasureSigner = { version: string; key: string };
function privacyMac(value: unknown, key: string) {
  if (key.length < 32) throw Error("PRIVACY_KEY_REQUIRED");
  return createHmac("sha256", key)
    .update("valo/privacy/erasure/v2\0" + JSON.stringify(value))
    .digest("hex");
}
function equalPrivacyMac(a: string, b: string) {
  return (
    /^[a-f0-9]{64}$/.test(a) &&
    /^[a-f0-9]{64}$/.test(b) &&
    timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"))
  );
}
export type ErasureEnvironment = "development" | "staging" | "production";
export type ErasureScope =
  | "development-application-content-erasure-v2"
  | "development-application-content-erasure-v3"
  | "staging-application-content-erasure-v3"
  | "production-application-content-erasure-v3";
export type ErasureSeal = {
  version: 2;
  caseId: string;
  workspaceId: string;
  identityHash: string;
  identityKeyVersion: string;
  scope: ErasureScope;
  synthetic: boolean;
  inventoryHash: string | null;
  inventoryCount: number;
  completedEventHash: string | null;
  keyVersion: string;
  mac: string;
};
export function erasureEnvironmentForScope(scope: ErasureScope): ErasureEnvironment {
  if (scope === "production-application-content-erasure-v3") return "production";
  if (scope === "staging-application-content-erasure-v3") return "staging";
  return "development";
}
export function erasureStartWording(synthetic: boolean) {
  return synthetic
    ? {
        resultScope:
          "Development application erasure started; access revoked. Financial, support/privacy, audit, backup and external-provider scope remains unfulfilled.",
        stepDetail: "Resumable synthetic erasure; no complete account/provider fulfilment is claimed.",
      }
    : {
        resultScope:
          "Application erasure started; access revoked. Financial, support/privacy, audit, backup and external-provider scope remains unfulfilled.",
        stepDetail: "Resumable application erasure; no complete account/provider fulfilment is claimed.",
      };
}
export function erasureCompletionScope(scope: ErasureScope, synthetic: boolean) {
  const lead = synthetic ? "Scoped synthetic application rows erased" : "Scoped application rows erased";
  return `${lead} under ${scope}; captured object/scratch deletes acknowledged with repeated late-write cleanup. Financial facts and authenticated minimal audit proof are retained pending retention-policy review, not statutory approval. Shared usage/safety/staff records, unlinked public intake, managed identity, historical AI processors, PSP and backups remain excluded or held; this is not complete account deletion.`;
}
export type ReplayState = {
  version: 1;
  cycleId: string;
  mode: "objects" | "application";
  phase: "objects" | "done" | number;
  cursor: string;
  sealHash: string;
  keyVersion: string;
  mac: string;
};
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const digest = /^[a-f0-9]{64}$/;
const erasureObjectPattern: Record<ErasureEnvironment, RegExp> = {
  development:
    /^valo\/development\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(docx|pdf|json)$/,
  staging:
    /^valo\/staging\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(docx|pdf|json)$/,
  production:
    /^valo\/production\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\.(docx|pdf|json)$/,
};
function sealPayload(s: ErasureSeal) {
  return [
    s.version,
    s.caseId,
    s.workspaceId,
    s.identityHash,
    s.identityKeyVersion,
    s.scope,
    s.synthetic,
    s.inventoryHash,
    s.inventoryCount,
    s.completedEventHash,
    s.keyVersion,
  ];
}
function replayPayload(s: ReplayState) {
  return [s.version, s.cycleId, s.mode, s.phase, s.cursor, s.sealHash, s.keyVersion];
}
export function assertErasureObjectScope(
  workspaceId: string,
  key: string,
  environment: ErasureEnvironment = "development",
) {
  const prefix = `valo/${environment}/${workspaceId}/`;
  if (!uuid.test(workspaceId) || !key.startsWith(prefix) || !erasureObjectPattern[environment].test(key))
    throw Error("ERASURE_OBJECT_SCOPE_INVALID");
}
export function inventoryHasher(workspaceId: string, environment: ErasureEnvironment = "development") {
  const h = createHash("sha256").update("valo/privacy/inventory/v2\0" + workspaceId + "\0");
  let last = "",
    count = 0;
  return {
    add(key: string) {
      assertErasureLocatorScope(workspaceId, key, environment);
      if (key <= last) throw Error("ERASURE_INVENTORY_ORDER_INVALID");
      h.update(JSON.stringify(key) + "\n");
      last = key;
      count++;
    },
    finish() {
      return { hash: h.digest("hex"), count };
    },
  };
}
export function assertErasureLocatorScope(
  workspaceId: string,
  key: string,
  environment: ErasureEnvironment = "development",
) {
  const prefix = `workspace-export-scratch/${workspaceId}/`;
  if (uuid.test(workspaceId) && key.startsWith(prefix) && uuid.test(key.slice(prefix.length))) return;
  assertErasureObjectScope(workspaceId, key, environment);
}
export function signErasureSeal(
  input: Omit<ErasureSeal, "keyVersion" | "mac">,
  signer: ErasureSigner,
): ErasureSeal {
  const s = { ...input, keyVersion: signer.version, mac: "" };
  s.mac = privacyMac(sealPayload(s), signer.key);
  return s;
}
export function verifyErasureSeal(
  raw: unknown,
  binding: { caseId: string; workspaceId: string; identityHash: string; identityKeyVersion: string },
  key: string,
): ErasureSeal {
  const s = raw as ErasureSeal;
  if (
    !s ||
    s.version !== 2 ||
    !uuid.test(s.caseId) ||
    !uuid.test(s.workspaceId) ||
    !digest.test(s.identityHash) ||
    s.caseId !== binding.caseId ||
    s.workspaceId !== binding.workspaceId ||
    s.identityHash !== binding.identityHash ||
    s.identityKeyVersion !== binding.identityKeyVersion ||
    ![
      "development-application-content-erasure-v2",
      "development-application-content-erasure-v3",
      "staging-application-content-erasure-v3",
      "production-application-content-erasure-v3",
    ].includes(s.scope) ||
    s.synthetic !== (s.scope !== "production-application-content-erasure-v3") ||
    !Number.isSafeInteger(s.inventoryCount) ||
    s.inventoryCount < 0 ||
    (s.inventoryHash !== null && !digest.test(s.inventoryHash)) ||
    (s.inventoryHash === null && (s.inventoryCount !== 0 || s.completedEventHash !== null)) ||
    (s.completedEventHash !== null && !digest.test(s.completedEventHash)) ||
    typeof s.keyVersion !== "string" ||
    typeof s.mac !== "string" ||
    !equalPrivacyMac(s.mac, privacyMac(sealPayload(s), key))
  )
    throw Error("ERASURE_SEAL_INVALID");
  return s;
}
export const erasureSealHash = (s: ErasureSeal) =>
  createHash("sha256")
    .update(JSON.stringify([...sealPayload(s), s.mac]))
    .digest("hex");
export function assertSealedInventory(seal: ErasureSeal, actual: { hash: string; count: number }) {
  if (!seal.inventoryHash || seal.inventoryHash !== actual.hash || seal.inventoryCount !== actual.count)
    throw Error("ERASURE_INVENTORY_CHANGED");
}
export function signReplayState(
  input: Omit<ReplayState, "keyVersion" | "mac">,
  signer: ErasureSigner,
): ReplayState {
  const s = { ...input, keyVersion: signer.version, mac: "" };
  s.mac = privacyMac(replayPayload(s), signer.key);
  return s;
}
export function startReplay(
  seal: ErasureSeal,
  mode: ReplayState["mode"],
  signer: ErasureSigner,
): ReplayState {
  return signReplayState(
    {
      version: 1,
      cycleId: randomUUID(),
      mode,
      phase: "objects",
      cursor: "",
      sealHash: erasureSealHash(seal),
    },
    signer,
  );
}
export function verifyReplayState(
  raw: unknown,
  seal: ErasureSeal,
  phaseCount: number,
  key: string,
): ReplayState {
  const s = raw as ReplayState;
  if (
    !s ||
    s.version !== 1 ||
    !uuid.test(s.cycleId) ||
    !["objects", "application"].includes(s.mode) ||
    !(
      s.phase === "objects" ||
      s.phase === "done" ||
      (Number.isSafeInteger(s.phase) && Number(s.phase) >= 0 && Number(s.phase) < phaseCount)
    ) ||
    (s.mode === "objects" && typeof s.phase === "number") ||
    typeof s.cursor !== "string" ||
    s.sealHash !== erasureSealHash(seal) ||
    typeof s.keyVersion !== "string" ||
    typeof s.mac !== "string" ||
    !equalPrivacyMac(s.mac, privacyMac(replayPayload(s), key))
  )
    throw Error("ERASURE_REPLAY_STATE_INVALID");
  if (s.cursor) {
    const environment = erasureEnvironmentForScope(seal.scope);
    if (
      seal.scope === "development-application-content-erasure-v3" ||
      seal.scope === "staging-application-content-erasure-v3" ||
      seal.scope === "production-application-content-erasure-v3"
    )
      assertErasureLocatorScope(seal.workspaceId, s.cursor, environment);
    else assertErasureObjectScope(seal.workspaceId, s.cursor, environment);
  }
  return s;
}
