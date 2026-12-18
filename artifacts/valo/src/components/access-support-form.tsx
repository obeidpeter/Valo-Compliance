import { useRef, useState, type FormEvent } from "react";
import { Check, CheckCircle2, Copy, Loader2 } from "lucide-react";
import {
  useRequestAccessSupport,
  type AccessSupportAck,
  type AccessSupportInputTopic,
} from "@workspace/api-client-react";
import { describeError } from "@/lib/describe-error";
import { resolveIdempotencyKey, type IdempotencySlot } from "@/lib/idempotency";
import { SiteLinkTo as Link } from "./site-link";

const TOPICS: { v: AccessSupportInputTopic; l: string; d: string }[] = [
  {
    v: "account_access",
    l: "I cannot get into my account",
    d: "Sign-in, verification, suspension or a lost email address.",
  },
  { v: "general", l: "A general question", d: "How Valo works, what is available, or feedback." },
  {
    v: "content_issue",
    l: "Something on a page looks wrong",
    d: "A template, resource or source link you think is incorrect.",
  },
];

export function AccessSupportForm({
  defaultTopic = "general",
  entryPath = "",
}: {
  defaultTopic?: AccessSupportInputTopic;
  entryPath?: string;
}) {
  const mutation = useRequestAccessSupport();
  // Stable across retries of identical input; rotates when inputs change or after a confirmed save.
  const keyRef = useRef<IdempotencySlot>(null);
  const [topic, setTopic] = useState<AccessSupportInputTopic>(defaultTopic);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [touched, setTouched] = useState(false);
  const [ack, setAck] = useState<AccessSupportAck | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  const subject = topic === "content_issue" && entryPath ? "Page " + entryPath + "\n" : "";
  const msg = message.trim();
  const msgErr =
    msg.length < 20
      ? "Please write at least 20 characters so we understand the problem."
      : msg.length + subject.length > 2000
        ? "Keep it under 2,000 characters."
        : "";
  const emailErr =
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254
      ? "Enter an email address we can reply to."
      : "";

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (emailErr) {
      document.getElementById("as-email")?.focus();
      return;
    }
    if (msgErr) {
      document.getElementById("as-msg")?.focus();
      return;
    }
    if (mutation.isPending) return;
    const trimmedEmail = email.trim();
    const slot = resolveIdempotencyKey(keyRef.current, {
      email: trimmedEmail.toLowerCase(),
      topic,
      message: subject + msg,
    });
    keyRef.current = slot;
    mutation.mutate(
      {
        data: {
          idempotencyKey: slot.key,
          email: trimmedEmail,
          topic,
          message: subject + msg,
          ...(website ? { website } : {}),
        },
      },
      {
        onSuccess: (r) => {
          setAck(r);
          keyRef.current = null;
        },
      },
    );
  }

  if (ack) {
    return (
      <div className="surface reveal p-6 sm:p-8" role="status" data-testid="access-support-ack">
        <CheckCircle2 className="h-7 w-7 text-primary" aria-hidden />
        <p className="font-display mt-4 text-2xl">Message received</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Your message is saved for a member of Valo's staff to read. Nothing about your account has been
          checked or confirmed.
        </p>
        <dl className="mt-6 grid gap-3 rounded-xl border border-border bg-background p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="eyebrow">Reference</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-base" data-testid="text-access-reference">
                {ack.reference}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(ack.reference);
                    setCopiedRef(true);
                    window.setTimeout(() => setCopiedRef(false), 3000);
                  } catch {
                    /* Clipboard unavailable; reference stays visible for manual copy. */
                  }
                }}
                data-testid="button-copy-access-ref"
              >
                {copiedRef ? (
                  <Check className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {copiedRef ? "Copied" : "Copy reference"}
              </button>
            </dd>
          </div>
          <div>
            <dt className="eyebrow">Confirmation email</dt>
            <dd className="mt-1">
              <span className="pill pill-ink">
                <span className="dot" /> No automatic email sent
              </span>
            </dd>
          </div>
        </dl>
        {/* Whether a reply may come by email, as the server says (docs/architecture/messages.md, part 6). */}
        <p
          className="mt-4 text-xs leading-relaxed text-muted-foreground"
          data-testid="text-access-reply-by-email"
        >
          {ack.replyByEmail
            ? "No email has been sent to you yet. A member of Valo's staff may reply by email to the address you gave. Valo has not checked that the address is yours, and no time for a reply is promised. Keep the reference if you write again."
            : "No email has been sent to you or to anyone else. Valo does not send replies by email yet, and no time for a reply is promised. Keep the reference if you write again."}
        </p>
        <button
          type="button"
          className="btn btn-ghost btn-sm mt-5"
          onClick={() => {
            setAck(null);
            setMessage("");
            setTouched(false);
            mutation.reset();
          }}
          data-testid="button-access-another"
        >
          Write another
        </button>
      </div>
    );
  }

  const err = mutation.error ? describeError(mutation.error) : null;
  return (
    <form
      onSubmit={submit}
      className="surface grid gap-5 p-6 sm:p-8"
      noValidate
      data-testid="form-access-support"
    >
      <fieldset>
        <legend className="label">What is this about?</legend>
        <div className="grid gap-2">
          {TOPICS.map((t) => (
            <label
              key={t.v}
              className={
                "flex cursor-pointer items-start gap-3 rounded-xl border p-3.5 text-sm transition-colors " +
                (topic === t.v ? "border-primary bg-accent/60" : "border-border hover:bg-secondary/60")
              }
            >
              <input
                type="radio"
                name="topic"
                value={t.v}
                checked={topic === t.v}
                onChange={() => setTopic(t.v)}
                className="mt-0.5 h-4 w-4 accent-primary"
                data-testid={"radio-topic-" + t.v}
              />
              <span>
                <span className="block font-medium">{t.l}</span>
                <span className="text-muted-foreground">{t.d}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <label className="label" htmlFor="as-email">
          Your email address
        </label>
        <input
          id="as-email"
          type="email"
          autoComplete="email"
          className="field"
          value={email}
          maxLength={254}
          aria-invalid={touched && !!emailErr}
          aria-describedby="as-email-hint"
          onChange={(e) => setEmail(e.target.value)}
          data-testid="input-access-email"
        />
        <p
          id="as-email-hint"
          role={touched && emailErr ? "alert" : undefined}
          className={"hint " + (touched && emailErr ? "text-destructive" : "")}
        >
          {touched && emailErr ? emailErr : "Works even if you cannot sign in."}
        </p>
      </div>
      <div>
        <label className="label" htmlFor="as-msg">
          Message
        </label>
        {subject && (
          <p
            id="as-subject"
            className="mb-2 break-all text-sm text-muted-foreground"
            data-testid="text-report-subject"
          >
            {subject}
          </p>
        )}
        <textarea
          id="as-msg"
          className="field min-h-36"
          value={message}
          maxLength={2000 - subject.length}
          aria-invalid={touched && !!msgErr}
          aria-describedby={subject ? "as-subject as-msg-hint" : "as-msg-hint"}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="Describe what happened in your own words."
          data-testid="input-access-message"
        />
        <div id="as-msg-hint" className="hint flex justify-between gap-3">
          <span
            role={touched && msgErr ? "alert" : undefined}
            className={touched && msgErr ? "text-destructive" : ""}
          >
            {touched && msgErr ? msgErr : "At least 20 characters."}
          </span>
          <span className="font-mono">{message.length + subject.length}/2000</span>
        </div>
      </div>
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="as-website">Website</label>
        <input
          id="as-website"
          tabIndex={-1}
          autoComplete="off"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
        />
      </div>
      {/* Said before the message is written, not only after it is saved: someone who cannot sign in
          has nowhere else to read a reply. Whether one may come by email depends on the server's
          settings, which only the saved message's answer knows (docs/architecture/messages.md, part 6). */}
      <p className="text-sm text-muted-foreground" data-testid="text-access-limits">
        A member of Valo's staff reads your message. Once it is saved, Valo says whether a reply may come by
        email, and no time for a reply is promised.
      </p>
      <p className="text-sm text-muted-foreground">
        Read{" "}
        <Link
          href="/privacy"
          className="font-medium text-primary underline underline-offset-2"
          data-testid="link-access-privacy"
        >
          what Valo does with your data
        </Link>{" "}
        before you save your message.
      </p>
      <p className="rounded-xl border border-[hsl(var(--ochre-border))] bg-[hsl(var(--ochre-soft))] px-4 py-3 text-sm">
        Never include passwords, verification codes, ID numbers or payment details. Valo staff will never ask
        for them.
      </p>
      {err && (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
          data-testid="text-access-error"
        >
          {err.message} You can try again: your message is saved once, not twice.
        </p>
      )}
      <div>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={mutation.isPending}
          data-testid="button-access-submit"
        >
          {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />} Save message
        </button>
      </div>
    </form>
  );
}
