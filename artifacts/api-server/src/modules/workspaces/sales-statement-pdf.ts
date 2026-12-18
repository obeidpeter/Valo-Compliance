import { ExportCustomerStatementPdfBody, GetSalesBookResponse } from "@workspace/api-zod";
import { formatKobo } from "@workspace/valo-core/money";
import { hasCashPayment } from "@workspace/valo-core/sales";
import { renderDocument } from "../../lib/valo-render";
import { calendarDate } from "../../lib/valo-validation";
import { ValoProblem } from "../../platform/valo-problem";
import { getSalesBookInTx } from "./sales-book";
import { authorizeWorkspaceRead, savedBusinessName, type WorkspaceActor } from "./valo-workspaces";

function todayInLagos() {
  return new Date(Date.now() + 3600000).toISOString().slice(0, 10);
}

function statementDay(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[(m ?? 1) - 1] ?? ""} ${y}`;
}

export type StatementPdfModel = {
  title: string;
  filename: string;
  content: {
    fields: {
      issuerName: string;
      recipientName: string;
      documentNumber: string;
      issueDate: string;
      dueDate: string;
      notes: string;
    };
    blocks: {
      id: string;
      type: "paragraph" | "table";
      text: string;
      rows: string[][];
      headerRows?: 1;
    }[];
    selectedClauses: string[];
    formatting: {
      font: "sans";
      accent: "forest";
      stationery?: ReturnType<typeof GetSalesBookResponse.parse>["stationery"];
    };
  };
};

/** Pure builder for a customer statement PDF document model — testable without DB or network. */
export function buildCustomerStatementDocument(
  book: ReturnType<typeof GetSalesBookResponse.parse>,
  issuerName: string,
  input: { customerId: string; from?: string | undefined; until?: string | undefined },
  today: string,
): StatementPdfModel {
  const from = input.from?.trim() ?? "";
  const end = input.until?.trim() || today;
  if (from && !calendarDate(from)) throw new ValoProblem(400, "Check the start date.");
  if (!calendarDate(end) || end > today)
    throw new ValoProblem(400, "Choose an end date no later than today.");
  if (from && end < from) throw new ValoProblem(400, "Choose a start date on or before the end date.");

  const contact = book.contacts.find((c) => c.id === input.customerId);
  if (!contact) throw new ValoProblem(404, "This customer was not found in your workspace.");
  const hasSales = book.sales.some((s) => s.contactId === contact.id);
  if (contact.contactType === "supplier" && !hasSales) {
    throw new ValoProblem(400, "Choose a customer with sales records for a customer statement.");
  }

  const invoices = new Map(
    book.sales
      .filter((s) => s.kind === "invoice" && s.contactId === contact.id && s.status === "sent")
      .map((s) => [s.id, s]),
  );

  const entries = [
    ...[...invoices.values()].map((s) => ({
      kind: "invoice" as const,
      day: s.issueDate,
      label: `Invoice ${s.reference}`,
      amount: BigInt(s.totalKobo),
    })),
    ...book.payments
      .filter((p) => !p.voidReason && invoices.has(p.invoiceId))
      .flatMap((p) => {
        const invRef = invoices.get(p.invoiceId)!.reference;
        const items: { kind: "cash" | "wht"; day: string; label: string; amount: bigint }[] = [];
        if (hasCashPayment(p)) {
          items.push({
            kind: "cash",
            day: p.paidOn,
            label: `Receipt ${p.receipt} · ${invRef}`,
            amount: -BigInt(p.amountKobo),
          });
        }
        if (p.whtWithheldKobo && BigInt(p.whtWithheldKobo) > 0n) {
          const creditRef = p.whtCreditRef || (!hasCashPayment(p) ? p.receipt : "");
          items.push({
            kind: "wht",
            day: p.paidOn,
            label: `WHT credit${creditRef ? ` ${creditRef}` : ""} · ${invRef}`,
            amount: -BigInt(p.whtWithheldKobo),
          });
        }
        return items;
      }),
  ]
    .filter((e) => e.day <= end)
    .sort((a, b) => a.day.localeCompare(b.day) || Number(a.amount < 0n) - Number(b.amount < 0n));

  const opening = from ? entries.filter((e) => e.day < from).reduce((n, e) => n + e.amount, 0n) : 0n;
  const periodEntries = from ? entries.filter((e) => e.day >= from) : entries;
  let running = opening;
  let periodInvoiced = 0n;
  let periodReceived = 0n;
  let periodWithheld = 0n;
  const rows = periodEntries.map((e) => {
    if (e.kind === "invoice") periodInvoiced += e.amount;
    else if (e.kind === "cash") periodReceived -= e.amount;
    else periodWithheld -= e.amount;
    running += e.amount;
    return { ...e, running };
  });
  const closing = running;

  const sender = book.stationery?.heading?.trim() || issuerName.trim();
  const periodText = from ? `${statementDay(from)} to ${statementDay(end)}` : `Through ${statementDay(end)}`;
  const contactLine = [contact.contact?.trim(), contact.address?.trim()].filter(Boolean).join(" · ");

  const blocks: StatementPdfModel["content"]["blocks"] = [
    {
      id: "statement-period",
      type: "paragraph",
      text: `Statement period: ${periodText}` + (contactLine ? `\nCustomer details: ${contactLine}` : ""),
      rows: [],
    },
  ];

  const ledgerRows: string[][] = [];
  if (from) {
    ledgerRows.push([statementDay(from), "Opening balance", "", "", formatKobo(opening)]);
  }
  for (const row of rows) {
    ledgerRows.push([
      statementDay(row.day),
      row.label,
      row.amount > 0n ? formatKobo(row.amount) : "",
      row.amount < 0n ? formatKobo(-row.amount) : "",
      formatKobo(row.running),
    ]);
  }
  ledgerRows.push([statementDay(end), "Closing balance", "", "", formatKobo(closing)]);

  const headerRow = ["Date", "Entry", "Debit", "Credit", "Balance"];
  const maxRowsPerTable = 90;
  for (let i = 0; i < ledgerRows.length; i += maxRowsPerTable) {
    blocks.push({
      id: i === 0 ? "statement-ledger" : `statement-ledger-${i / maxRowsPerTable + 1}`,
      type: "table",
      text: "",
      rows: [headerRow, ...ledgerRows.slice(i, i + maxRowsPerTable)],
      headerRows: 1,
    });
  }

  const summaryRows: string[][] = [
    ["Summary", "Amount"],
    ["Invoiced in period", formatKobo(periodInvoiced)],
    ["Cash payments received", formatKobo(periodReceived)],
    ...(periodWithheld > 0n ? [["Withholding tax credits", formatKobo(periodWithheld)]] : []),
    [`Outstanding balance as at ${statementDay(end)}`, formatKobo(closing)],
  ];
  blocks.push({
    id: "statement-summary",
    type: "table",
    text: "",
    rows: summaryRows,
    headerRows: 1,
  });

  if (book.stationery?.bankInstructions?.trim()) {
    blocks.push({
      id: "statement-bank",
      type: "paragraph",
      text: `Payment details:\n${book.stationery.bankInstructions.trim()}`,
      rows: [],
    });
  }

  blocks.push({
    id: "statement-disclaimer",
    type: "paragraph",
    text: "From recorded invoices, cash payments and withholding tax credits. Excludes drafts, voided invoices and reversed payments.",
    rows: [],
  });

  const slug =
    contact.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48) || "customer";

  return {
    title: `Statement for ${contact.name}`.slice(0, 160),
    filename: `statement-${slug}-${end}.pdf`,
    content: {
      fields: {
        issuerName: sender.slice(0, 160),
        recipientName: contact.name.slice(0, 160),
        documentNumber: `STMT-${end}`,
        issueDate: end,
        dueDate: "",
        notes: "",
      },
      blocks,
      selectedClauses: [],
      formatting: {
        font: "sans",
        accent: "forest",
        ...(book.stationery ? { stationery: { ...book.stationery, signatory: "" } } : {}),
      },
    },
  };
}

/** Authorizes workspace read, reads the book in one short transaction, then renders the PDF outside any DB connection. */
export async function exportCustomerStatementPdf(actor: WorkspaceActor, raw: unknown) {
  const input = ExportCustomerStatementPdfBody.strict().parse(raw);
  const { db } = await import("@workspace/db");
  const { book, businessName } = await db.transaction(async (tx) => {
    await authorizeWorkspaceRead(tx, actor);
    const book = await getSalesBookInTx(tx, actor);
    const businessName = await savedBusinessName(tx, actor);
    return { book, businessName };
  });
  const model = buildCustomerStatementDocument(book, businessName, input, todayInLagos());
  const bytes = await renderDocument(
    { title: model.title, content: model.content },
    "pdf",
    1,
    "customer_statement",
  );
  return { bytes, filename: model.filename };
}
