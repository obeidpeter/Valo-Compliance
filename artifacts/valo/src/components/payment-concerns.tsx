import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getWorkspaceDisputes,
  createPaymentConcern,
  respondPaymentConcern,
  getFinancePaymentConcerns,
  actOnPaymentConcern,
  type PaymentConcern,
} from "@workspace/api-client-react";
import { describeError } from "@/lib/describe-error";
import { formatDateTime } from "@/lib/format";
import { useDisputeDirty } from "./dispute-workflows";

const queryKey = ["/api/workspace/disputes"] as const;

const CONCERN_STATUS_LABELS: Record<string, string> = {
  open: "Open",
  in_review: "Under review",
  awaiting_customer: "Waiting for your reply",
  needs_information: "Waiting for your reply",
  resolved: "Resolved",
  closed: "Closed",
};

const CONCERN_ACTOR_LABELS: Record<string, string> = {
  customer: "You",
  staff: "Valo staff",
  system: "Valo",
};

function concernStatusLabel(status: string): string {
  return CONCERN_STATUS_LABELS[status] ?? status.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

function concernActorLabel(actor: string): string {
  return CONCERN_ACTOR_LABELS[actor] ?? actor.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

function concernActionLabel(action: string): string {
  return action.replaceAll("_", " ").replace(/^\w/, (c) => c.toUpperCase());
}

function Concern({ row, refresh }: { row: PaymentConcern; refresh: () => Promise<unknown> }) {
  const [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  useDisputeDirty(!!message);
  return (
    <article className="rounded-xl border p-3 text-sm">
      <p className="break-all font-medium">Concern {row.id}</p>
      <p className="my-1">
        <strong>{concernStatusLabel(row.status)}</strong> · Saved {formatDateTime(row.createdAt)}
      </p>
      <p className="whitespace-pre-wrap break-words">{row.message}</p>
      <details className="my-3">
        <summary className="cursor-pointer py-1">Replies and history</summary>
        <p className="my-2 text-xs text-muted-foreground">
          Up to the latest 100 history entries are shown. Earlier entries remain saved.
        </p>
        {!row.history.length ? (
          <p className="my-2">No replies yet.</p>
        ) : (
          <ol className="space-y-2">
            {row.history.map((item) => (
              <li key={item.id} className="border-l pl-3">
                <p className="text-xs text-muted-foreground">
                  {concernActorLabel(item.actorType)} · {formatDateTime(item.createdAt)} ·{" "}
                  {concernActionLabel(item.action)}
                </p>
                <p className="whitespace-pre-wrap break-words">{item.reason}</p>
              </li>
            ))}
          </ol>
        )}
      </details>
      {row.status !== "closed" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || message.trim().length < 10) return;
            setBusy(true);
            setError(null);
            void respondPaymentConcern(row.id, { expectedVersion: row.version, message: message.trim() })
              .then(async () => {
                setMessage("");
                await refresh();
              })
              .catch((e) => setError(describeError(e).message))
              .finally(() => setBusy(false));
          }}
        >
          <div className="flex items-baseline justify-between gap-2">
            <label className="block" htmlFor={`concern-reply-${row.id}`}>
              Add information to this concern
            </label>
            <span className="font-mono text-xs text-muted-foreground">
              {message.trim().length < 10 ? `${message.trim().length}/10 min` : `${message.length}/2,000`}
            </span>
          </div>
          <textarea
            id={`concern-reply-${row.id}`}
            className="field my-2 w-full"
            required
            minLength={10}
            maxLength={2000}
            value={message}
            disabled={busy}
            onChange={(e) => setMessage(e.target.value)}
          />
          <button
            style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
            className="btn btn-secondary"
            disabled={busy || message.trim().length < 10}
          >
            {busy ? "Saving reply…" : "Save reply"}
          </button>
        </form>
      )}
      {error && (
        <p className="mt-2 text-destructive" role="alert">
          {error} Refresh this history before repeating a reply whose outcome is unclear.
        </p>
      )}
    </article>
  );
}

/** A customer service concern is separate from a cardholder's bank dispute. */
export function PaymentConcerns({
  orderId,
  orderReference,
  test,
  collapsible = false,
}: {
  orderId: string;
  orderReference: string;
  /** Whether the order was made in Paystack's test mode (docs/architecture/live-payments.md). */
  test: boolean;
  /** Collapse inside a disclosure when no concerns are saved yet (used inside multi-order cards). */
  collapsible?: boolean;
}) {
  const qc = useQueryClient(),
    q = useQuery({
      queryKey,
      queryFn: ({ signal }) => getWorkspaceDisputes({ signal }),
      refetchOnWindowFocus: true,
    });
  const [message, setMessage] = useState(""),
    [ack, setAck] = useState(false),
    [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null),
    [saved, setSaved] = useState<string | null>(null);
  const request = useRef<{ message: string; key: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey });
  const rows = q.data?.concerns.filter((row) => row.orderId === orderId) ?? [];
  useDisputeDirty(!!message || ack);
  const hasOpenContent = rows.length > 0 || q.isError || Boolean(message) || Boolean(saved);
  const body = (
    <>
      <p className="my-2 text-sm">
        Tell Valo about this order. Saving a concern does not open a bank dispute, request a refund or change
        your access. Your bank handles any dispute you raise with it.
      </p>
      <p className="mb-3 text-sm text-muted-foreground">
        {test ? "Use only test information here. " : ""}Do not include card numbers, bank details, identity
        documents or private draft contents.
      </p>
      {q.isLoading ? (
        <p role="status" className="text-sm">
          Loading concern history…
        </p>
      ) : q.isError ? (
        <div role="alert" className="text-sm">
          <p>{describeError(q.error).message}</p>
          <button
            style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
            type="button"
            className="btn btn-secondary mt-2"
            onClick={() => void q.refetch()}
          >
            Reload concern history
          </button>
        </div>
      ) : (
        <>
          {!rows.length ? (
            <p className="my-3 text-sm text-muted-foreground">No concerns saved for this order.</p>
          ) : (
            <div className="my-3 space-y-3">
              {rows.map((row) => (
                <Concern key={row.id} row={row} refresh={refresh} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
  const formBlock = (
    <>
      {body}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !ack || message.trim().length < 20) return;
          const value = message.trim();
          if (request.current?.message !== value)
            request.current = { message: value, key: crypto.randomUUID() };
          setBusy(true);
          setError(null);
          setSaved(null);
          void createPaymentConcern(orderId, {
            requestKey: request.current.key,
            message: value,
            acknowledgement: true,
          })
            .then(async (row) => {
              setSaved(row.id);
              setMessage("");
              setAck(false);
              request.current = null;
              await refresh();
            })
            .catch((e) => setError(describeError(e).message))
            .finally(() => setBusy(false));
        }}
      >
        <div className="flex items-baseline justify-between gap-2">
          <label className="block text-sm" htmlFor={`payment-concern-${orderId}`}>
            What happened with this order?
          </label>
          <span className="font-mono text-xs text-muted-foreground">
            {message.trim().length < 20 ? `${message.trim().length}/20 min` : `${message.length}/2,000`}
          </span>
        </div>
        <textarea
          id={`payment-concern-${orderId}`}
          className="field my-2 w-full"
          required
          minLength={20}
          maxLength={2000}
          value={message}
          disabled={busy}
          onChange={(e) => setMessage(e.target.value)}
        />
        <label className="my-3 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={ack} disabled={busy} onChange={(e) => setAck(e.target.checked)} />I
          understand this saves a concern for Valo; it does not open a bank dispute or complete a refund.
        </label>
        <button
          style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
          className="btn btn-secondary"
          disabled={busy || !ack || message.trim().length < 20}
        >
          {busy ? "Saving concern…" : "Save payment concern"}
        </button>
      </form>
      {saved && (
        <p className="mt-3 break-all text-sm" role="status">
          Concern saved. Your reference is {saved}. No provider dispute or refund was created.
        </p>
      )}
      {error && (
        <p className="mt-3 text-sm text-destructive" role="alert">
          {error} If the outcome is unclear, reload the history. Retrying these unchanged details uses the
          same request key.
        </p>
      )}
    </>
  );
  if (collapsible && !hasOpenContent) {
    return (
      <details className="mt-6 border-t pt-4" aria-label={`Payment concerns for ${orderReference}`}>
        <summary className="flex min-h-11 cursor-pointer items-center py-1 text-sm font-medium">
          Payment concerns and replies — report an issue with this order
        </summary>
        <div className="mt-2">{formBlock}</div>
      </details>
    );
  }
  return (
    <section className="mt-6 border-t pt-4" aria-label={`Payment concerns for ${orderReference}`}>
      <h3 className="font-semibold">Payment concerns and replies</h3>
      {formBlock}
    </section>
  );
}

function FinanceConcern({ row, refresh }: { row: PaymentConcern; refresh: () => Promise<unknown> }) {
  const [message, setMessage] = useState(""),
    [action, setAction] = useState<"reply" | "request_information" | "close">("reply");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | null>(null);
  useDisputeDirty(!!message || action !== "reply");
  return (
    <article className="rounded-xl border p-4 text-sm">
      <h4 className="break-all font-semibold">Concern {row.id}</h4>
      <p className="my-2 break-all">
        Order {row.orderReference} · {row.status.replaceAll("_", " ")}
      </p>
      <p className="whitespace-pre-wrap break-words">{row.message}</p>
      <details className="my-3">
        <summary className="cursor-pointer py-1">Customer concern history</summary>
        <p className="my-2 text-xs text-muted-foreground">
          Up to the latest 100 history entries are shown. Earlier entries remain saved.
        </p>
        <ol className="space-y-2">
          {row.history.map((item) => (
            <li key={item.id}>
              <p className="text-xs text-muted-foreground">
                {item.actorType} · {formatDateTime(item.createdAt)} · {item.action.replaceAll("_", " ")}
              </p>
              <p className="whitespace-pre-wrap break-words">{item.reason}</p>
            </li>
          ))}
        </ol>
      </details>
      {row.status !== "closed" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (busy || message.trim().length < 10) return;
            setBusy(true);
            setError(null);
            void actOnPaymentConcern(row.id, {
              expectedVersion: row.version,
              action,
              message: message.trim(),
            })
              .then(async () => {
                setMessage("");
                await refresh();
              })
              .catch((e) => setError(describeError(e).message))
              .finally(() => setBusy(false));
          }}
        >
          <label className="block" htmlFor={`finance-concern-action-${row.id}`}>
            Concern response
          </label>
          <select
            id={`finance-concern-action-${row.id}`}
            className="field my-2 w-full"
            disabled={busy}
            value={action}
            onChange={(e) => setAction(e.target.value as typeof action)}
          >
            <option value="reply">Reply</option>
            <option value="request_information">Request information</option>
            <option value="close">Close concern with a reply</option>
          </select>
          <label className="block" htmlFor={`finance-concern-message-${row.id}`}>
            Message visible to the customer
          </label>
          <textarea
            id={`finance-concern-message-${row.id}`}
            className="field my-2 w-full"
            required
            minLength={10}
            maxLength={1500}
            disabled={busy}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          <button
            style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
            className="btn btn-secondary"
            disabled={busy || message.trim().length < 10}
          >
            {busy ? "Saving response…" : "Save concern response"}
          </button>
        </form>
      )}
      {error && (
        <p className="mt-2 text-destructive" role="alert">
          {error} Reload the queue before repeating an uncertain response.
        </p>
      )}
    </article>
  );
}
export function FinancePaymentConcerns() {
  const qc = useQueryClient(),
    key = ["/api/admin/payment-concerns"] as const;
  const q = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => getFinancePaymentConcerns({ signal }),
    refetchOnWindowFocus: true,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  return (
    <section className="my-6 border-t pt-5" aria-labelledby="finance-payment-concerns">
      <h3 id="finance-payment-concerns" className="font-display text-xl">
        Customer payment concerns
      </h3>
      <p className="my-3 text-sm">
        These are service conversations with Valo, not bank disputes. Replies are saved in the customer’s
        concern history. No email or provider action is sent by this response form.
      </p>
      {q.isLoading ? (
        <p role="status">Loading customer concerns…</p>
      ) : q.isError ? (
        <div role="alert">
          <p>{describeError(q.error).message}</p>
          <button
            style={{ maxWidth: "100%", whiteSpace: "normal", overflowWrap: "anywhere" }}
            className="btn btn-secondary mt-2"
            onClick={() => void q.refetch()}
          >
            Reload customer concerns
          </button>
        </div>
      ) : (
        <>
          <p className="my-2 text-sm text-muted-foreground">{q.data?.notice}</p>
          {!q.data?.concerns.length ? (
            <p className="my-3 text-sm">No payment concerns in this queue.</p>
          ) : (
            <div className="space-y-3">
              {q.data.concerns.map((row) => (
                <FinanceConcern key={row.id} row={row} refresh={refresh} />
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
