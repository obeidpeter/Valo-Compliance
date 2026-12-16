import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getGetSalesBookQueryKey,
  getGetWorkspaceQueryKey,
  useGetSalesBook,
  useChangeSalesBook,
  type CanonicalDocument,
  type DocumentStationery,
} from "@workspace/api-client-react";
import { STATIONERY_COLOURS } from "@workspace/valo-core/sales";
import { formatNaira } from "@/lib/format";
import { applyCustomerDetailsToGuided } from "@/lib/guided-prefill";
import { describeError } from "@/lib/describe-error";
import type { documentAnswers } from "@/lib/form-view";
import { useAccountEpoch } from "./account-epoch-context";
import { Letterhead, readLogo } from "./letterhead";

type Form = NonNullable<ReturnType<typeof documentAnswers>>;
type Props = {
  content: CanonicalDocument;
  id: string;
  form: Form | null;
  update: (content: CanonicalDocument) => void;
  answer: (data: Form["value"]) => void;
};
const colours = Object.keys(STATIONERY_COLOURS) as DocumentStationery["colour"][];
const colourLabels: Record<DocumentStationery["colour"], string> = {
  forest: "Forest",
  ink: "Ink",
  navy: "Navy",
  plum: "Plum",
  terracotta: "Terracotta",
  teal: "Teal",
};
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
    ? `Letterhead: ${colourLabels[st.colour]} · ${st.layout}`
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

function Tools({ content, id, form, update, answer }: Props) {
  const qc = useQueryClient(),
    current = useAccountEpoch();
  const query = useGetSalesBook({ query: { queryKey: getGetSalesBookQueryKey(), staleTime: 30000 } });
  const save = useChangeSalesBook();
  const [message, say] = useState("");
  const [error, fail] = useState("");
  const [reading, setReading] = useState(false);
  const reader = useRef(0);
  const salesLinkRef = useRef<HTMLAnchorElement>(null);
  const layoutRef = useRef<HTMLSelectElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const signatoryRef = useRef<HTMLInputElement>(null);
  useEffect(
    () => () => {
      reader.current++;
    },
    [],
  );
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
  const latest = useRef(setBrand);
  latest.current = setBrand;
  function resetBrand() {
    reader.current++;
    setReading(false);
    const { stationery: _removed, ...formatting } = content.formatting;
    update({ ...content, formatting });
    say("This document now uses the standard design.");
    requestAnimationFrame(() => layoutRef.current?.focus());
  }
  async function upload(file: File) {
    const token = ++reader.current;
    setReading(true);
    fail("");
    try {
      const pixels = await readLogo(file);
      if (token === reader.current && current()) {
        latest.current({ logoRgb: pixels }, "Logo added to this document.");
      }
    } catch {
      if (token === reader.current)
        fail("Choose a PNG, JPEG or WebP under 2 MB and no larger than 4,096 pixels on each side.");
    } finally {
      if (token === reader.current) setReading(false);
    }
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
      unitPriceKobo: item.unitPriceKobo,
    };
    answer({ ...form.value, tables: { ...form.value.tables, items: rows } });
    say("Item added. Check the quantity and choose its unit in the form.");
  }
  function number() {
    const prefix =
      ({ "TPL-01": "INV", "TPL-02": "QUO", "TPL-03": "RCT" } as Record<string, string>)[
        form?.value.templateId ?? ""
      ] ?? "DOC";
    const documentNumber = prefix + "-" + id.replaceAll("-", "").slice(0, 12).toUpperCase();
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
      <label className="min-w-0">
        <span className="label">Business logo (optional)</span>
        <input
          ref={logoInputRef}
          data-testid="upload-logo"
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
      <p className="text-xs text-muted-foreground">
        {reading
          ? "Preparing logo…"
          : "PNG, JPEG or WebP up to 2 MB. Only a small copy is saved with the document. Previous versions keep their original design."}
      </p>
      {base.logoRgb && (
        <button
          type="button"
          className="btn btn-ghost btn-sm justify-self-start"
          onClick={() => {
            setBrand({ logoRgb: "" }, "Logo removed from this document.");
            requestAnimationFrame(() => logoInputRef.current?.focus());
          }}
        >
          Remove logo
        </button>
      )}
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
          Save for reuse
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
