import { PreviewOwnerRefundPolicyBody, RecordOwnerRefundPolicyBody } from "@workspace/api-zod";
import { asDevelopmentOwner, type StaffActor } from "../staff";
import {
  recordRefundPolicyIn,
  refundPolicyTerms,
  refundPolicyTermsId,
  refundPolicyVersions,
  refundPolicyWordsSha256,
} from "./refund-policy";

/**
 * Valo's refund policy on the owner's screen (docs/architecture/live-payments.md, slice 2c; PAY-008). Only the
 * product owner decides its words, so only the designated development owner, recently verified, reads and records
 * its versions here, as for prices. The owner's own sign-in is the approval's author.
 */
const refusal = "Only the designated development owner can see and record Valo's refund policy.";

/** The refund policy's versions, the newest first. */
export async function ownerRefundPolicy(actor: StaffActor) {
  // The owner's authority first; the versions are read after, on their own connection.
  await asDevelopmentOwner(actor, async () => undefined, refusal);
  return { versions: await refundPolicyVersions() };
}

/** The exact terms, the checksum of the words and the checksum that recording them confirms. Writes nothing. */
export async function previewOwnerRefundPolicy(actor: StaffActor, raw: unknown) {
  const terms = refundPolicyTerms(PreviewOwnerRefundPolicyBody.strict().parse(raw));
  await asDevelopmentOwner(actor, async () => undefined, refusal);
  return { terms, wordsSha256: refundPolicyWordsSha256(terms.words), checksum: refundPolicyTermsId(terms) };
}

/**
 * Records the version, in the owner's transaction, when `confirm` is the checksum of exactly these terms. The open
 * version closes when the new one starts.
 */
export async function recordOwnerRefundPolicy(actor: StaffActor, raw: unknown) {
  const { reference, confirm, ...given } = RecordOwnerRefundPolicyBody.strict().parse(raw);
  const terms = refundPolicyTerms(given);
  return asDevelopmentOwner(
    actor,
    (tx) =>
      recordRefundPolicyIn(tx, terms, {
        approvedBy: "the development owner, " + actor.identityId,
        reference,
        confirm,
      }),
    refusal,
  );
}
