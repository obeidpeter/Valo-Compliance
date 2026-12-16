import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type { SalesBook, SalesChange, BusinessLine } from "@workspace/api-client-react";
import { lineTotal } from "@workspace/valo-core/money";
import { paymentTotals, saleBalance } from "@workspace/valo-core/sales";
import { formatNaira, lagosToday } from "@/lib/format";
import { nairaToKobo, koboToNaira } from "@/lib/checker";

export type SalesEdit = {
  operation: SalesChange["operation"];
  id?: string;
  resume?: "new_quote" | "new_invoice";
  defaultCustomerId?: string;
  revision: number;
};
export const verbs: Record<SalesChange["operation"], string> = {
  new_quote: "Save quotation",
  new_invoice: "Save invoice",
  invoice_quote: "Create invoice",
  save_contact: "Save contact",
  save_item: "Save item",
  archive: "Archive",
  restore: "Restore",
  accept: "Mark accepted",
  decline: "Mark declined",
  mark_sent: "Mark as sent",
  payment: "Record payment",
  reverse: "Reverse entry",
  void_sale: "Void record",
  stationery: "Save letterhead",
  link_document: "Link draft",
};

function price(input: string) {
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?$/.test(input.trim())) return null;
  const amount = nairaToKobo(input);
  return amount && amount.length <= 18 ? amount : null;
}
type Line = { key: number; description: string; quantity: string; price: string; itemId: string };
function blank(key: number): Line {
  return { key, description: "", quantity: "1", price: "", itemId: "" };
}
function collect(lines: Line[]) {
  const entries: BusinessLine[] = [];
  let total = 0n;
  for (const l of lines) {
    const unitPriceKobo = price(l.price);
    if (!unitPriceKobo || !l.description.trim()) return null;
    try {
      total += lineTotal(l.quantity.trim(), unitPriceKobo);
    } catch {
      return null;
    }
    entries.push({
      description: l.description.trim(),
      quantity: l.quantity.trim(),
      unitPriceKobo,
      ...(l.itemId ? { itemId: l.itemId } : {}),
    });
  }
  return { total, entries };
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block min-w-0">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export function SalesForm({
  book,
  edit,
  busy,
  stale = false,
  submit,
  cancel,
  changed,
  onAddCustomer,
}: {
  book: SalesBook;
  edit: SalesEdit;
  busy: boolean;
  stale?: boolean;
  submit: (change: SalesChange) => void;
  cancel: () => void;
  changed: () => void;
  onAddCustomer?: (() => void) | undefined;
}) {
  const today = lagosToday();
  const { operation: op, id } = edit;
  const sale = book.sales.find((s) => s.id === id);
  const newSale = op === "new_invoice" || op === "new_quote";
  const [lines, setLines] = useState<Line[]>(() =>
    newSale && sale && sale.lines.length > 0
      ? sale.lines.map((l, idx) => ({
          key: idx + 1,
          description: l.description,
          quantity: l.quantity,
          price: koboToNaira(l.unitPriceKobo),
          itemId: l.itemId ?? "",
        }))
      : [blank(1)],
  );
  const [issueDate, setIssueDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const descriptionRefs = useRef(new Map<number, HTMLInputElement | null>());
  const contact = book.contacts.find((c) => c.id === id);
  const item = book.items.find((x) => x.id === id);
  const payment = book.payments.find((p) => p.id === id);
  const state = sale && saleBalance(sale, paymentTotals(book.payments), today);
  const customers = book.contacts
    .filter((c) => c.contactType !== "supplier" && !c.archived)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const stock = book.items
    .filter((i) => !i.archived)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const values = collect(lines);
  const title =
    op === "new_quote"
      ? sale
        ? "Repeat quotation"
        : "New quotation"
      : op === "new_invoice"
        ? sale
          ? "Repeat invoice"
          : "New invoice"
        : op === "save_item"
          ? id
            ? "Edit item"
            : "New product or service"
          : op === "save_contact"
            ? id
              ? "Edit contact"
              : edit.resume
                ? "New customer"
                : "New customer or supplier"
            : verbs[op];
  function fail(message: string) {
    setError(message);
    requestAnimationFrame(() => errorRef.current?.focus({ preventScroll: true }));
  }
  function update(key: number, values: Partial<Line>) {
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...values } : l)));
  }
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (stale) return;
    const form = new FormData(e.currentTarget);
    const field = (key: string) => String(form.get(key) ?? "").trim();
    const change: SalesChange = { operation: op, expectedRevision: edit.revision, ...(id ? { id } : {}) };
    if (op === "save_contact") {
      const type = field("contactType");
      if (type !== "customer" && type !== "supplier" && type !== "both") return;
      change.name = field("name");
      change.address = field("address");
      change.contact = field("contact");
      change.contactType = type;
    } else if (op === "save_item") {
      change.name = field("name");
      change.itemType = field("itemType") === "product" ? "product" : "service";
      const cost = price(field("price"));
      if (!cost) return fail("Enter a price in naira, using at most two decimal places.");
      change.unitPriceKobo = cost;
    } else if (newSale || op === "invoice_quote") {
      change.issueDate = field("issueDate");
      const due = field("dueDate");
      if (due && change.issueDate && due < change.issueDate)
        return fail("Choose a due date on or after the issue date.");
      if (due) change.dueDate = due;
      if (field("reference")) change.reference = field("reference");
      if (newSale) {
        if (!values || values.total <= 0n)
          return fail(
            "Add a description, positive quantity and naira price for each line. The total must be above zero.",
          );
        change.contactId = field("customer");
        change.lines = values.entries;
      }
    } else if (op === "payment") {
      const value = price(amount);
      if (!value || !state || BigInt(value) <= 0n || BigInt(value) > state.balance)
        return fail("Enter a positive amount up to the outstanding balance.");
      change.amountKobo = value;
      change.reference = field("reference");
      change.paidOn = field("paidOn");
    } else if (op === "void_sale" || op === "reverse") change.reason = field("reason");
    setError("");
    submit(change);
  }
  return (
    <form
      onSubmit={send}
      onChange={changed}
      className="surface mt-5 rounded-md p-4 sm:p-6"
      data-testid="sales-form"
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-5">
        <legend className="mb-4">
          <h2 className="font-display text-3xl">{title}</h2>
        </legend>
        {sale && (
          <p className="text-sm [overflow-wrap:anywhere]">
            {sale.customer} · {sale.reference} · {formatNaira(sale.totalKobo)}
          </p>
        )}
        {payment && (
          <p>
            {payment.receipt} · {formatNaira(payment.amountKobo)}
          </p>
        )}
        {op === "save_contact" && (
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label="Name">
              <input className="field" name="name" required maxLength={160} defaultValue={contact?.name} />
            </Field>
            <Field label="Relationship">
              <select className="field" name="contactType" defaultValue={contact?.contactType ?? "customer"}>
                <option value="customer">Customer</option>
                {!edit.resume && <option value="supplier">Supplier</option>}
                <option value="both">Customer and supplier</option>
              </select>
            </Field>
            <Field label="Phone or email (optional)">
              <input className="field" name="contact" maxLength={160} defaultValue={contact?.contact} />
            </Field>
            <Field label="Address (optional)">
              <input className="field" name="address" maxLength={300} defaultValue={contact?.address} />
            </Field>
            <p className="text-sm text-muted-foreground sm:col-span-2">
              Save only information you have permission to use. Changing a contact leaves earlier sales as
              recorded.
            </p>
          </div>
        )}
        {op === "save_item" && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Item name">
              <input className="field" name="name" maxLength={160} required defaultValue={item?.name} />
            </Field>
            <Field label="Type">
              <select className="field" name="itemType" defaultValue={item?.itemType ?? "product"}>
                <option value="product">Product</option>
                <option value="service">Service</option>
              </select>
            </Field>
            <Field label="Unit price (₦)">
              <input
                className="field"
                name="price"
                inputMode="decimal"
                maxLength={26}
                required
                aria-invalid={Boolean(error)}
                defaultValue={koboToNaira(item?.unitPriceKobo)}
              />
            </Field>
          </div>
        )}
        {newSale && (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="label !mb-0" htmlFor="sales-customer-select">
                Customer
              </label>
              {onAddCustomer && (
                <button
                  type="button"
                  className="text-xs font-medium text-primary underline underline-offset-4"
                  onClick={onAddCustomer}
                  data-testid="button-sales-inline-add-customer"
                >
                  + Add new customer
                </button>
              )}
            </div>
            <select
              id="sales-customer-select"
              className="field"
              name="customer"
              defaultValue={
                edit.defaultCustomerId ??
                (sale && customers.some((c) => c.id === sale.contactId)
                  ? sale.contactId
                  : customers.length === 1
                    ? customers[0]?.id
                    : "")
              }
              required
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.contact ? " · " + c.contact : ""}
                </option>
              ))}
            </select>
          </div>
        )}
        {(newSale || op === "invoice_quote") && (
          <div className="grid min-w-0 gap-4 sm:grid-cols-3">
            <Field label="Reference (optional)">
              <input className="field" name="reference" placeholder="Number automatically" maxLength={80} />
            </Field>
            <Field label="Issue date">
              <input
                type="date"
                className="field"
                required
                name="issueDate"
                value={issueDate}
                min={op === "invoice_quote" ? sale?.issueDate : undefined}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </Field>
            <Field label={op === "new_quote" ? "Valid until (optional)" : "Due date (optional)"}>
              <input type="date" className="field" name="dueDate" min={issueDate || undefined} />
            </Field>
            {issueDate > today && (
              <p className="text-xs text-muted-foreground sm:col-span-3">
                Future issue date selected. Sent invoices count in the month of their issue date.
              </p>
            )}
          </div>
        )}
        {newSale && (
          <>
            {lines.map((line, i) => {
              const unitKobo = price(line.price);
              let rowSub: bigint | null = null;
              if (unitKobo && line.quantity.trim()) {
                try {
                  rowSub = lineTotal(line.quantity.trim(), unitKobo);
                } catch {
                  rowSub = null;
                }
              }
              return (
                <div
                  key={line.key}
                  className="min-w-0 rounded-md border border-border bg-background p-3 sm:p-4"
                >
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="eyebrow">Item {i + 1}</p>
                      {rowSub !== null && (
                        <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-medium tabular-nums text-accent-foreground">
                          Line total: {formatNaira(rowSub)}
                        </span>
                      )}
                    </div>
                    {stock.length > 0 && (
                      <select
                        className="field min-w-0 max-w-full sm:max-w-xs"
                        aria-label={"Saved item " + (i + 1)}
                        value={line.itemId}
                        onChange={(e) => {
                          const s = stock.find((v) => v.id === e.target.value);
                          update(
                            line.key,
                            s
                              ? { itemId: s.id, description: s.name, price: koboToNaira(s.unitPriceKobo) }
                              : { itemId: "" },
                          );
                        }}
                      >
                        <option value="">Enter details or use a saved item</option>
                        {stock.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {formatNaira(s.unitPriceKobo)}
                          </option>
                        ))}
                      </select>
                    )}
                    {lines.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={"Remove item " + (i + 1)}
                        onClick={() => {
                          changed();
                          const next = lines.filter((l) => l.key !== line.key);
                          const focusTarget = next[Math.max(0, i - 1)]?.key;
                          setLines(next);
                          if (focusTarget !== undefined) {
                            requestAnimationFrame(() => descriptionRefs.current.get(focusTarget)?.focus());
                          }
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-[2fr_1fr_1fr]">
                    <div className="col-span-2 min-w-0 md:col-span-1">
                      <Field label="Description">
                        <input
                          ref={(el) => {
                            if (el) descriptionRefs.current.set(line.key, el);
                            else descriptionRefs.current.delete(line.key);
                          }}
                          className="field"
                          value={line.description}
                          required
                          maxLength={160}
                          onChange={(e) => update(line.key, { description: e.target.value, itemId: "" })}
                        />
                      </Field>
                    </div>
                    <Field label="Quantity">
                      <input
                        className="field"
                        inputMode="decimal"
                        value={line.quantity}
                        required
                        maxLength={11}
                        onChange={(e) => update(line.key, { quantity: e.target.value })}
                      />
                    </Field>
                    <Field label="Unit price (₦)">
                      <input
                        className="field"
                        inputMode="decimal"
                        value={line.price}
                        required
                        maxLength={26}
                        onChange={(e) => update(line.key, { price: e.target.value, itemId: "" })}
                      />
                    </Field>
                  </div>
                </div>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                disabled={lines.length >= 25}
                onClick={() => {
                  changed();
                  setLines([...lines, blank(lines.at(-1)!.key + 1)]);
                }}
              >
                + Add item
              </button>
              <output className="font-display text-2xl [overflow-wrap:anywhere]">
                Total {values ? formatNaira(values.total) : "—"}
              </output>
            </div>
            <p className="text-sm text-muted-foreground">
              Describe one unit, such as a 5 kg bag, and give the final price for each in naira. No tax or
              fees are added automatically. Only sent invoices count towards sales.
            </p>
          </>
        )}
        {op === "invoice_quote" && (
          <p className="text-sm">
            This copies the accepted quantities and prices into a new invoice draft. The original quotation
            stays on file.
          </p>
        )}
        {op === "payment" && sale && state && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                Outstanding <strong>{formatNaira(state.balance)}</strong>. Enter only what you have received.
              </p>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setAmount(koboToNaira(String(state.balance)));
                  setError("");
                  changed();
                }}
              >
                Use full balance
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Amount received (₦)">
                <input
                  name="amount"
                  className="field"
                  inputMode="decimal"
                  required
                  maxLength={26}
                  aria-invalid={Boolean(error)}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <Field label="Date received">
                <input
                  name="paidOn"
                  type="date"
                  className="field"
                  defaultValue={today}
                  required
                  min={sale.issueDate}
                  max={today}
                />
              </Field>
              <Field label="Payment reference">
                <input
                  name="reference"
                  className="field"
                  required
                  maxLength={80}
                  placeholder="Your reference or transfer ID"
                />
              </Field>
            </div>
            <p className="text-sm text-muted-foreground">
              A receipt number is assigned when you save. Recording this will neither collect money nor notify
              your customer.
            </p>
          </>
        )}
        {(op === "reverse" || op === "void_sale") && (
          <>
            <p>
              Keep the historical entry and remove it from totals. No refund or message will be sent. Review
              any document you already shared.
            </p>
            <Field label="Reason">
              <input name="reason" className="field" maxLength={300} required />
            </Field>
          </>
        )}
        {op === "mark_sent" && (
          <p>
            Confirm you already sent this {sale?.kind}. Valo records this status without contacting anyone.
          </p>
        )}
        {(op === "accept" || op === "decline") && (
          <p>Record the customer’s decision only after they tell you.</p>
        )}
        {(op === "archive" || op === "restore") && (
          <p>
            {contact?.name ?? item?.name} ·{" "}
            {op === "archive"
              ? "Hide this entry from new sales. Existing records stay intact."
              : "Make this available for use again."}
          </p>
        )}
        {error && (
          <p
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            className="text-sm text-destructive focus:outline-none"
          >
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <button type="submit" data-testid="sales-save" className="btn btn-primary" disabled={stale}>
            {busy ? "Saving…" : verbs[op]}
          </button>
          <button className="btn btn-ghost" type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
