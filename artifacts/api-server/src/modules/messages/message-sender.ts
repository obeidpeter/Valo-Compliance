import { randomUUID } from "node:crypto";
import { environment } from "../../platform/settings";
import { allows } from "../../platform/profile-capabilities";
import { RESEND_SENDER, createPortableResendSender, portableResendConfig } from "./resend-sender";
import type { MessageSender, OutgoingMessage } from "./sender-types";

export type { MessageSender, OutgoingMessage, SenderAnswer } from "./sender-types";

/**
 * The stand-in's name, as each message it takes records it. A message this sender took was sent to no one:
 * the workspace's log says so, and never calls it accepted by an email service.
 */
export const STAND_IN_SENDER = "stand-in";

/**
 * What a message's state is called in the workspace's log, and a support email's on its case. A message a
 * sender took is `accepted`, which never means delivered: nothing here records a delivery. One the stand-in
 * took was sent to no one, so it is called `recorded`, and a reader cannot take it for an email that went.
 */
export function logStatus(row: { status: string; sender: string | null }) {
  return row.status === "accepted" && row.sender === STAND_IN_SENDER ? "recorded" : row.status;
}

/** A message the stand-in was handed, as a test reads it. */
export type KeptMessage = Omit<OutgoingMessage, "signal"> & { providerMessageId: string };

/**
 * The stand-in sender (part 2). It sends nothing to anyone. It gives each message a reference of its own, the
 * same one for every attempt with the same idempotency key, as a provider that deduplicates would. With
 * `keep`, it keeps each message it was handed, for a test to read; the worker's stand-in keeps none, so no
 * message's words stay in memory.
 */
export function standInSender(options: { keep?: boolean; refuse?: () => boolean } = {}) {
  const references = new Map<string, string>();
  const kept: KeptMessage[] = [];
  // It answers every message with a reference: it holds no address, so none is one Valo has stopped
  // sending to.
  const sender: Omit<MessageSender, "send"> & {
    kept: readonly KeptMessage[];
    send(message: OutgoingMessage): Promise<{ providerMessageId: string }>;
  } = {
    name: STAND_IN_SENDER,
    kept,
    async send(message) {
      message.signal.throwIfAborted();
      if (options.refuse?.()) throw Error("MESSAGE_STAND_IN_REFUSED");
      let providerMessageId = references.get(message.idempotencyKey);
      if (!providerMessageId) {
        providerMessageId = `stand-in-${randomUUID()}`;
        references.set(message.idempotencyKey, providerMessageId);
      }
      if (options.keep) {
        const { signal: _signal, ...rest } = message;
        kept.push({ ...rest, providerMessageId });
      }
      return { providerMessageId };
    },
  };
  return sender;
}

/** How long a sender has to answer one attempt, within the attempt's lease. */
export const SEND_TIMEOUT_MS = 18_000;

/**
 * Hands one message to a sender and answers with the sender's reference for it, or undefined when the
 * sender refused it, did not answer within `timeoutMs`, or answered without a reference. Past the time,
 * the sender's call is told to stop.
 *
 * Only an optional message is answered as one to an address Valo has stopped sending to, so for a necessary
 * message an answer without a reference is no answer either. Undefined never means the message was not
 * sent: the sender may still have taken it, so a retry offers it again with the same idempotency key.
 */
export async function offerToSender(
  sender: MessageSender,
  message: Omit<OutgoingMessage, "signal">,
  timeoutMs = SEND_TIMEOUT_MS,
): Promise<string | undefined> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(Error("MESSAGE_SENDER_TIMEOUT"));
      }, timeoutMs);
    });
    const taken = await Promise.race([sender.send({ ...message, signal: controller.signal }), timeout]);
    if (!("providerMessageId" in taken) || !taken.providerMessageId?.trim())
      throw Error("MESSAGE_SENDER_REFERENCE_MISSING");
    return taken.providerMessageId.slice(0, 200);
  } catch {
    // A refusal, a timeout or no answer: the caller records that the attempt was not taken.
    return undefined;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Whether the worker's sender sends real email: only a sender other than the stand-in does, which is the
 * Resend sender. A setting the worker refuses sends nothing either.
 */
export function senderSendsEmail(env: NodeJS.ProcessEnv = environment()) {
  try {
    const sender = configuredMessageSender(env);
    return sender !== null && sender.name !== STAND_IN_SENDER;
  } catch {
    // The worker refuses to start on such a setting, so nothing is sent.
    return false;
  }
}

/**
 * The sender the worker uses, from `VALO_MESSAGE_SENDER`:
 * - Unset / empty: none, and every message waits.
 * - `stand-in`: records acceptance without sending (development and staging only; refused in production).
 * - `resend`: portable direct-HTTPS Resend adapter (requires valid credentials, verified sender address,
 *   domain/recipient allowlist in dev/staging, and explicit owner live-email approval in production).
 */
export function configuredMessageSender(env: NodeJS.ProcessEnv = environment()): MessageSender | null {
  const choice = env.VALO_MESSAGE_SENDER;
  if (choice === undefined || choice === "") return null;
  if (choice === RESEND_SENDER) {
    const config = portableResendConfig(env);
    if (!config) throw Error("MessageSenderSettingInvalid: VALO_MESSAGE_SENDER");
    return createPortableResendSender(config, { env });
  }
  if (choice !== STAND_IN_SENDER) throw Error("MessageSenderSettingInvalid: VALO_MESSAGE_SENDER");
  // Only a profile that may use the stand-in does: production, which would lose its messages, never.
  if (!allows("message-stand-in", env)) throw Error("MessageSenderStandInInProduction: VALO_MESSAGE_SENDER");
  return standInSender();
}
