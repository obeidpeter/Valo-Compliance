import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { db, valoBusinessRecords } from "@workspace/db";
import { ChangeSalesBookBody, GetSalesBookResponse } from "@workspace/api-zod";
import { lineTotal } from "@workspace/valo-core/money";
import { paymentTotals, saleBalance, salesSummary, validLogoPixels } from "@workspace/valo-core/sales";
import { calendarDate } from "../../lib/valo-validation";
import { ValoProblem } from "../../platform/valo-problem";
import {
  authorizeWorkspaceRead,
  authorizeWorkspaceWrite,
  limitWorkspaceWrite,
  recordWorkspaceEvent,
  type WorkspaceActor,
} from "./valo-workspaces";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Book = z.infer<typeof GetSalesBookResponse>;
type Change = z.infer<typeof ChangeSalesBookBody>;
type Sale = Book["sales"][number];
type Entry = Pick<typeof valoBusinessRecords.$inferSelect, "kind" | "id" | "revision" | "details">;
type Kind = "contact" | "item" | "sale" | "payment" | "stationery";
type Write = { kind: Kind; id: string; details: object };
const maxEntries = 3000;
const maxBytes = 6 * 1024 * 1024;
function todayInLagos() {
  return new Date(Date.now() + 3600000).toISOString().slice(0, 10);
}
function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ValoProblem(400, message);
}
function required(input: string | undefined, label: string) {
  const value = input?.trim();
  check(value, "Enter " + label + ".");
  return value;
}
function hasNulCharacter(value: unknown): boolean {
  if (typeof value === "string") return value.includes("\u0000");
  if (Array.isArray(value)) return value.some(hasNulCharacter);
  if (value && typeof value === "object") return Object.values(value).some(hasNulCharacter);
  return false;
}
function normalizeRef(value: string) {
  return value.trim().toLowerCase();
}
function same(a: string, b: string) {
  return normalizeRef(a) === normalizeRef(b);
}
function exists<T>(entry: T | undefined): T {
  if (!entry) throw new ValoProblem(404, "This record was not found in your workspace.");
  return entry;
}

function decode(rows: Entry[]): Book {
  const list = (kind: Kind) => rows.filter((r) => r.kind === kind).map((r) => r.details);
  return GetSalesBookResponse.parse({
    revision: rows.at(-1)?.revision ?? 0,
    contacts: list("contact"),
    items: list("item"),
    sales: list("sale"),
    payments: list("payment"),
    stationery: list("stationery")[0],
  });
}
async function read(tx: Tx, actor: WorkspaceActor, summary = false) {
  const { valoBusinessRecords: t } = await import("@workspace/db");
  return tx
    .select({ kind: t.kind, id: t.id, revision: t.revision, details: t.details })
    .from(t)
    .where(
      and(eq(t.workspaceId, actor.workspaceId), summary ? inArray(t.kind, ["sale", "payment"]) : undefined),
    )
    .orderBy(asc(t.revision));
}
export async function getSalesBook(actor: WorkspaceActor) {
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    return decode(await read(tx, actor));
  });
}
export async function getSalesSummary(actor: WorkspaceActor) {
  const { db, valoBusinessRecords: t } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const rows = await tx
      .select({
        kind: t.kind,
        saleId: sql<string | null>`${t.details}->>'id'`,
        saleKind: sql<string | null>`${t.details}->>'kind'`,
        status: sql<string | null>`${t.details}->>'status'`,
        totalKobo: sql<string | null>`${t.details}->>'totalKobo'`,
        issueDate: sql<string | null>`${t.details}->>'issueDate'`,
        dueDate: sql<string | null>`${t.details}->>'dueDate'`,
        invoiceId: sql<string | null>`${t.details}->>'invoiceId'`,
        amountKobo: sql<string | null>`${t.details}->>'amountKobo'`,
        paidOn: sql<string | null>`${t.details}->>'paidOn'`,
        voidReason: sql<string | null>`${t.details}->>'voidReason'`,
      })
      .from(t)
      .where(and(eq(t.workspaceId, actor.workspaceId), inArray(t.kind, ["sale", "payment"])));
    const sales: Parameters<typeof salesSummary>[0]["sales"][number][] = [];
    const payments: Parameters<typeof salesSummary>[0]["payments"][number][] = [];
    for (const row of rows) {
      if (row.kind === "sale" && row.saleId && row.saleKind && row.status && row.totalKobo && row.issueDate) {
        sales.push({
          id: row.saleId,
          kind: row.saleKind as "quotation" | "invoice",
          status: row.status as "draft" | "sent" | "accepted" | "declined" | "converted" | "void",
          totalKobo: row.totalKobo,
          issueDate: row.issueDate,
          dueDate: row.dueDate ?? "",
        });
      } else if (row.kind === "payment" && row.invoiceId && row.amountKobo && row.paidOn && !row.voidReason) {
        payments.push({
          invoiceId: row.invoiceId,
          amountKobo: row.amountKobo,
          paidOn: row.paidOn,
        });
      }
    }
    return salesSummary({ sales, payments }, todayInLagos());
  });
}

function createSale(book: Book, c: Change, from?: Sale): Sale {
  const kind = c.operation === "new_quote" ? "quotation" : "invoice";
  const contact = from ?? exists(book.contacts.find((p) => p.id === c.contactId));
  if ("archived" in contact)
    check(!contact.archived && contact.contactType !== "supplier", "Choose an active customer.");
  const issueDate = required(c.issueDate, "the issue date");
  const dueDate = c.dueDate ?? "";
  check(
    calendarDate(issueDate) && (!dueDate || (calendarDate(dueDate) && dueDate >= issueDate)),
    "Check the dates. A due date cannot come before the issue date.",
  );
  check(!from || issueDate >= from.issueDate, "The invoice cannot predate its quotation.");
  const source = from?.lines ?? c.lines;
  check(source?.length, "Add an item to the sale.");
  const activeItems = from ? null : new Set(book.items.filter((i) => !i.archived).map((i) => i.id));
  const lines = source.map((line) => {
    if (activeItems && line.itemId) check(activeItems.has(line.itemId), "Choose an active item.");
    return { ...line, description: required(line.description, "an item description") };
  });
  let total = 0n;
  try {
    for (const line of lines) total += lineTotal(line.quantity, line.unitPriceKobo);
  } catch {
    throw new ValoProblem(
      400,
      "Use positive quantities with up to three decimal places and check the prices.",
    );
  }
  check(total > 0n && total < 10n ** 18n, "Enter a positive total below ₦10,000,000,000,000,000.");
  const prefix = kind === "quotation" ? "QUO" : "INV";
  let number = book.sales.filter((s) => s.kind === kind).length + 1;
  const takenRefs = new Set<string>();
  for (const s of book.sales) takenRefs.add(normalizeRef(s.reference));
  for (const p of book.payments) takenRefs.add(normalizeRef(p.receipt));
  const taken = (value: string) => takenRefs.has(normalizeRef(value));
  let reference = c.reference?.trim();
  if (!reference) {
    do {
      reference = prefix + "-" + issueDate.slice(0, 4) + "-" + String(number++).padStart(4, "0");
    } while (taken(reference));
  }
  check(
    !taken(reference),
    "This reference is already in use. Choose another or leave it blank for automatic numbering.",
  );
  return {
    id: randomUUID(),
    kind,
    reference,
    contactId: "contactId" in contact ? contact.contactId : contact.id,
    customer: "customer" in contact ? contact.customer : contact.name,
    issueDate,
    dueDate,
    lines,
    totalKobo: String(total),
    status: "draft",
    ...(from ? { quoteId: from.id } : {}),
  };
}

/** Only customer assertions. No provider calls, delivery, inferred payment or entitlement changes.
 * A reference, price and display name are snapshots. Editing the directory cannot change a sale. */
export function planSalesChange(
  book: Book,
  raw: unknown,
  today: string,
  stationeryId?: string,
  parsed?: Change,
): Write[] {
  const c = parsed ?? ChangeSalesBookBody.strict().parse(raw);
  if (c.expectedRevision !== book.revision)
    throw new ValoProblem(
      409,
      "The sales book changed. Refresh it and check the latest records before trying again.",
      book.revision,
    );
  const entry = (kind: Kind, details: { id: string } & object): Write => ({ kind, id: details.id, details });
  const contact = book.contacts.find((p) => p.id === c.id);
  const item = book.items.find((p) => p.id === c.id);
  const payment = book.payments.find((p) => p.id === c.id);
  const operation = c.operation;
  if (operation === "save_contact") {
    if (c.id) exists(contact);
    check(c.contactType, "Choose customer or supplier.");
    const value = {
      id: c.id ?? randomUUID(),
      contactType: c.contactType,
      name: required(c.name, "the contact name"),
      contact: c.contact?.trim() ?? "",
      address: c.address?.trim() ?? "",
      archived: contact?.archived ?? false,
    };
    return [entry("contact", value)];
  }
  if (operation === "save_item") {
    if (c.id) exists(item);
    check(c.itemType && c.unitPriceKobo, "Choose product or service and enter its price.");
    const value = {
      id: c.id ?? randomUUID(),
      itemType: c.itemType,
      name: required(c.name, "the item name"),
      unitPriceKobo: c.unitPriceKobo,
      archived: item?.archived ?? false,
    };
    return [entry("item", value)];
  }
  if (operation === "archive" || operation === "restore") {
    const value = { ...exists(contact ?? item), archived: operation === "archive" };
    return [entry(contact ? "contact" : "item", value)];
  }
  if (operation === "stationery") {
    check(
      c.stationery && validLogoPixels(c.stationery.logoRgb),
      "Choose a valid business logo or clear the logo.",
    );
    const cleaned = {
      ...c.stationery,
      heading: c.stationery.heading.trim(),
      address: c.stationery.address.trim(),
      signatory: c.stationery.signatory.trim(),
    };
    return [{ kind: "stationery", id: stationeryId ?? randomUUID(), details: cleaned }];
  }
  if (operation === "new_invoice" || operation === "new_quote") return [entry("sale", createSale(book, c))];
  if (operation === "reverse") {
    const p = exists(payment);
    check(!p.voidReason, "This payment has already been reversed.");
    const value = { ...p, voidReason: required(c.reason, "a reason for reversing the entry") };
    return [entry("payment", value)];
  }
  if (operation === "link_document") {
    const record = exists(payment ?? book.sales.find((s) => s.id === c.id));
    check(c.documentId && !record.documentId, "Choose an unlinked record and a saved document.");
    check(
      !record.voidReason && (!("status" in record) || record.status !== "void"),
      "Voided records cannot be linked.",
    );
    check(
      !book.sales.some((s) => s.documentId === c.documentId) &&
        !book.payments.some((p) => p.documentId === c.documentId),
      "This document is already linked to another sales record.",
    );
    const value = { ...record, documentId: c.documentId };
    return [entry(payment ? "payment" : "sale", value)];
  }
  const sale = exists(book.sales.find((s) => s.id === c.id));
  function update(status: Sale["status"]) {
    const value = { ...sale, status };
    return entry("sale", value);
  }
  if (operation === "mark_sent") {
    check(sale.status === "draft", "Only a draft can be marked as sent.");
    check(sale.issueDate <= today, "Check the issue date before marking this as sent.");
    return [update("sent")];
  }
  if (operation === "accept" || operation === "decline") {
    check(
      sale.kind === "quotation" && sale.status === "sent",
      "Choose a quotation that is awaiting a decision.",
    );
    return [update(operation === "accept" ? "accepted" : "declined")];
  }
  if (operation === "invoice_quote") {
    check(
      sale.kind === "quotation" && sale.status === "accepted",
      "Only an accepted quotation can become an invoice.",
    );
    return [update("converted"), entry("sale", createSale(book, c, sale))];
  }
  const state = saleBalance(sale, paymentTotals(book.payments), today);
  if (operation === "void_sale") {
    check(
      sale.status !== "converted" && sale.status !== "void" && state.received === 0n,
      "Reverse any payments first. Converted or voided records cannot be voided.",
    );
    const value = {
      ...sale,
      status: "void",
      voidReason: required(c.reason, "a reason for voiding the entry"),
    };
    const source = book.sales.find((s) => s.id === sale.quoteId && s.status === "converted");
    const previous = source ? { ...source, status: "accepted" } : undefined;
    return [entry("sale", value), ...(previous ? [entry("sale", previous)] : [])];
  }
  check(operation === "payment" && state.issued, "Mark the invoice as sent before recording payment.");
  const amountKobo = required(c.amountKobo, "the amount received");
  check(
    BigInt(amountKobo) > 0n && BigInt(amountKobo) <= state.balance,
    "Enter a positive amount no higher than the unpaid balance.",
  );
  const paidOn = required(c.paidOn, "the date received");
  check(
    calendarDate(paidOn) && paidOn >= sale.issueDate && paidOn <= today,
    "Choose a payment date from the issue date through today.",
  );
  const reference = required(c.reference, "a payment reference");
  check(
    !book.payments.some((p) => !p.voidReason && p.invoiceId === sale.id && same(p.reference, reference)),
    "That reference is already recorded for this invoice.",
  );
  let n = book.payments.length + 1;
  const takenReceipts = new Set<string>();
  for (const s of book.sales) takenReceipts.add(normalizeRef(s.reference));
  for (const p of book.payments) takenReceipts.add(normalizeRef(p.receipt));
  let receipt: string;
  do {
    receipt = "RCT-" + paidOn.slice(0, 4) + "-" + String(n++).padStart(4, "0");
  } while (takenReceipts.has(normalizeRef(receipt)));
  const value = {
    id: randomUUID(),
    invoiceId: sale.id,
    amountKobo,
    paidOn,
    reference,
    receipt,
    balanceAfterKobo: String(state.balance - BigInt(amountKobo)),
  };
  return [entry("payment", value)];
}

const exemptFromByteCap = new Set<Change["operation"]>([
  "void_sale",
  "reverse",
  "accept",
  "decline",
  "mark_sent",
  "archive",
  "restore",
  "link_document",
]);

function guidedTemplateId(content: unknown): string | null {
  if (!content || typeof content !== "object") return null;
  const rec = content as {
    formAnswers?: { templateId?: unknown } | null;
    blocks?: { id?: unknown }[];
  };
  if (typeof rec.formAnswers?.templateId === "string" && rec.formAnswers.templateId)
    return rec.formAnswers.templateId;
  if (Array.isArray(rec.blocks)) {
    for (const block of rec.blocks) {
      if (typeof block?.id === "string") {
        const match = /^valo-guided-v[12]:(TPL-\d+):/.exec(block.id);
        if (match) return match[1]!;
      }
    }
  }
  return null;
}

export async function changeSalesBook(actor: WorkspaceActor, raw: unknown) {
  const {
    db,
    valoWorkspaces,
    valoBusinessRecords: t,
    valoDocuments: d,
    valoDocumentRevisions: r,
  } = await import("@workspace/db");
  const input = ChangeSalesBookBody.strict().parse(raw);
  check(!hasNulCharacter(input), "Remove unsupported characters.");
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ id: valoWorkspaces.id })
      .from(valoWorkspaces)
      .where(eq(valoWorkspaces.id, actor.workspaceId))
      .for("update");
    if (!workspace) throw new ValoProblem(404, "Your workspace was not found.");
    await authorizeWorkspaceWrite(tx, actor);
    const rows = await read(tx, actor);
    const book = decode(rows);
    const writes = planSalesChange(
      book,
      input,
      todayInLagos(),
      rows.find((row) => row.kind === "stationery")?.id,
      input,
    );
    if (input.operation === "link_document" && input.documentId) {
      const targetSale = book.sales.find((s) => s.id === input.id);
      const targetPayment = book.payments.find((p) => p.id === input.id);
      const number = targetSale?.reference ?? targetPayment?.receipt ?? "";
      const [matching] = await tx
        .select({ id: d.id, content: r.content })
        .from(d)
        .innerJoin(
          r,
          and(
            eq(r.documentId, d.id),
            eq(r.revision, d.currentRevision),
            eq(r.workspaceId, actor.workspaceId),
          ),
        )
        .where(
          and(
            eq(d.id, input.documentId),
            eq(d.workspaceId, actor.workspaceId),
            sql`lower(btrim(${r.content}->'fields'->>'documentNumber')) = lower(btrim(${number}))`,
          ),
        );
      check(matching, "Choose a document in this workspace with the same reference.");
      const templateId = guidedTemplateId(matching.content);
      if (templateId) {
        const expectedTemplate = targetPayment
          ? "TPL-03"
          : targetSale?.kind === "quotation"
            ? "TPL-02"
            : "TPL-01";
        check(templateId === expectedTemplate, "Choose a document matching this record type and reference.");
      }
    }
    await limitWorkspaceWrite(tx, actor, "document");
    let revision = book.revision;
    for (const write of writes) {
      const index = rows.findIndex((r) => r.id === write.id);
      const record = { ...write, revision: ++revision };
      if (index >= 0) {
        await tx
          .update(t)
          .set({ revision, details: write.details, updatedAt: new Date() })
          .where(and(eq(t.workspaceId, actor.workspaceId), eq(t.id, write.id), eq(t.kind, write.kind)));
        rows.splice(index, 1);
      } else {
        if (rows.length >= maxEntries)
          throw new ValoProblem(409, "This workspace has reached its limit for business records.");
        await tx.insert(t).values({ ...record, workspaceId: actor.workspaceId });
      }
      rows.push(record);
      await recordWorkspaceEvent(tx, actor, "business." + input.operation, write.id, revision);
    }
    const list = (kind: Kind) => rows.filter((row) => row.kind === kind).map((row) => row.details);
    const updated = {
      revision: rows.at(-1)?.revision ?? 0,
      contacts: list("contact"),
      items: list("item"),
      sales: list("sale"),
      payments: list("payment"),
      ...(list("stationery")[0] ? { stationery: list("stationery")[0] } : {}),
    } as Book;
    if (!exemptFromByteCap.has(input.operation) && Buffer.byteLength(JSON.stringify(updated)) > maxBytes)
      throw new ValoProblem(409, "This workspace has reached its storage limit for business records.");
    return updated;
  });
}
