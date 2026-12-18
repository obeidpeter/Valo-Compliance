import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetSalesBookQueryKey,
  getGetSalesSummaryQueryKey,
  getGetWorkspaceQueryKey,
  getListDocumentsQueryKey,
  useGetSalesBook,
  useChangeSalesBook,
  type BusinessDocument,
  type BusinessLine,
  type CanonicalDocument,
  type DocumentStationery,
} from "@workspace/api-client-react";
import { STATIONERY_COLOURS } from "@workspace/valo-core/sales";
import { formatNaira, lagosToday } from "@/lib/format";
import { applyCustomerDetailsToGuided } from "@/lib/guided-prefill";
import { describeError } from "@/lib/describe-error";
import type { documentAnswers } from "@/lib/form-view";
import { useAccountEpoch } from "./account-epoch-context";
import { Letterhead, Logo, readLogo, STATIONERY_COLOUR_LABELS, STATIONERY_LAYOUT_LABELS } from "./letterhead";

type Form = NonNullable<ReturnType<typeof documentAnswers>>;
type Props = {
  content: CanonicalDocument;
  id: string;
  form: Form | null;
  unsaved?: boolean;
  update: (content: CanonicalDocument) => void;
  answer: (data: Form["value"]) => void;
};
const colours = Object.keys(STATIONERY_COLOURS) as DocumentStationery["colour"][];
const colourLabels = STATIONERY_COLOUR_LABELS;
const contactRoleLabels: Record<"customer" | "supplier" | "both", string> = {
  customer: "Customer",
  supplier: "Supplier",
  both: "Customer and supplier",
};
const layouts: DocumentStationery["layout"][] = ["classic", "band", "letterhead"];
export function DocumentTools(props: Props) {
  const [open, setOpen] = useState(false);
  const st = props.content.formatting.stationery;
  const brandStatus = st
    ? `Letterhead: ${colourLabels[st.colour]} · ${STATIONERY_LAYOUT_LABELS[st.layout]}`
    : "No letterhead set";
  return (
    <details
      open={open}
      className="mb-5 rounded-md border border-border bg-secondary/30 px-4 py-1"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary
        data-testid="document-tools"
        className="flex cursor-pointer flex-wrap items-center justify-between gap-2 py-3 text-sm font-medium text-primary"
      >
        <span>Letterhead, numbering and saved details</span>
        <span className="text-xs font-normal text-muted-foreground">{brandStatus}</span>
      </summary>
      {open && <Tools {...props} />}
    </details>
  );
}

export function BusinessLogoPicker({
  logoRgb,
  testId = "upload-logo",
  helperText,
  onReadingChange,
  onSelect,
  onRemove,
  onError,
}: {
  logoRgb: string;
  testId?: string;
  helperText: string;
  onReadingChange?: (reading: boolean) => void;
  onSelect: (pixels: string) => void;
  onRemove: () => void;
  onError: (message: string) => void;
}) {
  const current = useAccountEpoch();
  const [reading, setReading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const reader = useRef(0);
  useEffect(
    () => () => {
      reader.current++;
    },
    [],
  );

  async function upload(file: File) {
    const token = ++reader.current;
    setReading(true);
    onReadingChange?.(true);
    onError("");
    try {
      const pixels = await readLogo(file);
      if (token === reader.current && current()) {
        onSelect(pixels);
      }
    } catch {
      if (token === reader.current) {
        onError("Choose a PNG, JPEG or WebP under 2 MB and no larger than 4,096 pixels on each side.");
      }
    } finally {
      if (token === reader.current) {
        setReading(false);
        onReadingChange?.(false);
      }
    }
  }

  return (
    <>
      <label className="min-w-0">
        <span className="label">Business logo (optional)</span>
        <input
          ref={inputRef}
          data-testid={testId}
          className="field min-w-0 text-sm"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void upload(f);
          }}
        />
      </label>
      <p className="text-xs text-muted-foreground">{reading ? "Preparing logo…" : helperText}</p>
      {logoRgb && (
        <div className="flex items-center gap-3">
          <Logo
            pixels={logoRgb}
            label="Uploaded logo thumbnail"
            className="h-10 w-10 rounded-md border border-border bg-white p-1"
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              onRemove();
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            Remove logo
          </button>
        </div>
      )}
    </>
  );
}

function Tools({ content, id, form, unsaved = false, update, answer }: Props) {
  const qc = useQueryClient(),
    current = useAccountEpoch();
  const query = useGetSalesBook({ query: { queryKey: getGetSalesBookQueryKey(), staleTime: 30000 } });
  const save = useChangeSalesBook();
  const [message, say] = useState("");
  const [error, fail] = useState("");
  const [reading, setReading] = useState(false);
  const salesLinkRef = useRef<HTMLAnchorElement>(null);
  const layoutRef = useRef<HTMLSelectElement>(null);
  const signatoryRef = useRef<HTMLInputElement>(null);
  const book = query.data;
  const existing = content.formatting.stationery;
  const base: DocumentStationery = existing ?? {
    colour: "forest",
    layout: "classic",
    heading: content.fields.issuerName,
    address: "",
    logoRgb: "",
    signatory: "",
  };
  function setBrand(change: Partial<DocumentStationery>, announcement = "") {
    update({ ...content, formatting: { ...content.formatting, stationery: { ...base, ...change } } });
    say(announcement);
    fail("");
  }
  function resetBrand() {
    setReading(false);
    const { stationery: _removed, ...formatting } = content.formatting;
    update({ ...content, formatting });
    say("This document now uses the standard design.");
    requestAnimationFrame(() => layoutRef.current?.focus());
  }
  async function remember() {
    if (!book) return;
    try {
      const updated = await save.mutateAsync({
        data: { operation: "stationery", expectedRevision: book.revision, stationery: base },
      });
      if (!current()) return;
      qc.setQueryData(getGetSalesBookQueryKey(), updated);
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      say("Saved for reuse. A typed sign-off still needs your choice on each document.");
      fail("");
    } catch (err) {
      if (!current()) return;
      fail(describeError(err).message);
      void query.refetch();
    }
  }
  const supported = (key: string) => !form || form.view.fields.some((field) => field.id === key);
  const table = form?.view.tables.find(
    (t) =>
      t.id === "items" &&
      ["description", "unitPriceKobo", "quantity"].every((k) => t.columns.some((c) => c.id === k)),
  );
  function fillPerson(key: string) {
    const p = book?.contacts.find((p) => p.id === key);
    if (!p) return;
    if (form) {
      const result = applyCustomerDetailsToGuided(form.value, {
        recipientName: p.name,
        recipientAddress: p.address,
      });
      if (!result.appliedLabels.length) {
        fail("These details do not fit this form. Enter the details below.");
        return;
      }
      answer(result.data);
    } else update({ ...content, fields: { ...content.fields, recipientName: p.name } });
    say("Details copied. Review them in the document.");
  }
  function fillItem(key: string) {
    const item = book?.items.find((p) => p.id === key);
    if (!item || !form || !table) return;
    const rows = [...(form.value.tables.items ?? [])];
    const empty = rows.findIndex((row) => !Object.values(row).some((v) => v.trim()));
    if (empty < 0 && rows.length >= table.maxRows) {
      fail("The item table is full.");
      return;
    }
    rows[empty < 0 ? rows.length : empty] = {
      description: item.name,
      quantity: "1",
      unit: item.defaultUnit ?? "each",
      otherUnit: item.defaultUnit === "other" ? (item.defaultOtherUnit ?? "") : "",
      unitPriceKobo: item.unitPriceKobo,
    };
    answer({ ...form.value, tables: { ...form.value.tables, items: rows } });
    say("Item added with its unit and saved price. Check the quantity in the form.");
  }
  function number() {
    const templateId = form?.value.templateId ?? "";
    const prefix =
      (
        {
          "TPL-01": "INV",
          "TPL-02": "QUO",
          "TPL-03": "RCT",
          "TPL-04": "PO",
          "TPL-05": "DN",
          "TPL-12": "REM",
        } as Record<string, string>
      )[templateId] ?? "DOC";
    const year = lagosToday().slice(0, 4);
    const taken = new Set<string>();
    for (const s of book?.sales ?? []) taken.add(s.reference.trim().toLowerCase());
    for (const p of book?.payments ?? []) taken.add(p.receipt.trim().toLowerCase());
    const cachedDocs = qc.getQueryData<BusinessDocument[]>(getListDocumentsQueryKey()) ?? [];
    for (const d of cachedDocs) {
      const ref = d.content.fields.documentNumber?.trim().toLowerCase();
      if (ref) taken.add(ref);
    }
    const basePrefix = `${prefix}-${year}-`;
    let seq = 1;
    let documentNumber = `${basePrefix}${String(seq).padStart(4, "0")}`;
    while (taken.has(documentNumber.toLowerCase()) && seq < 99999) {
      seq++;
      documentNumber = `${basePrefix}${String(seq).padStart(4, "0")}`;
    }
    if (form) answer({ ...form.value, values: { ...form.value.values, documentNumber } });
    else update({ ...content, fields: { ...content.fields, documentNumber } });
    say("Added reference " + documentNumber + ". You can change it below.");
    requestAnimationFrame(() => {
      const refInput =
        document.getElementById("g-documentNumber") ??
        document.getElementById("f-documentNumber") ??
        salesLinkRef.current;
      refInput?.focus();
    });
  }
  const salesTemplate =
    form?.value.templateId === "TPL-01" || form?.value.templateId === "TPL-02" ? form.value.templateId : null;
  const linkedSale = book?.sales.find((s) => s.documentId === id);
  const canRecordInSalesBook = Boolean(
    book &&
    salesTemplate &&
    !linkedSale &&
    form?.value.values.recipientName?.trim() &&
    /^\d{4}-\d{2}-\d{2}$/.test(form.value.values.issueDate?.trim() ?? "") &&
    form.value.values.documentNumber?.trim() &&
    (form.value.tables.items ?? []).some(
      (row) => row.description?.trim() && row.quantity?.trim() && /^[0-9]+$/.test(row.unitPriceKobo ?? ""),
    ),
  );
  async function recordInSalesBook() {
    if (!book || !form || !salesTemplate || save.isPending) return;
    fail("");
    const values = form.value.values;
    const customerName = values.recipientName?.trim() ?? "";
    const issueDate = values.issueDate?.trim() ?? "";
    const dueDate = (salesTemplate === "TPL-02" ? values.validUntil : values.dueDate)?.trim() ?? "";
    const reference = values.documentNumber?.trim() ?? "";
    const validLines: BusinessLine[] = (form.value.tables.items ?? [])
      .filter(
        (row) => row.description?.trim() && row.quantity?.trim() && /^[0-9]+$/.test(row.unitPriceKobo ?? ""),
      )
      .slice(0, 25)
      .map((row) => ({
        description: row.description!.trim().slice(0, 160),
        quantity: row.quantity!.trim(),
        unitPriceKobo: row.unitPriceKobo!.trim(),
      }));
    if (!customerName || !issueDate || !reference || !validLines.length) {
      fail("Fill in the customer name, document reference, issue date and at least one priced item first.");
      return;
    }
    try {
      let currentBook = book;
      let existingContact = currentBook.contacts.find(
        (c) =>
          !c.archived &&
          c.contactType !== "supplier" &&
          c.name.trim().toLowerCase() === customerName.toLowerCase(),
      );
      if (!existingContact) {
        currentBook = await save.mutateAsync({
          data: {
            operation: "save_contact",
            expectedRevision: currentBook.revision,
            name: customerName.slice(0, 160),
            contactType: "customer",
            address: (values.recipientAddress?.trim() ?? "").slice(0, 300),
            contact: "",
          },
        });
        if (!current()) return;
        existingContact = currentBook.contacts.at(-1);
      }
      if (!existingContact) return;
      const saleBook = await save.mutateAsync({
        data: {
          operation: salesTemplate === "TPL-02" ? "new_quote" : "new_invoice",
          expectedRevision: currentBook.revision,
          contactId: existingContact.id,
          issueDate,
          ...(dueDate && dueDate >= issueDate ? { dueDate } : {}),
          reference: reference.slice(0, 80),
          lines: validLines,
          ...(values.discountMode === "supplied" && /^[1-9][0-9]*$/.test(values.discountKobo ?? "")
            ? { discountKobo: values.discountKobo }
            : {}),
          ...(values.taxMode === "supplied" &&
          /^[1-9][0-9]*$/.test(values.taxAmountKobo ?? "") &&
          values.taxLabel?.trim()
            ? { taxLabel: values.taxLabel.trim().slice(0, 40), taxAmountKobo: values.taxAmountKobo }
            : {}),
          ...(values.notes?.trim() ? { notes: values.notes.trim().slice(0, 500) } : {}),
        },
      });
      if (!current()) return;
      const createdSale = saleBook.sales.at(-1);
      let finalBook = saleBook;
      if (createdSale) {
        try {
          finalBook = await save.mutateAsync({
            data: {
              operation: "link_document",
              expectedRevision: saleBook.revision,
              id: createdSale.id,
              documentId: id,
            },
          });
        } catch {
          // Document link requires the latest saved revision to carry the same reference; the sale record is still created.
        }
      }
      if (!current()) return;
      qc.setQueryData(getGetSalesBookQueryKey(), finalBook);
      void qc.invalidateQueries({ queryKey: getGetSalesSummaryQueryKey() });
      void qc.invalidateQueries({ queryKey: getGetWorkspaceQueryKey() });
      say(`Recorded ${reference} in your Sales Book.`);
    } catch (err) {
      if (!current()) return;
      fail(describeError(err).message);
      void query.refetch();
    }
  }
  const contacts = book?.contacts.filter((p) => !p.archived) ?? [],
    items = book?.items.filter((i) => !i.archived) ?? [];
  return (
    <div className="grid min-w-0 gap-4 pb-4">
      {query.isError && (
        <p role="alert" className="text-sm">
          Saved details unavailable.{" "}
          <button
            type="button"
            className="inline-flex min-h-11 items-center underline"
            onClick={() => void query.refetch()}
          >
            Retry
          </button>
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {supported("documentNumber") &&
          !(form ? form.value.values.documentNumber : content.fields.documentNumber) && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={number}>
              Add automatic reference
            </button>
          )}
        <Link ref={salesLinkRef} className="btn btn-ghost btn-sm" href="/workspace/sales">
          Manage sales and contacts
        </Link>
        {linkedSale ? (
          <Link className="btn btn-ghost btn-sm" href="/workspace/sales">
            Linked in Sales Book ({linkedSale.reference})
          </Link>
        ) : canRecordInSalesBook ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={save.isPending || unsaved}
            title={unsaved ? "Save your document changes before recording it in Sales Book" : undefined}
            onClick={() => void recordInSalesBook()}
            data-testid="button-record-in-sales-book"
          >
            {save.isPending
              ? "Recording…"
              : unsaved
                ? "Save before recording in Sales Book"
                : "Record in Sales Book"}
          </button>
        ) : null}
      </div>
      {supported("recipientName") && contacts.length > 0 && (
        <label className="min-w-0">
          <span className="label">Fill recipient from a saved contact</span>
          <select value="" className="field" onChange={(e) => fillPerson(e.target.value)}>
            <option value="">Choose a contact</option>
            {contacts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {contactRoleLabels[c.contactType]}
              </option>
            ))}
          </select>
        </label>
      )}
      {table && items.length > 0 && (
        <label className="min-w-0">
          <span className="label">Add a saved product or service</span>
          <select value="" className="field" onChange={(e) => fillItem(e.target.value)}>
            <option value="">Choose an item</option>
            {items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {formatNaira(c.unitPriceKobo)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="border-t border-border pt-4">
        <p className="eyebrow">Your letterhead</p>
        {book?.stationery && (
          <button
            type="button"
            className="btn btn-ghost btn-sm mt-3"
            onClick={() => setBrand({ ...book.stationery, signatory: "" }, "Applied your saved letterhead.")}
          >
            Use saved letterhead
          </button>
        )}
        {existing && <Letterhead style={existing} />}
      </div>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="min-w-0">
          <span className="label">Layout</span>
          <select
            ref={layoutRef}
            className="field"
            value={existing?.layout ?? ""}
            onChange={(e) => {
              const layout = layouts.find((l) => l === e.target.value);
              if (layout) setBrand({ layout });
              else resetBrand();
            }}
          >
            <option value="">Original</option>
            <option value="classic">Classic rule</option>
            <option value="band">Colour band</option>
            <option value="letterhead">Centred letterhead</option>
          </select>
        </label>
        <label className="min-w-0">
          <span className="label">Brand colour</span>
          <select
            className="field"
            value={base.colour}
            onChange={(e) => {
              const colour = colours.find((c) => c === e.target.value);
              if (colour) setBrand({ colour });
            }}
          >
            {colours.map((c) => (
              <option key={c} value={c}>
                {colourLabels[c]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className="min-w-0">
        <span className="label">Business heading</span>
        <input
          className="field"
          value={base.heading}
          maxLength={160}
          onChange={(e) => setBrand({ heading: e.target.value })}
        />
      </label>
      <label className="min-w-0">
        <span className="label">Contact line or address</span>
        <input
          className="field"
          value={base.address}
          maxLength={300}
          onChange={(e) => setBrand({ address: e.target.value })}
        />
      </label>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <label className="min-w-0">
          <span className="label">Phone (optional)</span>
          <input
            className="field"
            value={base.phone ?? ""}
            maxLength={60}
            placeholder="0803 000 0000"
            onChange={(e) => setBrand({ phone: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Email (optional)</span>
          <input
            className="field"
            value={base.email ?? ""}
            maxLength={160}
            placeholder="billing@yourbusiness.ng"
            onChange={(e) => setBrand({ email: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Registration number (RC / BN, optional)</span>
          <input
            className="field"
            value={base.registrationNumber ?? ""}
            maxLength={80}
            placeholder="RC-000000"
            onChange={(e) => setBrand({ registrationNumber: e.target.value })}
          />
        </label>
        <label className="min-w-0">
          <span className="label">Tax ID (TIN, optional)</span>
          <input
            className="field"
            value={base.taxId ?? ""}
            maxLength={80}
            placeholder="00000000-0001"
            onChange={(e) => setBrand({ taxId: e.target.value })}
          />
        </label>
      </div>
      <label className="min-w-0">
        <span className="label">Default bank payment details (optional)</span>
        <textarea
          className="field min-h-20"
          value={base.bankInstructions ?? ""}
          maxLength={500}
          placeholder="Bank name, account number and account name for invoices and statements"
          onChange={(e) => setBrand({ bankInstructions: e.target.value })}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Saved letterhead details prefill new documents automatically and stay separate from your regulatory
        profile answers.
      </p>
      <BusinessLogoPicker
        logoRgb={base.logoRgb}
        helperText="PNG, JPEG or WebP up to 2 MB. Only a small copy is saved with the document. Previous versions keep their original design."
        onReadingChange={setReading}
        onSelect={(pixels) => setBrand({ logoRgb: pixels }, "Logo added to this document.")}
        onRemove={() => setBrand({ logoRgb: "" }, "Logo removed from this document.")}
        onError={fail}
      />
      <label className="min-w-0">
        <span className="label">Typed sign-off (optional)</span>
        <input
          ref={signatoryRef}
          className="field"
          placeholder="Name and role"
          maxLength={160}
          value={base.signatory}
          onChange={(e) => setBrand({ signatory: e.target.value })}
        />
      </label>
      <p className="text-xs text-muted-foreground">
        Adds “Prepared by” to this document. No signature is verified.
      </p>
      {book?.stationery?.signatory && !base.signatory && (
        <button
          className="btn btn-ghost btn-sm justify-self-start"
          type="button"
          onClick={() => {
            setBrand({ signatory: book.stationery!.signatory }, "Added your saved sign-off.");
            requestAnimationFrame(() => signatoryRef.current?.focus());
          }}
        >
          Include my saved sign-off here
        </button>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="btn btn-primary btn-sm"
          type="button"
          disabled={!book || !existing || reading || save.isPending}
          onClick={() => void remember()}
        >
          {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {save.isPending ? "Saving…" : "Save for reuse"}
        </button>
        {existing && (
          <button className="btn btn-ghost btn-sm" type="button" onClick={resetBrand}>
            Use original design
          </button>
        )}
      </div>
      {!existing && (
        <p className="text-xs text-muted-foreground">
          Choose a layout or enter your heading details to save a letterhead for reuse on future documents.
        </p>
      )}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <p className={message ? "text-sm" : "sr-only"} role="status">
        {message}
      </p>
    </div>
  );
}
