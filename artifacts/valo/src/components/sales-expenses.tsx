import { useMemo, useState } from "react";
import type { BusinessExpense, SalesBook } from "@workspace/api-client-react";
import { formatDay, formatNaira, lagosToday } from "@/lib/format";
import { useToast } from "@/hooks/use-toast";
import { downloadCsv, EXPENSE_CATEGORY_LABELS, expensesToCsv } from "@/lib/sales-csv";
import type { EditSales } from "./sales-records";

const pageSize = 12;

export function SalesExpenses({ book, edit }: { book: SalesBook; edit: EditSales }) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [showVoided, setShowVoided] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const today = lagosToday();
  const expenses = useMemo(() => book.expenses ?? [], [book.expenses]);
  const q = search.trim().toLowerCase();

  const rows = useMemo(() => {
    return expenses
      .filter((e) => {
        if (!showVoided && e.voidReason) return false;
        if (category !== "all" && e.category !== category) return false;
        if (!q) return true;
        return [e.reference, e.vendorName, EXPENSE_CATEGORY_LABELS[e.category], e.note ?? ""].some((v) =>
          v.toLowerCase().includes(q),
        );
      })
      .sort((a, b) => b.date.localeCompare(a.date) || b.reference.localeCompare(a.reference));
  }, [category, expenses, q, showVoided]);

  const activeTotal = useMemo(
    () => rows.reduce((sum, e) => (e.voidReason ? sum : sum + BigInt(e.totalKobo)), 0n),
    [rows],
  );

  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  const start = Math.min(pageIndex, lastPage) * pageSize;
  const end = Math.min(start + pageSize, rows.length);
  const visible = rows.slice(start, end);

  return (
    <div className="mt-5 min-w-0">
      <div className="no-print flex flex-wrap items-end justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-[1fr_13rem]">
          <label className="min-w-0">
            <span className="label">Search expenses</span>
            <input
              type="search"
              className="field"
              placeholder="Supplier, reference or note"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPageIndex(0);
              }}
            />
          </label>
          <label className="min-w-0">
            <span className="label">Category</span>
            <select
              className="field"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setPageIndex(0);
              }}
            >
              <option value="all">All categories</option>
              {(Object.keys(EXPENSE_CATEGORY_LABELS) as BusinessExpense["category"][]).map((key) => (
                <option key={key} value={key}>
                  {EXPENSE_CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showVoided}
              onChange={(e) => {
                setShowVoided(e.target.checked);
                setPageIndex(0);
              }}
            />
            Show voided
          </label>
          {expenses.length > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm min-h-11"
              onClick={() => {
                downloadCsv(`valo-expenses-${today}.csv`, expensesToCsv(expenses));
                toast({ title: "Expenses CSV downloaded" });
              }}
            >
              Export CSV
            </button>
          )}
          <button type="button" className="btn btn-primary min-h-11" onClick={() => edit("add_expense")}>
            Record expense
          </button>
        </div>
      </div>

      {rows.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-card px-4 py-3 text-sm">
          <span className="text-muted-foreground">
            {rows.filter((e) => !e.voidReason).length} active{" "}
            {rows.filter((e) => !e.voidReason).length === 1 ? "expense" : "expenses"} in view
          </span>
          <strong className="tabular-nums">Total {formatNaira(activeTotal)}</strong>
        </div>
      )}

      {!expenses.length ? (
        <div className="mt-5 rounded-md border border-dashed border-border px-5 py-7">
          <h2 className="font-display text-2xl">Track your business expenses</h2>
          <p className="mt-2 max-w-xl text-muted-foreground">
            Record supplier bills, stock purchases, rent, transport and utility costs alongside your sales so
            you can export clean records at month-end.
          </p>
          <button type="button" className="btn btn-ghost mt-4" onClick={() => edit("add_expense")}>
            Record your first expense
          </button>
        </div>
      ) : !rows.length ? (
        <div className="surface mt-4 p-5 text-sm text-muted-foreground" role="status">
          <p>No expenses match this view.</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm mt-3"
            onClick={() => {
              setSearch("");
              setCategory("all");
              setShowVoided(false);
              setPageIndex(0);
            }}
          >
            Show all expenses
          </button>
        </div>
      ) : null}

      {lastPage > 0 && (
        <nav className="no-print my-4 flex flex-wrap items-center gap-2 text-sm" aria-label="Expense pages">
          <p className="mr-auto" role="status">
            {start + 1}–{end} of {rows.length}
          </p>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={!start}
            onClick={() => setPageIndex(start / pageSize - 1)}
          >
            Previous
          </button>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            disabled={end === rows.length}
            onClick={() => setPageIndex(start / pageSize + 1)}
          >
            Next
          </button>
        </nav>
      )}

      {visible.length > 0 && (
        <ul className="mt-4 divide-y divide-border rounded-md border border-border bg-card">
          {visible.map((e) => (
            <li
              key={e.id}
              className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 [overflow-wrap:anywhere]"
            >
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">
                  {formatDay(e.date)} · {e.reference} · {EXPENSE_CATEGORY_LABELS[e.category]}
                </p>
                <p className="font-display mt-1 text-xl">{e.vendorName}</p>
                {e.note && <p className="mt-1 text-sm text-muted-foreground">{e.note}</p>}
                {e.taxAmountKobo && BigInt(e.taxAmountKobo) > 0n && (
                  <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                    Net {formatNaira(e.amountKobo)} + Tax {formatNaira(e.taxAmountKobo)}
                  </p>
                )}
                {e.voidReason && (
                  <p className="mt-1 text-xs font-medium text-destructive">Voided · {e.voidReason}</p>
                )}
              </div>
              <div className="flex flex-col items-end gap-2">
                <span
                  className={
                    e.voidReason
                      ? "font-medium tabular-nums text-muted-foreground line-through"
                      : "font-medium tabular-nums"
                  }
                >
                  {formatNaira(e.totalKobo)}
                </span>
                {!e.voidReason && (
                  <button
                    type="button"
                    className="no-print btn btn-ghost btn-sm"
                    onClick={() => edit("void_expense", e.id)}
                  >
                    Void expense
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
