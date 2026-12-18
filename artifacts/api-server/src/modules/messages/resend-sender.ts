import { clerkClient } from "@clerk/express";
import { z } from "zod";
import { LAUNCH_APPROVAL, type LaunchApproval } from "@workspace/valo-core/launch-approval";
import { LIVE_EMAIL_APPROVAL, type LiveEmailApproval } from "@workspace/valo-core/live-email-approval";
import { LIVE_EMAIL_WORD, portableEmailProfile } from "../../platform/profile-capabilities";
import { businessDetails } from "../../platform/business-details";
import { environment } from "../../platform/settings";
import { assertRecoveryEffectsAllowed } from "../../platform/valo-recovery-effects";
import type { MessageSender } from "./sender-types";

/** Name recorded on messages handed to the direct HTTPS Resend provider. */
export const RESEND_SENDER = "resend";

/** Resend retains idempotency keys for 24 hours; stop retries slightly before expiry. */
export const RESEND_REPLAY_WINDOW_MS = 23 * 60 * 60 * 1000;

/** The email provider's API, which the host compatibility check asks without a key. */
export const RESEND_API = "https://api.resend.com";
const RESEND_API_URL = `${RESEND_API}/emails`;
const EMAIL_ADDRESS = z.email().max(254);
const API_KEY = /^re_[A-Za-z0-9_]{16,160}$/;
const DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Single-line printable ASCII to prevent header injection. */
const ONE_LINE = /^[\x20-\x7e]{1,998}$/;

export type PortableResendConfig = {
  profile: "development" | "staging" | "production";
  apiKey: string;
  from: string;
  /** Non-empty in staging (and optional in dev/prod) to restrict outbound mail to approved domains. */
  allowlistDomains: readonly string[];
  /** Where VALO_EMAIL_ALLOWLIST_DOMAINS is unset, the only address the sender reaches, in any profile. Development
   * needs this or the domains. */
  exactRecipient: string | null;
  /** Optional validated Reply-To address configured via VALO_EMAIL_REPLY_TO. */
  replyTo?: string | undefined;
};

/** Parses comma-separated lowercase domain names from VALO_EMAIL_ALLOWLIST_DOMAINS. Returns null if malformed. */
export function parseAllowlistDomains(raw: string | undefined): string[] | null {
  if (raw === undefined || raw.trim() === "") return [];
  const parts = raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  if (!parts.length || parts.some((domain) => !DOMAIN.test(domain))) return null;
  return [...new Set(parts)];
}

/**
 * Validates configuration for the portable direct-HTTPS Resend adapter (zero Replit connector dependency).
 * - Development: requires RESEND_API_KEY, VALO_EMAIL_FROM, and either VALO_EMAIL_ALLOWLIST_DOMAINS or VALO_EMAIL_TEST_RECIPIENT.
 * - Staging: requires RESEND_API_KEY, VALO_EMAIL_FROM, and a non-empty VALO_EMAIL_ALLOWLIST_DOMAINS sink list.
 * - Production: requires LAUNCH_APPROVAL, LIVE_EMAIL_APPROVAL, VALO_LIVE_EMAIL=approved-live-email, active worker, RESEND_API_KEY, and VALO_EMAIL_FROM.
 */
export function portableResendConfig(
  env: NodeJS.ProcessEnv = environment(),
  approval: LaunchApproval | null = LAUNCH_APPROVAL,
  emailApproval: LiveEmailApproval | null = LIVE_EMAIL_APPROVAL,
): PortableResendConfig | null {
  const profile = portableEmailProfile(env, approval, emailApproval);
  if (!profile) return null;
  if (profile === "production" && env.VALO_LIVE_EMAIL !== LIVE_EMAIL_WORD) return null;

  const apiKey = env.RESEND_API_KEY?.trim() ?? "";
  if (!API_KEY.test(apiKey)) return null;

  const from = EMAIL_ADDRESS.safeParse(env.VALO_EMAIL_FROM?.trim());
  if (!from.success) return null;

  const allowlistDomains = parseAllowlistDomains(env.VALO_EMAIL_ALLOWLIST_DOMAINS);
  if (allowlistDomains === null) return null;

  const exactParsed = env.VALO_EMAIL_TEST_RECIPIENT
    ? EMAIL_ADDRESS.safeParse(env.VALO_EMAIL_TEST_RECIPIENT.trim())
    : null;
  const exactRecipient = exactParsed?.success ? exactParsed.data.toLowerCase() : null;
  const contactCandidate = businessDetails(env)?.contact?.trim() ?? "";
  const replyToParsed = contactCandidate ? EMAIL_ADDRESS.safeParse(contactCandidate) : null;
  const replyTo = replyToParsed?.success ? replyToParsed.data : null;

  if (profile === "staging" && allowlistDomains.length === 0) return null;
  if (profile === "development" && allowlistDomains.length === 0 && !exactRecipient) return null;

  return {
    profile,
    apiKey,
    from: from.data,
    allowlistDomains,
    exactRecipient,
    ...(replyTo ? { replyTo } : {}),
  };
}

function recipientDomain(address: string): string {
  const at = address.lastIndexOf("@");
  return at >= 0 ? address.slice(at + 1).toLowerCase() : "";
}

async function defaultVerifiedRecipient(identityId: string): Promise<string | null> {
  const user = await clerkClient.users.getUser(identityId);
  if (user.banned || user.locked) return null;
  const primary = user.emailAddresses.find((email) => email.id === user.primaryEmailAddressId);
  return primary?.verification?.status === "verified" ? primary.emailAddress : null;
}

export type PortableResendDeps = {
  fetchImpl?: typeof fetch;
  verifiedRecipient?: (identityId: string) => Promise<string | null>;
  suppressed?: (address: string) => Promise<boolean>;
  env?: NodeJS.ProcessEnv;
};

/**
 * Portable direct-HTTPS Resend MessageSender. Resolves verified identity addresses on the fly
 * (never storing addresses), enforces staging/dev destination allowlists and bounce/complaint
 * suppression on optional messages, forwards Idempotency-Key, and works on any host.
 */
export function createPortableResendSender(
  config: PortableResendConfig,
  deps: PortableResendDeps = {},
): MessageSender {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const verifiedRecipient = deps.verifiedRecipient ?? defaultVerifiedRecipient;
  const suppressed =
    deps.suppressed ??
    (async (address: string) => (await import("./valo-email-suppression")).addressSuppressed(address));
  const env = deps.env ?? environment();

  return {
    name: RESEND_SENDER,
    replayWindowMs: RESEND_REPLAY_WINDOW_MS,
    async send(message) {
      message.signal.throwIfAborted();
      assertRecoveryEffectsAllowed(env);

      let recipient: string | null;
      if ("identityId" in message.recipient) {
        recipient = await verifiedRecipient(message.recipient.identityId);
      } else {
        const parsed = EMAIL_ADDRESS.safeParse(message.recipient.address.trim());
        recipient = parsed.success ? parsed.data : null;
      }
      if (!recipient) throw Error("EMAIL_RECIPIENT_UNAVAILABLE");

      if (config.allowlistDomains.length > 0) {
        const domain = recipientDomain(recipient);
        if (!config.allowlistDomains.includes(domain)) {
          throw Error("EMAIL_RECIPIENT_DOMAIN_NOT_ALLOWLISTED");
        }
      } else if (config.exactRecipient) {
        if (recipient.toLowerCase() !== config.exactRecipient) {
          throw Error("EMAIL_TEST_RECIPIENT_NOT_AUTHORIZED");
        }
      }

      if (message.optional && (await suppressed(recipient))) {
        return { suppressed: true };
      }

      if (!/^[A-Za-z0-9._-]{1,256}$/.test(message.idempotencyKey)) {
        throw Error("EMAIL_IDEMPOTENCY_KEY_INVALID");
      }
      if (!ONE_LINE.test(message.subject)) {
        throw Error("EMAIL_SUBJECT_INVALID");
      }
      for (const [name, value] of Object.entries(message.headers ?? {})) {
        if (!/^[A-Za-z0-9-]{1,64}$/.test(name) || !ONE_LINE.test(value)) {
          throw Error("EMAIL_HEADER_INVALID");
        }
      }

      const explicitReplyTo = message.replyTo ? EMAIL_ADDRESS.safeParse(message.replyTo.trim()) : null;
      const replyTo = explicitReplyTo?.success ? explicitReplyTo.data : (config.replyTo ?? null);
      const response = await fetchImpl(RESEND_API_URL, {
        method: "POST",
        signal: message.signal,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": message.idempotencyKey,
        },
        body: JSON.stringify({
          from: `Valo <${config.from}>`,
          to: [recipient],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(message.headers ? { headers: message.headers } : {}),
          ...(message.tags ? { tags: message.tags } : {}),
        }),
      });
      if (!response.ok) {
        throw Error(response.status === 429 ? "EMAIL_PROVIDER_RATE_LIMITED" : "EMAIL_PROVIDER_NOT_ACCEPTED");
      }
      const text = await response.text();
      if (Buffer.byteLength(text, "utf8") > 8192) {
        throw Error("EMAIL_PROVIDER_RESPONSE_TOO_LARGE");
      }
      const result = z.object({ id: z.string().min(1).max(200) }).parse(JSON.parse(text));
      return { providerMessageId: result.id };
    },
  };
}
