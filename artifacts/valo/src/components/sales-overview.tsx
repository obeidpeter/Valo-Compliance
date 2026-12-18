import { Link } from "wouter";
import {
  getGetSalesSummaryQueryKey,
  useGetSalesSummary,
  type SalesSummary,
  type BusinessDocument,
  type WorkspaceTask,
} from "@workspace/api-client-react";
import { ErrorState, Skel } from "@/components/states";
import { formatNaira, formatDay } from "@/lib/format";
import { live } from "@/lib/query-options";

export function SalesTotals({ numbers }: { numbers: SalesSummary }) {
  const label = formatDay(numbers.month + "-01").slice(2);
  const expensesKobo = numbers.expensesKobo ? BigInt(numbers.expensesKobo) : 0n;
  const taxKobo = numbers.taxCollectedKobo ? BigInt(numbers.taxCollectedKobo) : 0n;
  const whtKobo = numbers.whtWithheldKobo ? BigInt(numbers.whtWithheldKobo) : 0n;
  const showExtended = expensesKobo > 0n || taxKobo > 0n || whtKobo > 0n;
  return (
    <div>
      <dl className="grid min-w-0 grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4" data-testid="sales-totals">
        {[
          ["Outstanding", numbers.outstandingKobo, numbers.unpaid + " unpaid"],
          ["Overdue", numbers.overdueKobo, numbers.overdue + " past due"],
          ["Invoiced", numbers.invoicedKobo, label],
          ["Received", numbers.receivedKobo, label],
        ].map(([title, amount, caption]) => (
          <div key={title} className="min-w-0">
            <dt className="text-sm font-medium">{title}</dt>
            <dd className="font-display mt-1 text-2xl tabular-nums text-primary [overflow-wrap:anywhere] sm:text-3xl">
              {formatNaira(amount!)}
            </dd>
            <dd className="mt-1 text-xs text-muted-foreground">{caption}</dd>
          </div>
        ))}
      </dl>
      {showExtended && (
        <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground tabular-nums">
          {expensesKobo > 0n && (
            <span>
              Expenses ({label}): <strong className="text-foreground">{formatNaira(expensesKobo)}</strong>
              {numbers.expenseCount ? ` (${numbers.expenseCount})` : ""}
            </span>
          )}
          {taxKobo > 0n && (
            <span>
              Tax recorded ({label}): <strong className="text-foreground">{formatNaira(taxKobo)}</strong>
            </span>
          )}
          {whtKobo > 0n && (
            <span>
              WHT withheld ({label}): <strong className="text-foreground">{formatNaira(whtKobo)}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export function SalesOverview({
  active,
  recent,
  deadline,
}: {
  active: boolean;
  recent: BusinessDocument | undefined;
  deadline: WorkspaceTask | undefined;
}) {
  const summary = useGetSalesSummary({
    query: { enabled: active, queryKey: getGetSalesSummaryQueryKey(), ...live },
  });
  return (
    <section
      className="mt-6 rounded-md border border-border bg-card px-4 py-5 sm:p-6"
      aria-label="Business overview"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl">
            {active ? "Your sales at a glance" : "Keep track of sales"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {active
              ? "From your own records. No bank connection."
              : "Save a customer, turn a quote into an invoice and record payments."}
          </p>
        </div>
        <Link className="btn btn-ghost" data-testid="home-sales" href="/workspace/sales">
          Sales and contacts →
        </Link>
      </div>
      {active && (
        <div className="mt-5">
          {summary.isError ? (
            <ErrorState
              error={summary.error}
              title="Sales totals unavailable"
              onRetry={() => void summary.refetch()}
            />
          ) : summary.data ? (
            <SalesTotals numbers={summary.data} />
          ) : (
            <div
              className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4"
              role="status"
              aria-label="Loading sales totals"
            >
              {[0, 1, 2, 3].map((i) => (
                <Skel key={i} className="h-16" />
              ))}
            </div>
          )}
        </div>
      )}
      {(recent || deadline || !!summary.data?.unpaid) && (
        <div className="mt-5 grid gap-3 border-t border-border pt-4 text-sm sm:grid-cols-3">
          {recent && (
            <Link
              href={"/workspace/documents/" + recent.id}
              className="flex min-h-11 min-w-0 flex-col justify-center"
              data-testid="resume-latest"
            >
              <span className="block text-muted-foreground">Continue where you left off</span>
              <span className="block truncate font-medium text-primary underline">{recent.title}</span>
            </Link>
          )}
          {deadline?.dueDate && (
            <Link href="/workspace/tasks" className="flex min-h-11 min-w-0 flex-col justify-center">
              <span className="block text-muted-foreground">
                Confirmed date · {formatDay(deadline.dueDate)}
              </span>
              <span className="block truncate font-medium text-primary underline">{deadline.title}</span>
            </Link>
          )}
          {!!summary.data?.unpaid && (
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary underline"
              href="/workspace/sales?view=outstanding"
            >
              Review unpaid invoices →
            </Link>
          )}
        </div>
      )}
    </section>
  );
}
