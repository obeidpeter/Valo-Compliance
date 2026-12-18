import { useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, Copy, Loader2 } from "lucide-react";
import { useCreateSupportTicket, TicketInputCategory, type TicketReceipt } from "@workspace/api-client-react";
import { UnsavedNavigationDialog } from "@/components/unsaved-navigation-dialog";
import { writeStoredAuthReturn } from "@/lib/checker-handoff";
import { describeError } from "@/lib/describe-error";
import { enquiryProblems, needsSharingConsent } from "@/lib/enquiry";
import { launchedSite } from "@/lib/launch";
import { supportCaseKeys } from "@/lib/support-case-api";
import { CATEGORY_LABELS } from "@/lib/ticket-categories";
import { useUnsavedNavigation } from "@/lib/use-unsaved-navigation";
import { SiteLinkTo as Link } from "./site-link";

/** What a signed-out visitor sees instead of the form: requests are tied to a verified account. */
export function TicketSignedOut({ returnTo }: { returnTo?: string | undefined } = {}) {
  return (
    <div className="surface p-6 sm:p-8" data-testid="ticket-signed-out">
      <p className="font-display text-2xl">Sign in to send this</p>
      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
        A request is saved in your workspace, so it needs an account with a verified email address.
      </p>
      <div
        className="mt-5 flex flex-wrap gap-2"
        onClickCapture={(e) => {
          if (
            returnTo &&
            e.target instanceof Element &&
            e.target.closest('a[href$="/sign-in"], a[href$="/sign-up"]')
          ) {
            writeStoredAuthReturn({ start: null, returnTo });
          }
        }}
      >
        <Link href="/sign-in" className="btn btn-primary">
          Sign in
        </Link>
        <Link href="/sign-up" className="btn btn-ghost">
          Create an account
        </Link>
        <Link href="/contact" className="btn btn-ghost">
          Write without an account
        </Link>
      </div>
    </div>
  );
}

/** The enquiry form, for a signed-in visitor whose email address it starts with. */
export function TicketFormInner({
  defaultCategory,
  categories,
  intro,
  email: accountEmail,
}: {
  defaultCategory: TicketInputCategory;
  categories?: TicketInputCategory[] | undefined;
  intro?: string | undefined;
  email: string;
}) {
  const qc = useQueryClient();
  const mutation = useCreateSupportTicket();
  const [category, setCategory] = useState<TicketInputCategory>(defaultCategory);
  const [scope, setScope] = useState("");
  const [email, setEmail] = useState(accountEmail);
  const [consent, setConsent] = useState(false);
  const [touched, setTouched] = useState(false);
  const [receipt, setReceipt] = useState<TicketReceipt | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);
  const opts = categories ?? (Object.keys(CATEGORY_LABELS) as TicketInputCategory[]);
  const {
    scope: scopeErr,
    email: emailErr,
    consent: consentErr,
  } = enquiryProblems({ category, scope, email, consent });
  const consentRequired = needsSharingConsent(category);
  const unsaved = useUnsavedNavigation(() => !receipt && scope.trim().length > 0);

  function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (scopeErr) {
      document.getElementById("t-scope")?.focus();
      return;
    }
    if (emailErr) {
      document.getElementById("t-email")?.focus();
      return;
    }
    if (consentErr) {
      document.getElementById("t-consent")?.focus();
      return;
    }
    if (mutation.isPending) return;
    mutation.mutate(
      { data: { category, scope: scope.trim(), contactEmail: email.trim(), sharingConsent: consent } },
      {
        onSuccess: (r) => {
          setReceipt(r);
          void qc.invalidateQueries({ queryKey: supportCaseKeys.list(false) });
        },
      },
    );
  }

  async function copyReference(ref: string) {
    try {
      await navigator.clipboard.writeText(ref);
      setCopiedRef(true);
      window.setTimeout(() => setCopiedRef(false), 3000);
    } catch {
      /* Clipboard access may be unavailable; the reference remains visible to select manually. */
    }
  }

  if (receipt) {
    return (
      <div className="surface reveal p-6 sm:p-8" role="status" data-testid="ticket-receipt">
        <CheckCircle2 className="h-7 w-7 text-primary" aria-hidden="true" />
        {/* SRV-002: the user sees "Enquiry received", not "Appointment booked". */}
        <p className="font-display mt-4 text-2xl">Enquiry received</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          It is saved for a member of Valo's staff to read. No appointment has been made, and no time for a
          reply has been set. Nothing has been sent to anyone outside Valo.
        </p>
        <dl className="mt-6 grid gap-3 rounded-xl border border-border bg-background p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="eyebrow">Reference</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2">
              <span className="font-mono text-base" data-testid="text-ticket-reference">
                {receipt.reference}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void copyReference(receipt.reference)}
                data-testid="button-copy-ticket-ref"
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
            <dt className="eyebrow">Status</dt>
            <dd className="mt-1">
              <span className="pill pill-ochre">
                <span className="dot" /> Waiting for staff
              </span>
            </dd>
          </div>
        </dl>
        <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
          Keep the reference. You can check for replies in your workspace.
        </p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Link
            href={"/workspace/support#request=" + encodeURIComponent(receipt.reference)}
            className="btn btn-primary btn-sm"
          >
            Open this request
          </Link>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setReceipt(null);
              setScope("");
              setConsent(false);
              setTouched(false);
              mutation.reset();
            }}
            data-testid="button-new-ticket"
          >
            Write another
          </button>
        </div>
      </div>
    );
  }

  const err = mutation.error ? describeError(mutation.error) : null;
  return (
    <>
      <UnsavedNavigationDialog
        open={unsaved.blocked}
        busy={false}
        onStay={unsaved.stay}
        onDiscard={unsaved.proceed}
        title="Leave without saving this request?"
        description="Your message has not been sent yet. Stay here to finish, or leave and discard what you typed."
      />
      <form onSubmit={submit} className="surface grid gap-5 p-6 sm:p-8" noValidate data-testid="form-ticket">
        {intro && <p className="text-sm leading-relaxed text-muted-foreground">{intro}</p>}
        <div>
          <label className="label" htmlFor="t-cat">
            Topic
          </label>
          <select
            id="t-cat"
            className="field"
            value={category}
            onChange={(e) => setCategory(e.target.value as TicketInputCategory)}
            data-testid="select-category"
          >
            {opts.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="t-scope">
            What do you need?
          </label>
          <textarea
            id="t-scope"
            className="field min-h-36"
            value={scope}
            maxLength={4000}
            aria-invalid={touched && !!scopeErr}
            aria-describedby="t-scope-hint"
            onChange={(e) => setScope(e.target.value)}
            placeholder={
              launchedSite()
                ? "Describe what you need in your own words."
                : "Describe it in your own words. While Valo is being built, use test details only."
            }
            data-testid="input-scope"
          />
          <div className="hint flex justify-between">
            <span id="t-scope-hint" className={touched && scopeErr ? "text-destructive" : ""}>
              {touched && scopeErr ? scopeErr : "At least 10 characters."}
            </span>
            <span className="font-mono">{scope.length}/4000</span>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="t-email">
            Reply email
          </label>
          <input
            id="t-email"
            type="email"
            className="field"
            value={email}
            maxLength={254}
            aria-invalid={touched && !!emailErr}
            aria-describedby={touched && emailErr ? "t-email-error" : undefined}
            onChange={(e) => setEmail(e.target.value)}
            data-testid="input-email"
          />
          {touched && emailErr && (
            <p id="t-email-error" className="hint text-destructive">
              {emailErr}
            </p>
          )}
        </div>
        <div>
          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-background p-4 text-sm">
            <input
              id="t-consent"
              type="checkbox"
              className="mt-1 h-4 w-4 accent-primary"
              checked={consent}
              required={consentRequired}
              aria-invalid={touched && !!consentErr}
              aria-describedby={touched && consentErr ? "t-consent-error" : "t-consent-hint"}
              onChange={(e) => setConsent(e.target.checked)}
              data-testid="checkbox-consent"
            />
            <span>
              I agree Valo staff may share this request with an outside adviser if that ever becomes
              available.{" "}
              <span id="t-consent-hint" className="text-muted-foreground" data-testid="text-consent-hint">
                {consentRequired
                  ? "Required for a service enquiry. Nothing is shared today, and no advisers are offered."
                  : "Optional for product support. Nothing is shared today, and no advisers are offered."}
              </span>
            </span>
          </label>
          {touched && consentErr && (
            <p id="t-consent-error" className="hint text-destructive" data-testid="text-consent-error">
              {consentErr}
            </p>
          )}
          <p className="mt-2 text-sm text-muted-foreground">
            Read{" "}
            <Link
              href="/privacy"
              className="font-medium text-primary underline underline-offset-2"
              data-testid="link-support-privacy"
            >
              what Valo does with your data
            </Link>{" "}
            before you save this request.
          </p>
        </div>
        {err && (
          <p
            role="alert"
            className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive"
            data-testid="text-ticket-error"
          >
            {err.message}
          </p>
        )}
        <div>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={mutation.isPending}
            data-testid="button-submit-ticket"
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save request
          </button>
        </div>
      </form>
    </>
  );
}
