import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useLocation, useSearch } from "wouter";
import { refreshCommerceOrder, type CommerceOrder } from "@workspace/api-client-react";
import { Notice } from "@/components/states";
import { describeError } from "@/lib/describe-error";
import { returnStep, returnWords, returnedReference, withoutReturn } from "@/lib/payment-return";

type Found =
  | { kind: "looking" }
  | { kind: "asking"; orderId: string; title: string; retrying?: boolean }
  | { kind: "known"; orderId: string; title: string; status: string }
  | { kind: "unasked"; orderId: string; title: string; message: string }
  | { kind: "unknown" };

const PENDING_RETRY_DELAYS_MS = [3000, 6000];

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * PAY-006 (docs/architecture/order-safety.md, slice 3). Opened with an order's reference in the address,
 * as the payment provider is expected to send the customer back, the purchases screen asks the server
 * for the status of the workspace's own order with that reference, retrying briefly while Paystack still
 * reports pending, and says what it found. The reference leaves the address once lookup settles, so
 * reloading later asks nothing. Without a reference in the address this shows nothing.
 */
export function PaymentReturn({
  orders,
  unread,
  test,
  hasOwnedTemplates = false,
  changed,
}: {
  /** The workspace's orders once they have loaded. */
  orders: readonly CommerceOrder[] | undefined;
  /** Whether the orders could not be read. The reference stays in the address until they can. */
  unread: boolean;
  /** Whether the orders are test ones (docs/architecture/live-payments.md). */
  test: boolean;
  /** Whether the owned templates section (#my-templates) is visible on this page. */
  hasOwnedTemplates?: boolean;
  changed: () => Promise<unknown>;
}) {
  const search = useSearch();
  const [location, navigate] = useLocation();
  // Read once: the address loses the reference below, and the answer still belongs to it.
  const [reference] = useState(() => returnedReference(search));
  const [found, setFound] = useState<Found>({ kind: "looking" });
  const begun = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!reference || !orders || begun.current) return;
    begun.current = true;
    const clearReturnParams = () => {
      if (alive.current) navigate(withoutReturn(location, search), { replace: true });
    };
    const step = returnStep(reference, orders);
    if (step.kind === "unknown") {
      clearReturnParams();
      return setFound({ kind: "unknown" });
    }
    const { id, title, status } = step.order;
    if (step.kind === "settled") {
      clearReturnParams();
      return setFound({ kind: "known", orderId: id, title, status });
    }
    setFound({ kind: "asking", orderId: id, title });
    void (async () => {
      try {
        let now = await refreshCommerceOrder(id, {});
        for (const delayMs of PENDING_RETRY_DELAYS_MS) {
          if (!alive.current || now.status !== "pending") break;
          setFound({ kind: "asking", orderId: id, title, retrying: true });
          await waitMs(delayMs);
          if (!alive.current) return;
          now = await refreshCommerceOrder(id, {});
        }
        if (!alive.current) return;
        setFound({ kind: "known", orderId: id, title, status: now.status });
      } catch (error) {
        if (!alive.current) return;
        setFound({ kind: "unasked", orderId: id, title, message: describeError(error).message });
      } finally {
        clearReturnParams();
      }
      // The list below shows the same order: read it again whatever the answer was.
      await changed().catch(() => {
        // The list's own error state says so if it cannot be read.
      });
    })();
  }, [reference, orders, location, search, navigate, changed]);

  // Keep the banner synchronized if live order updates below resolve a pending or failed check.
  useEffect(() => {
    if (!orders) return;
    setFound((prev) => {
      if (prev.kind !== "known" && prev.kind !== "unasked") return prev;
      const latest = orders.find((o) => o.id === prev.orderId);
      if (!latest) return prev;
      if (prev.kind === "known" && latest.status === prev.status) return prev;
      if (
        prev.kind === "unasked" &&
        latest.status !== "verified_success" &&
        latest.status !== "needs_review" &&
        latest.status !== "reversed"
      ) {
        return prev;
      }
      return { kind: "known", orderId: latest.id, title: latest.title, status: latest.status };
    });
  }, [orders]);

  if (!reference) return null;
  const checking = found.kind === "asking" || (found.kind === "looking" && !unread);
  const words =
    found.kind === "known"
      ? returnWords(found.title, found.status, test)
      : found.kind === "unknown"
        ? {
            title: "No order found for this payment",
            text: "No order listed here has the reference this page was opened with. Your orders are below.",
          }
        : found.kind === "unasked"
          ? {
              title: "Your payment could not be checked just now",
              text: `${found.message} Use "Check payment status" on the order for ${found.title} below.`,
            }
          : found.kind === "asking"
            ? {
                title: "Checking your payment",
                text: found.retrying
                  ? `Still waiting for Paystack to confirm your payment for ${found.title}…`
                  : `Asking Paystack about your order for ${found.title}.`,
              }
            : unread
              ? {
                  title: "Your payment has not been checked yet",
                  text: 'Your orders could not be read, so the order you have come back from paying for has not been looked for. Use "Try again" below.',
                }
              : {
                  title: "Checking your payment",
                  text: "Finding the order you have come back from paying for.",
                };
  const jumpTarget =
    found.kind === "known" && found.status === "verified_success"
      ? hasOwnedTemplates
        ? { href: "#my-templates", label: "Open your templates" }
        : { href: `#order-${found.orderId}`, label: "Jump to this order" }
      : found.kind === "known" || found.kind === "unasked"
        ? { href: `#order-${found.orderId}`, label: "Jump to this order" }
        : null;
  return (
    <div role="status" aria-live="polite" className="mb-6" data-testid="payment-return">
      <Notice
        tone={found.kind === "known" && found.status === "verified_success" ? "forest" : "ink"}
        title={words.title}
      >
        {checking && (
          <Loader2 className="mr-1.5 inline h-3.5 w-3.5 animate-spin align-[-2px]" aria-hidden="true" />
        )}
        {words.text}
        {jumpTarget && (
          <span className="mt-2 block">
            <a href={jumpTarget.href} className="font-medium underline underline-offset-4">
              {jumpTarget.label}
            </a>
          </span>
        )}
      </Notice>
    </div>
  );
}
