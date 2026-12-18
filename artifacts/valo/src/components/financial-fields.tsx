import { useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { Copy, Plus, X } from "lucide-react";
import type { FinancialInput } from "@workspace/api-client-react";
import { financialBlocks, recordedBalance } from "@workspace/valo-core/money";
import { koboToNaira, nairaToKobo } from "@/lib/naira-text";
import { formatNaira } from "@/lib/format";
import { lineSubtotalKobo } from "@/lib/guided-money";
import { cn } from "@/lib/utils";

export const FINANCIAL_BLOCK_IDS = ["financial-items-v1", "financial-summary-v1"];

type LineText = {
  description: string;
  quantity: string;
  price: string;
  currency?: FinancialInput["lines"][number]["currency"];
};
type Text = {
  lines: LineText[];
  tax: string;
  taxLabel: string;
  discount: string;
  due: string;
  recorded: boolean;
  invoice: string;
  payments: { reference: string; amount: string }[];
  delivery: string;
  discountPercent: string;
  taxPercent: string;
  taxBase: string;
  disputed: string;
  duplicatesConfirmed: boolean;
  preserved: Partial<FinancialInput>;
};

const QTY = /^(0|[1-9][0-9]{0,6})(\.[0-9]{1,3})?$/;

function toText(v: FinancialInput): Text {
  const {
    kind: _kind,
    lines: _lines,
    taxAmountKobo: _tax,
    taxLabel: _label,
    discountKobo: _discount,
    amountDueKobo: _due,
    paymentRecord: _record,
    ...preserved
  } = v;
  return {
    lines: v.lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      price: koboToNaira(l.unitPriceKobo),
      ...(l.currency ? { currency: l.currency } : {}),
    })),
    tax: koboToNaira(v.taxAmountKobo),
    taxLabel: v.taxLabel,
    discount: koboToNaira(v.discountKobo),
    due: koboToNaira(v.amountDueKobo),
    recorded: !!v.paymentRecord,
    invoice: koboToNaira(v.paymentRecord?.invoiceAmountKobo ?? null),
    payments:
      v.paymentRecord?.payments.map((p) => ({ reference: p.reference, amount: koboToNaira(p.amountKobo) })) ??
      [],
    delivery: koboToNaira(v.deliveryKobo ?? null),
    discountPercent: v.discountPercent ?? "",
    taxPercent: v.taxPercent ?? "",
    taxBase: koboToNaira(v.taxBaseKobo ?? null),
    disputed: koboToNaira(v.disputedKobo ?? null),
    duplicatesConfirmed: v.paymentRecord?.duplicatesConfirmed ?? false,
    preserved,
  };
}

const money = (s: string) => {
  const trimmed = s.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/^(?:₦|ngn)\s*/i, "");
  return nairaToKobo(cleaned);
};
const financialMessage = (code: string) =>
  (
    ({
      DISCOUNT_EXCEEDS_SUBTOTAL: "The discount is larger than the subtotal.",
      CURRENCY_RECONCILIATION_REQUIRED: "Every item must be in naira. Valo does not invent an exchange rate.",
      UNEXPLAINED_TOTAL_MISMATCH:
        "The stated total differs from the items and adjustments. Reconcile them before continuing.",
      CONFLICTING_DISCOUNT_INPUTS:
        "The fixed and percentage discounts disagree. Correct one or clear the unused field.",
      CONFLICTING_TAX_INPUTS:
        "The fixed tax and percentage calculation disagree. Confirm the rate, base and amount.",
      USER_TAX_BASE_REQUIRED:
        "Enter the explicitly agreed taxable base; Valo does not select a tax rate or base.",
      DISPUTE_EXCEEDS_RECORDED_BALANCE:
        "The disputed portion is larger than the recorded outstanding balance.",
    }) as Record<string, string>
  )[code] ??
  "Review the amounts, percentages and payment references. Nothing has been applied or treated as verified payment.";

/** Parse typed text into a FinancialInput. Integer kobo via string conversion only. */
function parse(
  kind: FinancialInput["kind"],
  t: Text,
): { value: FinancialInput | null; errors: Record<string, string>; summary: string[][] | null } {
  const errors: Record<string, string> = {};
  const usesLines = kind === "invoice" || kind === "quotation" || kind === "business_proposal";
  const lines = usesLines
    ? t.lines.map((l, i) => {
        if (!l.description.trim()) errors["d" + i] = "Describe this line.";
        if (!QTY.test(l.quantity.trim()) || Number(l.quantity) <= 0)
          errors["q" + i] = "Positive number, up to 3 decimals.";
        const k = money(l.price);
        if (!k) errors["p" + i] = "Naira, up to 2 decimals.";
        return {
          description: l.description.trim().slice(0, 200),
          quantity: l.quantity.trim(),
          unitPriceKobo: k ?? "0",
          ...(l.currency ? { currency: l.currency } : {}),
        };
      })
    : [];
  const chk = (key: string, s: string) => {
    const k = money(s);
    if (s.trim() && !k) errors[key] = "Naira, up to 2 decimals.";
    return k;
  };
  const tax = usesLines ? chk("tax", t.tax) : null;
  const discount = usesLines ? chk("discount", t.discount) : null;
  let due =
    (kind === "payment_reminder" && !t.recorded) || (kind === "business_proposal" && t.lines.length === 0)
      ? chk("due", t.due)
      : null;
  let paymentRecord: FinancialInput["paymentRecord"];
  if (kind === "payment_reminder" && t.recorded) {
    const invoice = chk("invoice", t.invoice);
    if (invoice === null) errors.invoice = "Enter the original invoice amount in naira.";
    const payments = t.payments.map((p, i) => {
      const amount = chk("paid" + i, p.amount);
      if (amount === null) errors["paid" + i] = "Enter the amount you recorded.";
      if (!p.reference.trim()) errors["reference" + i] = "Enter a distinct payment reference.";
      return { reference: p.reference.trim(), amountKobo: amount ?? "0" };
    });
    if (!Object.keys(errors).length) {
      paymentRecord = {
        invoiceAmountKobo: invoice!,
        payments,
        ...(t.duplicatesConfirmed ? { duplicatesConfirmed: true } : {}),
      };
      try {
        due = recordedBalance(paymentRecord).amountDueKobo;
      } catch (e) {
        errors.form = financialMessage(e instanceof Error ? e.message : "");
      }
    }
  }
  if (Object.keys(errors).length) return { value: null, errors, summary: null };
  const preserved = { ...t.preserved };
  for (const key of ["deliveryKobo", "discountPercent", "taxPercent", "taxBaseKobo", "disputedKobo"] as const)
    delete preserved[key];
  const extras: Partial<FinancialInput> = {};
  for (const [key, fieldKey, value] of [
    ["deliveryKobo", "delivery", t.delivery],
    ["taxBaseKobo", "taxBase", t.taxBase],
    ["disputedKobo", "disputed", t.disputed],
  ] as const) {
    if (value.trim()) {
      const v = chk(fieldKey, value);
      if (v !== null) extras[key] = v;
    }
  }
  if (t.discountPercent.trim()) extras.discountPercent = t.discountPercent.trim();
  if (t.taxPercent.trim()) extras.taxPercent = t.taxPercent.trim();
  if (Object.keys(errors).length) return { value: null, errors, summary: null };
  const value: FinancialInput = {
    ...preserved,
    ...extras,
    kind,
    lines,
    taxAmountKobo: tax,
    taxLabel: usesLines ? t.taxLabel.trim().slice(0, 80) : "",
    discountKobo: discount,
    amountDueKobo: due,
    ...(paymentRecord ? { paymentRecord } : {}),
  };
  try {
    const blocks = financialBlocks(value);
    return {
      value,
      errors,
      summary: blocks.find((b) => b.id === "financial-summary-v1")?.rows.slice(1) ?? null,
    };
  } catch (e) {
    const msg = String((e as Error).message);
    errors.form = financialMessage(msg);
    return { value: null, errors, summary: null };
  }
}

export function emptyFinancial(kind: FinancialInput["kind"]): FinancialInput {
  return {
    kind,
    lines:
      kind === "invoice" || kind === "quotation"
        ? [{ description: "", quantity: "1", unitPriceKobo: "0" }]
        : [],
    taxAmountKobo: null,
    taxLabel: "",
    discountKobo: null,
    amountDueKobo: null,
  };
}

const finRowKeys = new WeakMap<object, number>();
let nextFinRowKey = 1;
function finKeyFor(row: object): number {
  let id = finRowKeys.get(row);
  if (!id) {
    id = nextFinRowKey++;
    finRowKeys.set(row, id);
  }
  return id;
}

/**
 * Typed financial editor. Emits a valid FinancialInput (or null with errors) on every change.
 * Remount with a new `key` to reset from a different source value.
 */
export function FinancialFields({
  value,
  idPrefix,
  forceShowErrors = false,
  onChange,
  onDirtyChange,
}: {
  value: FinancialInput;
  idPrefix: string;
  forceShowErrors?: boolean;
  onChange: (v: FinancialInput | null) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [t, setT] = useState<Text>(() => {
    const x = toText(value);
    if (
      (value.kind === "invoice" || value.kind === "quotation") &&
      x.lines.length &&
      value.lines.every((l) => l.unitPriceKobo === "0" && !l.description)
    )
      x.lines = x.lines.map((l) => ({ ...l, price: "" }));
    return x;
  });
  const [visited, setVisited] = useState<ReadonlySet<string>>(() => new Set());
  const markVisited = (k: string) => setVisited((prev) => (prev.has(k) ? prev : new Set(prev).add(k)));
  const [adjustmentsOpen, setAdjustmentsOpen] = useState(false);
  const originalText = useRef(JSON.stringify(t)),
    dirtyCallback = useRef(onDirtyChange);
  dirtyCallback.current = onDirtyChange;
  const textSignature = JSON.stringify(t);
  useEffect(() => {
    dirtyCallback.current?.(textSignature !== originalText.current);
  }, [textSignature]);
  const r = useMemo(() => parse(value.kind, t), [value.kind, t]);
  const cb = useRef(onChange);
  cb.current = onChange;
  const sig = JSON.stringify(r.value);
  useEffect(() => {
    cb.current(r.value);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed on the JSON of the parsed amounts and of the typed text, so onChange hears of a change in either, not of an equal new object
  }, [sig, textSignature]);

  const kind = value.kind;
  const usesLines = kind !== "payment_reminder";
  const showDue = kind === "payment_reminder" || (kind === "business_proposal" && t.lines.length === 0);
  const e = (k: string) => (forceShowErrors || visited.has(k) ? r.errors[k] : undefined);
  const hasAdjustmentError = Boolean(
    e("delivery") ||
    e("discountPercent") ||
    e("taxPercent") ||
    e("taxBase") ||
    e("disputed") ||
    (r.errors.form &&
      (t.delivery.trim() ||
        t.discountPercent.trim() ||
        t.taxPercent.trim() ||
        t.taxBase.trim() ||
        t.disputed.trim() ||
        t.recorded)),
  );
  useEffect(() => {
    if (hasAdjustmentError) setAdjustmentsOpen(true);
  }, [hasAdjustmentError]);
  const up = (patch: Partial<Text>) => {
    dirtyCallback.current?.(true);
    setT((o) => ({ ...o, ...patch }));
  };
  const upLine = (i: number, patch: Partial<LineText>) =>
    up({ lines: t.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) });

  const nairaEcho = (raw: string) => {
    const k = money(raw);
    return k ? `Reads as ${formatNaira(k)}` : null;
  };

  return (
    <div className="grid gap-5" data-testid={idPrefix + "-financial"}>
      {usesLines && (
        <div>
          <p className="label">
            Line items{" "}
            {kind === "business_proposal" && (
              <span className="font-normal text-muted-foreground">(optional)</span>
            )}
          </p>
          <ul className="grid gap-3">
            {t.lines.map((l, i) => {
              const priceKobo = money(l.price);
              const rowTotal = priceKobo ? lineSubtotalKobo(l.quantity, priceKobo) : null;
              return (
                <li
                  key={finKeyFor(l)}
                  className="grid gap-2 rounded-xl border border-border bg-sidebar/60 p-3 sm:grid-cols-[1fr_6rem_9.5rem_auto] sm:items-start"
                >
                  <Cell id={`${idPrefix}-desc-${i}`} label="Description" err={e("d" + i)}>
                    <input
                      id={`${idPrefix}-desc-${i}`}
                      className="field"
                      maxLength={200}
                      value={l.description}
                      aria-invalid={!!e("d" + i) || undefined}
                      aria-describedby={e("d" + i) ? `${idPrefix}-desc-${i}-error` : undefined}
                      onBlur={() => markVisited("d" + i)}
                      onChange={(ev) => upLine(i, { description: ev.target.value })}
                      data-testid={`input-${idPrefix}-desc-${i}`}
                    />
                  </Cell>
                  <Cell id={`${idPrefix}-qty-${i}`} label="Qty" err={e("q" + i)}>
                    <input
                      id={`${idPrefix}-qty-${i}`}
                      inputMode="decimal"
                      className="field tabular-nums"
                      value={l.quantity}
                      aria-invalid={!!e("q" + i) || undefined}
                      aria-describedby={e("q" + i) ? `${idPrefix}-qty-${i}-error` : undefined}
                      onBlur={() => markVisited("q" + i)}
                      onChange={(ev) => upLine(i, { quantity: ev.target.value })}
                      data-testid={`input-${idPrefix}-qty-${i}`}
                    />
                  </Cell>
                  <Cell
                    id={`${idPrefix}-price-${i}`}
                    label="Unit price (₦)"
                    err={e("p" + i)}
                    hint={nairaEcho(l.price)}
                  >
                    <NairaInput
                      id={`${idPrefix}-price-${i}`}
                      value={l.price}
                      placeholder="0.00"
                      aria-invalid={!!e("p" + i) || undefined}
                      aria-describedby={e("p" + i) ? `${idPrefix}-price-${i}-error` : undefined}
                      onBlur={() => markVisited("p" + i)}
                      onChange={(ev) => upLine(i, { price: ev.target.value })}
                      data-testid={`input-${idPrefix}-price-${i}`}
                    />
                  </Cell>
                  <div className="flex items-center gap-1.5 sm:mt-6">
                    <button
                      type="button"
                      aria-label={"Duplicate line " + (i + 1)}
                      title="Duplicate line"
                      className="btn btn-ghost btn-sm min-h-11 min-w-11 !px-2.5 sm:min-h-9 sm:min-w-9"
                      disabled={t.lines.length >= 40}
                      onClick={() =>
                        up({
                          lines: [...t.lines.slice(0, i + 1), { ...l }, ...t.lines.slice(i + 1)],
                        })
                      }
                      data-testid={`button-${idPrefix}-duplicate-line-${i}`}
                    >
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label={"Remove line " + (i + 1)}
                      className="btn btn-ghost btn-sm min-h-11 min-w-11 !px-2.5 sm:min-h-9 sm:min-w-9"
                      disabled={kind !== "business_proposal" && t.lines.length === 1}
                      onClick={() => up({ lines: t.lines.filter((_, j) => j !== i) })}
                      data-testid={`button-${idPrefix}-remove-line-${i}`}
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  {rowTotal && (
                    <p className="text-xs font-medium tabular-nums text-muted-foreground sm:col-span-4">
                      Line total: {formatNaira(rowTotal)}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
          {t.lines.length < 40 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm mt-3"
              onClick={() => {
                const nextIndex = t.lines.length;
                up({ lines: [...t.lines, { description: "", quantity: "1", price: "" }] });
                requestAnimationFrame(() =>
                  document.getElementById(`${idPrefix}-desc-${nextIndex}`)?.focus(),
                );
              }}
              data-testid={`button-${idPrefix}-add-line`}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add line
            </button>
          )}
        </div>
      )}
      {usesLines && t.lines.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Cell
            id={`${idPrefix}-discount`}
            label="Discount (₦, optional)"
            err={e("discount")}
            hint={nairaEcho(t.discount)}
          >
            <NairaInput
              id={`${idPrefix}-discount`}
              value={t.discount}
              aria-invalid={!!e("discount") || undefined}
              aria-describedby={e("discount") ? `${idPrefix}-discount-error` : undefined}
              onBlur={() => markVisited("discount")}
              onChange={(ev) => up({ discount: ev.target.value })}
              data-testid={`input-${idPrefix}-discount`}
            />
          </Cell>
          <Cell id={`${idPrefix}-taxlabel`} label="Additional amount label">
            <input
              id={`${idPrefix}-taxlabel`}
              className="field"
              maxLength={80}
              value={t.taxLabel}
              placeholder="e.g. VAT as I calculated it"
              onChange={(ev) => up({ taxLabel: ev.target.value })}
              data-testid={`input-${idPrefix}-taxlabel`}
            />
          </Cell>
          <Cell id={`${idPrefix}-tax`} label="Amount (₦, optional)" err={e("tax")} hint={nairaEcho(t.tax)}>
            <NairaInput
              id={`${idPrefix}-tax`}
              value={t.tax}
              aria-invalid={!!e("tax") || undefined}
              aria-describedby={e("tax") ? `${idPrefix}-tax-error` : undefined}
              onBlur={() => markVisited("tax")}
              onChange={(ev) => up({ tax: ev.target.value })}
              data-testid={`input-${idPrefix}-tax`}
            />
          </Cell>
          <p className="hint !mt-0 sm:col-span-3">
            Valo does not work out tax rates or whether tax applies. Enter only an amount you have determined
            yourself.
          </p>
        </div>
      )}
      {kind === "payment_reminder" && (
        <fieldset className="grid min-w-0 gap-3 rounded-xl border border-border p-4">
          <legend className="px-1 text-sm font-medium">Your payment records</legend>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0 accent-primary"
              checked={t.recorded}
              onChange={(ev) =>
                up({
                  recorded: ev.target.checked,
                  due: r.value?.amountDueKobo ? koboToNaira(r.value.amountDueKobo) : t.due,
                })
              }
              data-testid={`input-${idPrefix}-recorded-balance`}
            />
            Calculate the balance from the original invoice and payments I recorded
          </label>
          <p className="hint">
            Valo does not verify these payments or authorise a refund. Use a separate reference for each
            payment.
          </p>
          {t.recorded && (
            <>
              <Cell
                id={`${idPrefix}-invoice-amount`}
                label="Original invoice amount (₦)"
                err={e("invoice")}
                hint={nairaEcho(t.invoice)}
              >
                <input
                  id={`${idPrefix}-invoice-amount`}
                  inputMode="decimal"
                  className="field tabular-nums"
                  value={t.invoice}
                  aria-invalid={!!e("invoice")}
                  aria-describedby={e("invoice") ? `${idPrefix}-invoice-amount-error` : undefined}
                  onBlur={() => markVisited("invoice")}
                  onChange={(ev) => up({ invoice: ev.target.value })}
                  data-testid={`input-${idPrefix}-invoice-amount`}
                />
              </Cell>
              {t.payments.map((p, i) => (
                <fieldset key={finKeyFor(p)} className="grid min-w-0 gap-2 border-t border-border pt-3">
                  <legend className="text-sm">Payment record {i + 1}</legend>
                  <Cell
                    id={`${idPrefix}-payment-reference-${i}`}
                    label={`Payment reference ${i + 1}`}
                    err={e("reference" + i)}
                  >
                    <input
                      id={`${idPrefix}-payment-reference-${i}`}
                      className="field"
                      maxLength={80}
                      value={p.reference}
                      aria-invalid={!!e("reference" + i)}
                      aria-describedby={
                        e("reference" + i) ? `${idPrefix}-payment-reference-${i}-error` : undefined
                      }
                      onBlur={() => markVisited("reference" + i)}
                      onChange={(ev) =>
                        up({
                          payments: t.payments.map((v, j) =>
                            i === j ? { ...v, reference: ev.target.value } : v,
                          ),
                        })
                      }
                      data-testid={`input-${idPrefix}-payment-reference-${i}`}
                    />
                  </Cell>
                  <Cell
                    id={`${idPrefix}-payment-amount-${i}`}
                    label={`Recorded amount ${i + 1} (₦)`}
                    err={e("paid" + i)}
                    hint={nairaEcho(p.amount)}
                  >
                    <input
                      id={`${idPrefix}-payment-amount-${i}`}
                      className="field tabular-nums"
                      inputMode="decimal"
                      value={p.amount}
                      aria-invalid={!!e("paid" + i)}
                      aria-describedby={e("paid" + i) ? `${idPrefix}-payment-amount-${i}-error` : undefined}
                      onBlur={() => markVisited("paid" + i)}
                      onChange={(ev) =>
                        up({
                          payments: t.payments.map((v, j) =>
                            i === j ? { ...v, amount: ev.target.value } : v,
                          ),
                        })
                      }
                      data-testid={`input-${idPrefix}-payment-amount-${i}`}
                    />
                  </Cell>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm justify-self-start"
                    aria-label={`Remove payment record ${i + 1}`}
                    onClick={() => up({ payments: t.payments.filter((_, j) => j !== i) })}
                  >
                    Remove payment record
                  </button>
                </fieldset>
              ))}
              {t.payments.length < 40 && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm justify-self-start"
                  onClick={() => up({ payments: [...t.payments, { reference: "", amount: "" }] })}
                  data-testid={`button-${idPrefix}-add-payment`}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add recorded payment
                </button>
              )}
            </>
          )}
        </fieldset>
      )}
      {showDue && !(kind === "payment_reminder" && t.recorded) && (
        <Cell
          id={`${idPrefix}-due`}
          label={
            kind === "payment_reminder" ? "Amount you recorded as due (₦)" : "Proposed budget (₦, optional)"
          }
          err={e("due")}
          hint={nairaEcho(t.due)}
        >
          <NairaInput
            className="relative sm:max-w-xs"
            id={`${idPrefix}-due`}
            value={t.due}
            aria-invalid={!!e("due") || undefined}
            aria-describedby={e("due") ? `${idPrefix}-due-error` : undefined}
            onBlur={() => markVisited("due")}
            onChange={(ev) => up({ due: ev.target.value })}
            data-testid={`input-${idPrefix}-due`}
          />
        </Cell>
      )}
      <details
        className="rounded-xl border border-border p-3"
        open={adjustmentsOpen}
        onToggle={(ev) => setAdjustmentsOpen(ev.currentTarget.open)}
      >
        <summary className="min-h-10 cursor-pointer py-1.5 font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          Agreed adjustments and reconciliation
        </summary>
        <p className="mt-2 text-sm text-muted-foreground">
          Use only agreed figures. Percentages do not determine applicable tax. Optional items remain separate
          unless selected.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(usesLines
            ? [
                ["delivery", "Agreed delivery (₦)"],
                ["discountPercent", "Agreed discount (%)"],
                ["taxPercent", "User-specified tax (%)"],
                ["taxBase", "User-specified taxable base (₦)"],
              ]
            : [["disputed", "Disputed portion (₦)"]]
          ).map(([key, label]) => (
            <Cell key={key} id={`${idPrefix}-${key}`} label={label!} err={e(key!)}>
              <input
                id={`${idPrefix}-${key}`}
                className="field tabular-nums"
                inputMode="decimal"
                value={t[key as "delivery" | "discountPercent" | "taxPercent" | "taxBase" | "disputed"]}
                aria-invalid={!!e(key!) || undefined}
                aria-describedby={e(key!) ? `${idPrefix}-${key}-error` : undefined}
                onBlur={() => markVisited(key!)}
                onChange={(ev) => up({ [key!]: ev.target.value })}
              />
            </Cell>
          ))}
        </div>
        {kind === "payment_reminder" && (
          <label className="mt-3 flex min-h-11 items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0"
              checked={t.duplicatesConfirmed}
              onChange={(ev) => up({ duplicatesConfirmed: ev.target.checked })}
            />
            I confirmed identical repeated references and amounts are copies of the same payment, not separate
            payments.
          </label>
        )}
        {t.preserved.optionalLines?.map((line, i) => (
          <label key={i} className="mt-3 flex min-h-11 items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0"
              checked={line.selected}
              onChange={(ev) =>
                up({
                  preserved: {
                    ...t.preserved,
                    optionalLines: t.preserved.optionalLines!.map((x, n) =>
                      n === i ? { ...x, selected: ev.target.checked } : x,
                    ),
                  },
                })
              }
            />
            Include optional item: {line.description}
          </label>
        ))}
      </details>
      {r.errors.form && (
        <p
          role="alert"
          className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
          data-testid={idPrefix + "-financial-error"}
        >
          {r.errors.form}
        </p>
      )}
      {r.value?.paymentRecord && r.value.amountDueKobo === "0" && (
        <p role="status" className="text-sm">
          These records show no positive amount due. Reconcile them before sending an enquiry; no refund is
          authorised.
        </p>
      )}
      {r.summary && r.summary.length > 0 && (
        <dl
          className="grid gap-1 rounded-xl border border-border p-4 text-sm"
          aria-live="polite"
          data-testid={`text-${idPrefix}-summary`}
        >
          {r.summary.map(([k, v], i) => (
            <div
              key={i}
              className={cn(
                "flex justify-between gap-4",
                i === r.summary!.length - 1 && "border-t border-border pt-2 font-medium",
              )}
            >
              <dt className="min-w-0 text-muted-foreground [overflow-wrap:anywhere]">{k}</dt>
              <dd className="min-w-0 text-right font-mono tabular-nums [overflow-wrap:anywhere]">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {!r.value && Object.keys(r.errors).length > 0 && !forceShowErrors && visited.size === 0 && (
        <p className="hint">Complete the amounts above.</p>
      )}
    </div>
  );
}

function Cell({
  id,
  label,
  err,
  hint,
  children,
}: {
  id: string;
  label: string;
  err?: string | undefined;
  hint?: string | null | undefined;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label className="label !text-xs" htmlFor={id}>
        {label}
      </label>
      {children}
      {!err && hint && <p className="hint tabular-nums">{hint}</p>}
      {err && (
        <p id={id + "-error"} className="hint !text-destructive">
          {err}
        </p>
      )}
    </div>
  );
}

/**
 * The box for an amount typed in naira, with the naira sign before it. `className` is its wrapper's,
 * and everything else goes to the input as given.
 */
function NairaInput({
  className = "relative",
  id,
  ...input
}: Omit<ComponentPropsWithoutRef<"input">, "className"> & {
  className?: string;
  id: string;
  "data-testid": string;
}) {
  return (
    <div className={className}>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-3 grid place-items-center text-sm text-muted-foreground"
      >
        ₦
      </span>
      <input id={id} inputMode="decimal" className="field pl-7 tabular-nums" {...input} />
    </div>
  );
}
