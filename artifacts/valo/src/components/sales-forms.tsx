import { useRef, useState, type FormEvent, type ReactNode } from "react";
import type {
  SalesBook,
  SalesChange,
  BusinessLine,
  BusinessExpenseCategory,
  BusinessItemDefaultUnit,
  BusinessPaymentPaymentMethod,
} from "@workspace/api-client-react";
import { lineTotal } from "@workspace/valo-core/money";
import { hasCashPayment, paymentTotals, saleBalance } from "@workspace/valo-core/sales";
import { formatDay, formatNaira, lagosToday } from "@/lib/format";
import { parsePastedNairaToKobo, koboToNaira } from "@/lib/naira-text";
import { EXPENSE_CATEGORY_LABELS, PAYMENT_METHOD_LABELS } from "@/lib/sales-csv";

export type SalesDraftSnapshot = {
  lines: { key: number; description: string; quantity: string; price: string; itemId: string }[];
  issueDate: string;
  discountInput: string;
  taxLabelInput: string;
  taxAmountInput: string;
  notesInput: string;
};

export type SalesEdit = {
  operation: SalesChange["operation"];
  id?: string;
  resume?: "new_quote" | "new_invoice";
  defaultCustomerId?: string;
  draftSnapshot?: SalesDraftSnapshot;
  revision: number;
};
export const verbs: Record<SalesChange["operation"], string> = {
  new_quote: "Save quotation",
  new_invoice: "Save invoice",
  edit_sale: "Save draft changes",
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
  add_expense: "Save expense",
  void_expense: "Void expense",
  stationery: "Save letterhead",
  link_document: "Link draft",
};

const busyVerbs: Record<SalesChange["operation"], string> = {
  new_quote: "Saving quotation…",
  new_invoice: "Saving invoice…",
  edit_sale: "Saving draft changes…",
  invoice_quote: "Creating invoice…",
  save_contact: "Saving contact…",
  save_item: "Saving item…",
  archive: "Archiving…",
  restore: "Restoring…",
  accept: "Updating status…",
  decline: "Updating status…",
  mark_sent: "Marking as sent…",
  payment: "Recording payment…",
  reverse: "Reversing entry…",
  void_sale: "Voiding record…",
  add_expense: "Saving expense…",
  void_expense: "Voiding expense…",
  stationery: "Saving letterhead…",
  link_document: "Linking draft…",
};

function price(input: string) {
  const normalized = input.trim().replace(/^(?:₦|ngn)\s*/i, "");
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]{1,2})?$/.test(normalized)) return null;
  const amount = parsePastedNairaToKobo(normalized);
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
  onAddCustomer?: ((snapshot: SalesDraftSnapshot) => void) | undefined;
}) {
  const today = lagosToday();
  const { operation: op, id, draftSnapshot } = edit;
  const sale = book.sales.find((s) => s.id === id);
  const expense = (book.expenses ?? []).find((e) => e.id === id);
  const newSale = op === "new_invoice" || op === "new_quote";
  const editingSale = op === "edit_sale";
  const linkedDocument = editingSale ? sale?.documentId : undefined;
  const sourceQuote =
    op === "invoice_quote"
      ? sale
      : editingSale && sale?.quoteId
        ? book.sales.find((s) => s.id === sale.quoteId && s.kind === "quotation")
        : undefined;
  const saleEditor = newSale || editingSale;
  const [lines, setLines] = useState<Line[]>(() =>
    draftSnapshot && draftSnapshot.lines.length > 0
      ? draftSnapshot.lines
      : saleEditor && sale && sale.lines.length > 0
        ? sale.lines.map((l, idx) => ({
            key: idx + 1,
            description: l.description,
            quantity: l.quantity,
            price: koboToNaira(l.unitPriceKobo),
            itemId: l.itemId ?? "",
          }))
        : [blank(1)],
  );
  const [issueDate, setIssueDate] = useState(
    draftSnapshot?.issueDate ?? (editingSale && sale ? sale.issueDate : today),
  );
  const [discountInput, setDiscountInput] = useState(
    draftSnapshot?.discountInput ?? (saleEditor && sale?.discountKobo ? koboToNaira(sale.discountKobo) : ""),
  );
  const [taxLabelInput, setTaxLabelInput] = useState(
    draftSnapshot?.taxLabelInput ?? (saleEditor && sale?.taxLabel ? sale.taxLabel : ""),
  );
  const [taxAmountInput, setTaxAmountInput] = useState(
    draftSnapshot?.taxAmountInput ??
      (saleEditor && sale?.taxAmountKobo ? koboToNaira(sale.taxAmountKobo) : ""),
  );
  const [notesInput, setNotesInput] = useState(
    draftSnapshot?.notesInput ?? (saleEditor && sale?.notes ? sale.notes : ""),
  );
  const [amount, setAmount] = useState("");
  const [whtAmount, setWhtAmount] = useState("");
  const creditOnly = BigInt(price(whtAmount) ?? "0") > 0n && BigInt(price(amount) ?? "0") === 0n;
  const [expenseAmount, setExpenseAmount] = useState("");
  const [expenseTax, setExpenseTax] = useState("");
  const [expenseVendorId, setExpenseVendorId] = useState("");
  const [error, setError] = useState("");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const descriptionRefs = useRef(new Map<number, HTMLInputElement | null>());
  const contact = book.contacts.find((c) => c.id === id);
  const item = book.items.find((x) => x.id === id);
  const [itemUnit, setItemUnit] = useState<string>(() => item?.defaultUnit ?? "");
  const payment = book.payments.find((p) => p.id === id);
  const state = sale && saleBalance(sale, paymentTotals(book.payments), today);
  const customers = book.contacts
    .filter((c) => c.contactType !== "supplier" && (!c.archived || (editingSale && sale?.contactId === c.id)))
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const suppliers = book.contacts
    .filter((c) => c.contactType !== "customer" && !c.archived)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const stock = book.items
    .filter((i) => !i.archived)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name));
  const values = collect(lines);
  const parsedDiscount = discountInput.trim() ? price(discountInput) : "0";
  const parsedTax = taxAmountInput.trim() ? price(taxAmountInput) : "0";
  const computedTotal =
    values && parsedDiscount !== null && parsedTax !== null
      ? values.total - BigInt(parsedDiscount) + BigInt(parsedTax)
      : null;
  const parsedExpenseAmount = expenseAmount.trim() ? price(expenseAmount) : null;
  const parsedExpenseTax = expenseTax.trim() ? price(expenseTax) : "0";
  const computedExpenseTotal =
    parsedExpenseAmount !== null && parsedExpenseTax !== null
      ? BigInt(parsedExpenseAmount) + BigInt(parsedExpenseTax)
      : null;
  const title =
    op === "edit_sale"
      ? sale?.kind === "quotation"
        ? "Edit quotation draft"
        : "Edit invoice draft"
      : op === "new_quote"
        ? sale
          ? "Repeat quotation"
          : "New quotation"
        : op === "new_invoice"
          ? sale
            ? "Repeat invoice"
            : "New invoice"
          : op === "add_expense"
            ? "Record expense"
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
      const contactName = field("name");
      if (!contactName) return fail("Enter the contact name.");
      change.name = contactName;
      change.address = field("address");
      change.contact = field("contact");
      change.contactType = type;
    } else if (op === "save_item") {
      const itemName = field("name");
      if (!itemName) return fail("Enter an item name.");
      change.name = itemName;
      change.itemType = field("itemType") === "product" ? "product" : "service";
      const cost = price(field("price"));
      if (!cost) return fail("Enter a price in naira, using at most two decimal places.");
      change.unitPriceKobo = cost;
      const defaultUnit = field("defaultUnit") as BusinessItemDefaultUnit | "";
      if (defaultUnit) {
        change.defaultUnit = defaultUnit;
        if (defaultUnit === "other") {
          const custom = field("defaultOtherUnit");
          if (!custom) return fail("Enter the custom unit name.");
          change.defaultOtherUnit = custom;
        }
      }
    } else if (saleEditor || op === "invoice_quote") {
      if (linkedDocument) {
        if (field("unlinkDocument") !== linkedDocument)
          return fail("Confirm that you want to unlink the previous document.");
        change.documentId = linkedDocument;
      }
      change.issueDate = field("issueDate");
      if (sourceQuote && change.issueDate < sourceQuote.issueDate)
        return fail("The invoice cannot predate its quotation.");
      const due = field("dueDate");
      if (due && change.issueDate && due < change.issueDate)
        return fail("Choose a due date on or after the issue date.");
      if (due) change.dueDate = due;
      if (field("reference")) change.reference = field("reference");
      if (saleEditor) {
        if (!values || values.total <= 0n)
          return fail(
            "Add a description, positive quantity and naira price for each line. The total must be above zero.",
          );
        if (discountInput.trim()) {
          if (parsedDiscount === null)
            return fail("Enter a discount in naira, using at most two decimal places.");
          if (BigInt(parsedDiscount) >= values.total)
            return fail("Enter a discount smaller than the item subtotal.");
          if (BigInt(parsedDiscount) > 0n) change.discountKobo = parsedDiscount;
        }
        if (taxAmountInput.trim()) {
          if (parsedTax === null)
            return fail("Enter a tax amount in naira, using at most two decimal places.");
          if (BigInt(parsedTax) > 0n) {
            const label = taxLabelInput.trim();
            if (!label) return fail("Enter a label for the tax amount you supplied (for example, VAT).");
            change.taxLabel = label;
            change.taxAmountKobo = parsedTax;
          }
        }
        if (notesInput.trim()) change.notes = notesInput.trim();
        change.contactId = field("customer");
        change.lines = values.entries;
      }
    } else if (op === "payment") {
      const cash = amount.trim() ? price(amount) : "0";
      const wht = whtAmount.trim() ? price(whtAmount) : "0";
      if (cash === null || wht === null)
        return fail("Enter amounts in naira, using at most two decimal places.");
      const settled = BigInt(cash) + BigInt(wht);
      if (!state || settled <= 0n || settled > state.balance)
        return fail("Enter a positive amount up to the outstanding balance.");
      const whtCreditRef = field("whtCreditRef");
      if (whtCreditRef && BigInt(wht) === 0n)
        return fail("Enter the withholding tax amount before adding a credit note reference.");
      change.amountKobo = cash;
      if (BigInt(wht) > 0n) change.whtWithheldKobo = wht;
      if (whtCreditRef) change.whtCreditRef = whtCreditRef;
      const method = field("paymentMethod");
      if (method && BigInt(cash) > 0n) change.paymentMethod = method as BusinessPaymentPaymentMethod;
      const payRef = field("reference");
      if (!payRef) return fail("Enter a payment reference or transfer ID.");
      change.reference = payRef;
      change.paidOn = field("paidOn");
    } else if (op === "add_expense") {
      if (expenseVendorId) {
        change.vendorId = expenseVendorId;
      } else {
        const vendorName = field("vendorName");
        if (!vendorName) return fail("Enter the supplier or payee name.");
        change.vendorName = vendorName;
      }
      change.expenseCategory = field("expenseCategory") as BusinessExpenseCategory;
      change.expenseDate = field("expenseDate");
      if (!parsedExpenseAmount || BigInt(parsedExpenseAmount) <= 0n)
        return fail("Enter a positive expense amount in naira.");
      if (expenseTax.trim() && parsedExpenseTax === null)
        return fail("Enter a tax amount in naira, using at most two decimal places.");
      change.amountKobo = parsedExpenseAmount;
      if (parsedExpenseTax && BigInt(parsedExpenseTax) > 0n) change.taxAmountKobo = parsedExpenseTax;
      if (field("reference")) change.reference = field("reference");
      if (field("notes")) change.notes = field("notes");
    } else if (op === "void_sale" || op === "reverse" || op === "void_expense") {
      const reason = field("reason");
      if (!reason) return fail("Enter a reason for this change.");
      change.reason = reason;
    }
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
        {linkedDocument && (
          <label className="flex items-start gap-3 rounded-md border border-border p-3 text-sm">
            <input className="mt-1" type="checkbox" name="unlinkDocument" value={linkedDocument} required />
            <span>
              Unlink the previous document when I save. It will stay in Documents unchanged. I can create a
              new document from this edited sale.
            </span>
          </label>
        )}
        {sourceQuote && (
          <p className="text-sm">
            The invoice date must be on or after {formatDay(sourceQuote.issueDate)}, the date of quotation{" "}
            {sourceQuote.reference}.
          </p>
        )}
        {payment && (
          <p>
            {payment.receipt}
            {hasCashPayment(payment) && <> · {formatNaira(payment.amountKobo)} received</>}
            {payment.whtWithheldKobo && <> · WHT {formatNaira(payment.whtWithheldKobo)}</>}
          </p>
        )}
        {expense && (
          <p className="text-sm [overflow-wrap:anywhere]">
            {expense.vendorName} · {expense.reference} · {formatNaira(expense.totalKobo)}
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
            <Field label="Default unit (optional)">
              <select
                className="field"
                name="defaultUnit"
                value={itemUnit}
                onChange={(e) => setItemUnit(e.target.value)}
              >
                <option value="">Each (default)</option>
                <option value="each">Each</option>
                <option value="kg">Kilograms</option>
                <option value="g">Grams</option>
                <option value="litre">Litres</option>
                <option value="ml">Millilitres</option>
                <option value="hour">Hours</option>
                <option value="day">Days</option>
                <option value="other">Other</option>
              </select>
            </Field>
            {itemUnit === "other" && (
              <Field label="Custom unit name">
                <input
                  className="field"
                  name="defaultOtherUnit"
                  maxLength={40}
                  required
                  placeholder="e.g. carton, bag, session"
                  defaultValue={item?.defaultOtherUnit ?? ""}
                />
              </Field>
            )}
          </div>
        )}
        {saleEditor && (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="label !mb-0" htmlFor="sales-customer-select">
                Customer
              </label>
              {onAddCustomer && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm min-h-11 text-primary sm:min-h-8"
                  onClick={() =>
                    onAddCustomer({
                      lines,
                      issueDate,
                      discountInput,
                      taxLabelInput,
                      taxAmountInput,
                      notesInput,
                    })
                  }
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
        {(saleEditor || op === "invoice_quote") && (
          <div className="grid min-w-0 gap-4 sm:grid-cols-3">
            <Field label="Reference (optional)">
              <input
                className="field"
                name="reference"
                placeholder="Number automatically"
                maxLength={80}
                defaultValue={editingSale ? sale?.reference : undefined}
              />
            </Field>
            <Field label="Issue date">
              <input
                type="date"
                className="field"
                required
                name="issueDate"
                value={issueDate}
                min={sourceQuote?.issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </Field>
            <Field
              label={
                op === "new_quote" || (editingSale && sale?.kind === "quotation")
                  ? "Valid until (optional)"
                  : "Due date (optional)"
              }
            >
              <input
                type="date"
                className="field"
                name="dueDate"
                min={issueDate || undefined}
                defaultValue={editingSale ? sale?.dueDate : undefined}
              />
            </Field>
            {issueDate > today && (
              <p className="text-xs text-muted-foreground sm:col-span-3">
                Future issue date selected. Sent invoices count in the month of their issue date.
              </p>
            )}
          </div>
        )}
        {saleEditor && (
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
                  <div className="grid min-w-0 grid-cols-1 gap-3 min-[380px]:grid-cols-2 md:grid-cols-[2fr_1fr_1fr]">
                    <div className="col-span-1 min-w-0 min-[380px]:col-span-2 md:col-span-1">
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
            <details
              className="rounded-md border border-border bg-background/60 p-3 sm:p-4"
              open={Boolean(discountInput || taxAmountInput || notesInput)}
            >
              <summary className="cursor-pointer text-sm font-medium">
                Discount, tax or notes (optional)
              </summary>
              <div className="mt-4 grid min-w-0 gap-4 sm:grid-cols-3">
                <Field label="Discount (₦, optional)">
                  <input
                    className="field"
                    inputMode="decimal"
                    maxLength={26}
                    placeholder="0.00"
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                  />
                </Field>
                <Field label="Tax label (optional)">
                  <input
                    className="field"
                    maxLength={40}
                    placeholder="e.g. VAT"
                    value={taxLabelInput}
                    onChange={(e) => setTaxLabelInput(e.target.value)}
                  />
                </Field>
                <Field label="Tax amount (₦, optional)">
                  <input
                    className="field"
                    inputMode="decimal"
                    maxLength={26}
                    placeholder="0.00"
                    value={taxAmountInput}
                    onChange={(e) => setTaxAmountInput(e.target.value)}
                  />
                </Field>
                <div className="sm:col-span-3">
                  <Field label="Notes (optional)">
                    <textarea
                      className="field min-h-20"
                      maxLength={500}
                      placeholder="Delivery details or payment terms"
                      value={notesInput}
                      onChange={(e) => setNotesInput(e.target.value)}
                    />
                  </Field>
                </div>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Valo does not calculate or suggest tax rates. Enter only amounts you have confirmed yourself.
              </p>
            </details>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                className="btn btn-ghost btn-sm"
                type="button"
                disabled={lines.length >= 25}
                onClick={() => {
                  changed();
                  const nextKey = lines.at(-1)!.key + 1;
                  setLines([...lines, blank(nextKey)]);
                  requestAnimationFrame(() => descriptionRefs.current.get(nextKey)?.focus());
                }}
              >
                + Add item
              </button>
              <output className="font-display text-2xl [overflow-wrap:anywhere]">
                Total {computedTotal !== null && computedTotal > 0n ? formatNaira(computedTotal) : "—"}
              </output>
            </div>
            <p className="text-sm text-muted-foreground">
              Describe one unit, such as a 5 kg bag, and give the price for each in naira. No tax or fees are
              added automatically. Only sent invoices count towards sales.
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
                  setWhtAmount("");
                  setError("");
                  changed();
                }}
              >
                Use full balance
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Amount received (₦)">
                <input
                  name="amount"
                  className="field"
                  inputMode="decimal"
                  required={!whtAmount.trim()}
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
              <Field label="Payment method (optional)">
                <select name="paymentMethod" className="field" defaultValue="" disabled={creditOnly}>
                  <option value="">Choose a method</option>
                  {(Object.keys(PAYMENT_METHOD_LABELS) as BusinessPaymentPaymentMethod[]).map((key) => (
                    <option key={key} value={key}>
                      {PAYMENT_METHOD_LABELS[key]}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <details className="rounded-md border border-border bg-background/60 p-3 sm:p-4">
              <summary className="cursor-pointer text-sm font-medium">
                Withholding tax (WHT) deducted by customer (optional)
              </summary>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="WHT deducted (₦, optional)">
                  <input
                    name="whtWithheld"
                    className="field"
                    inputMode="decimal"
                    maxLength={26}
                    placeholder="0.00"
                    value={whtAmount}
                    onChange={(e) => setWhtAmount(e.target.value)}
                  />
                </Field>
                <Field label="WHT credit note ref (optional)">
                  <input
                    name="whtCreditRef"
                    className="field"
                    maxLength={80}
                    placeholder="Credit note number"
                  />
                </Field>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Enter any withholding tax deducted by your customer so both cash received and WHT settle the
                invoice balance. Valo never estimates WHT rates.
              </p>
            </details>
            {(() => {
              const cashPreview = amount.trim() ? price(amount) : "0";
              const whtPreview = whtAmount.trim() ? price(whtAmount) : "0";
              if (cashPreview === null || whtPreview === null) return null;
              const entryTotal = BigInt(cashPreview) + BigInt(whtPreview);
              if (entryTotal <= 0n) return null;
              const remaining = state.balance - entryTotal;
              return (
                <p
                  className={
                    remaining < 0n
                      ? "rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive tabular-nums"
                      : "rounded-xl border border-border bg-secondary/40 px-3 py-2 text-sm text-foreground tabular-nums"
                  }
                  role="status"
                >
                  {remaining < 0n
                    ? `Exceeds outstanding balance by ${formatNaira(-remaining)}.`
                    : remaining === 0n
                      ? "This settles the invoice in full (₦0.00 remaining)."
                      : `Remaining balance after this entry: ${formatNaira(remaining)}.`}
                </p>
              );
            })()}
            <p className="text-sm text-muted-foreground">
              Money received gets a receipt number. If your customer only deducted withholding tax, leave the
              amount received blank to record a WHT credit. Valo won’t collect money or notify your customer.
            </p>
          </>
        )}
        {op === "add_expense" && (
          <>
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              {suppliers.length > 0 && (
                <Field label="Saved supplier (optional)">
                  <select
                    className="field"
                    value={expenseVendorId}
                    onChange={(e) => setExpenseVendorId(e.target.value)}
                  >
                    <option value="">Enter a different supplier or payee</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                        {s.contact ? " · " + s.contact : ""}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              {!expenseVendorId && (
                <Field label="Supplier or payee name">
                  <input className="field" name="vendorName" required maxLength={160} />
                </Field>
              )}
              <Field label="Expense category">
                <select className="field" name="expenseCategory" defaultValue="supplies" required>
                  {(Object.keys(EXPENSE_CATEGORY_LABELS) as BusinessExpenseCategory[]).map((key) => (
                    <option key={key} value={key}>
                      {EXPENSE_CATEGORY_LABELS[key]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Expense date">
                <input
                  type="date"
                  className="field"
                  name="expenseDate"
                  defaultValue={today}
                  max={today}
                  required
                />
              </Field>
              <Field label="Reference (optional)">
                <input className="field" name="reference" maxLength={80} placeholder="Number automatically" />
              </Field>
              <Field label="Net amount (₦)">
                <input
                  className="field"
                  name="expenseAmount"
                  inputMode="decimal"
                  required
                  maxLength={26}
                  value={expenseAmount}
                  onChange={(e) => setExpenseAmount(e.target.value)}
                />
              </Field>
              <Field label="Tax amount (₦, optional)">
                <input
                  className="field"
                  name="expenseTax"
                  inputMode="decimal"
                  maxLength={26}
                  placeholder="0.00"
                  value={expenseTax}
                  onChange={(e) => setExpenseTax(e.target.value)}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Note (optional)">
                  <input className="field" name="notes" maxLength={300} placeholder="What this paid for" />
                </Field>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Recorded for your own bookkeeping. Valo never computes deductible tax or makes payments.
              </p>
              <output className="font-display text-2xl tabular-nums">
                Total{" "}
                {computedExpenseTotal !== null && computedExpenseTotal > 0n
                  ? formatNaira(computedExpenseTotal)
                  : "—"}
              </output>
            </div>
          </>
        )}
        {(op === "reverse" || op === "void_sale" || op === "void_expense") && (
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
            {busy ? busyVerbs[op] : verbs[op]}
          </button>
          <button className="btn btn-ghost" type="button" onClick={cancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  );
}
