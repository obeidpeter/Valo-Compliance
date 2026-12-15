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
function same(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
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
  const { db } = await import("@workspace/db");
  return db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    return salesSummary(decode(await read(tx, actor, true)), todayInLagos());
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
  const lines = source.map((line) => {
    if (!from && line.itemId)
      check(
        book.items.some((item) => item.id === line.itemId && !item.archived),
        "Choose an active item.",
      );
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
  const taken = (value: string) =>
    book.sales.some((s) => same(value, s.reference)) || book.payments.some((p) => same(p.receipt, value));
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
export function planSalesChange(book: Book, raw: unknown, today: string, stationeryId?: string): Write[] {
  const c = ChangeSalesBookBody.strict().parse(raw);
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
    return [{ kind: "stationery", id: stationeryId ?? randomUUID(), details: c.stationery }];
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
    check(!record.voidReason, "Voided records cannot be linked.");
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
  let receipt: string;
  do {
    receipt = "RCT-" + paidOn.slice(0, 4) + "-" + String(n++).padStart(4, "0");
  } while (
    book.sales.some((s) => same(receipt, s.reference)) ||
    book.payments.some((p) => same(receipt, p.receipt))
  );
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

export async function changeSalesBook(actor: WorkspaceActor, raw: unknown) {
  const {
    db,
    valoWorkspaces,
    valoBusinessRecords: t,
    valoDocuments: d,
    valoDocumentRevisions: r,
  } = await import("@workspace/db");
  const input = ChangeSalesBookBody.strict().parse(raw);
  check(!JSON.stringify(input).includes("\\u0000"), "Remove unsupported characters.");
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .select({ id: valoWorkspaces.id })
      .from(valoWorkspaces)
      .where(eq(valoWorkspaces.id, actor.workspaceId))
      .for("update");
    if (!workspace) throw new ValoProblem(404, "Your workspace was not found.");
    await authorizeWorkspaceWrite(tx, actor);
    await limitWorkspaceWrite(tx, actor, "document");
    const rows = await read(tx, actor);
    const book = decode(rows);
    const writes = planSalesChange(
      book,
      input,
      todayInLagos(),
      rows.find((row) => row.kind === "stationery")?.id,
    );
    if (input.operation === "link_document" && input.documentId) {
      const number =
        book.sales.find((s) => s.id === input.id)?.reference ??
        book.payments.find((p) => p.id === input.id)?.receipt;
      const [matching] = await tx
        .select({ id: d.id })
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
            sql`${r.content}->'fields'->>'documentNumber'=${number}`,
          ),
        );
      check(matching, "Choose a document in this workspace with the same reference.");
    }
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
    const updated = decode(rows);
    if (Buffer.byteLength(JSON.stringify(updated)) > maxBytes)
      throw new ValoProblem(409, "This workspace has reached its storage limit for business records.");
    return updated;
  });
}
