/**
 * What a sender is handed for one message (docs/architecture/messages.md, part 2). The recipient is an
 * identity: a real sender reads that identity's verified address when it sends, never one stored here. The
 * idempotency key is the message's own and stays the same on every attempt, so a provider that deduplicates
 * by it sends a retried message once.
 */
export type OutgoingMessage = {
  messageId: string;
  idempotencyKey: string;
  kind: string;
  /**
   * True for a message its reader may stop, such as a reminder (part 4). Before it sends one, a sender
   * asks whether Valo has stopped sending optional messages to the address (part 3), and sends nothing if
   * it has, or if it cannot ask.
   */
  optional?: boolean | undefined;
  /**
   * Who the message goes to: an identity, whose verified address a real sender reads as it sends, or, for a
   * reply to someone who could not sign in (part 6), the address they typed, which nobody verified.
   */
  recipient: { identityId: string } | { address: string };
  subject: string;
  text: string;
  /** Optional responsive HTML version paired with `text`. Never carries sensitive secrets or unescaped input. */
  html?: string | undefined;
  /** Optional validated Reply-To address for transactional mail. */
  replyTo?: string | undefined;
  /** Headers for the reader's mail program: an optional message's unsubscribe pair (part 4). */
  headers?: Readonly<Record<string, string>> | undefined;
  /** Labels the provider keeps with a message. None names a person or holds any of a message's words. */
  tags?: readonly { name: string; value: string }[] | undefined;
  signal: AbortSignal;
};

/**
 * What a sender answers. Its reference means it took the message, never that the message reached anyone.
 * `suppressed` means it sent nothing, because the message is optional and Valo has stopped sending
 * optional messages to its address. Only an optional message is answered so.
 */
export type SenderAnswer = { providerMessageId: string } | { suppressed: true };

/** Takes one message and answers as above, or throws. */
export type MessageSender = {
  /** The name recorded on each message it takes. */
  name: string;
  /** How long the sender deduplicates by idempotency key. Past it, an attempt that may have been taken is
   * never made again, since it could send the message twice. */
  replayWindowMs?: number | undefined;
  send(message: OutgoingMessage): Promise<SenderAnswer>;
};
