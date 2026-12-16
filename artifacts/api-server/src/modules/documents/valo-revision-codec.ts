import type { z } from "zod";
import { CreateDocumentBody } from "@workspace/api-zod";
import { isDeepStrictEqual } from "node:util";
type CanonicalDocument = z.infer<typeof CreateDocumentBody>;
/** V2 is explicitly domain-separated; old documents still use frozen V1 bytes.
 * The persisted extension fields identify V2 without changing historic rows. */
export function serializeRevision(input: CanonicalDocument): string {
  const m = input.content.financialInput;
  const c = input.content;
  // A form document (forms v2) holds parts V1 never had: its answers, chosen passages, headings and
  // header rows. So does a typed document whose table has a heading row. Each is hashed as V2, so no
  // V1 hash changes.
  const formDocument =
    c.formAnswers !== undefined ||
    c.selectedClauses.length > 0 ||
    c.blocks.some((b) => b.type === "heading" || b.level !== undefined || b.headerRows !== undefined);
  const extended =
    c.formatting.stationery !== undefined ||
    formDocument ||
    (!!m &&
      ([
        "deliveryKobo",
        "discountPercent",
        "taxPercent",
        "taxBaseKobo",
        "currency",
        "requestedTotalKobo",
        "disputedKobo",
        "optionalLines",
        "contingencyPercent",
        "customerBudgetCeilingKobo",
      ].some((key) => (m as unknown as Record<string, unknown>)[key] !== undefined) ||
        m.lines.some((l) => l.currency !== undefined) ||
        m.paymentRecord?.duplicatesConfirmed !== undefined));
  if (!extended) return serializeRevisionV1(input);
  const data = JSON.parse(JSON.stringify(input)),
    validated = JSON.parse(JSON.stringify(CreateDocumentBody.parse(input)));
  if (!isDeepStrictEqual(data, validated)) throw Error("UNSUPPORTED_REVISION_MODEL_VERSION");
  const stable = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(stable)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, x]) => [k, stable(x)]),
          )
        : v;
  // Brand pixels, layout and the explicitly included signatory are part of this revision.
  const domain = c.formatting.stationery ? "valo-document-revision-v3" : "valo-document-revision-v2";
  return domain + "\n" + JSON.stringify(stable(validated));
}
/** Frozen write-time v1 ordering, independent of Zod's enumeration/default
 * implementation and JSONB key order. A future model extension needs an
 * explicit new codec/version, not a rewrite of historic hashes. */
export function serializeRevisionV1(input: CanonicalDocument): string {
  const c = input.content,
    f = c.fields,
    m = c.financialInput;
  const fields = {
    issuerName: f.issuerName,
    recipientName: f.recipientName,
    documentNumber: f.documentNumber,
    issueDate: f.issueDate,
    dueDate: f.dueDate,
    notes: f.notes,
  };
  const content = {
    fields,
    blocks: c.blocks.map((b) => ({ id: b.id, type: b.type, text: b.text, rows: b.rows })),
    selectedClauses: c.selectedClauses,
    ...(m
      ? {
          financialInput: {
            kind: m.kind,
            lines: m.lines.map((l) => ({
              description: l.description,
              quantity: l.quantity,
              unitPriceKobo: l.unitPriceKobo,
            })),
            taxAmountKobo: m.taxAmountKobo,
            taxLabel: m.taxLabel,
            discountKobo: m.discountKobo,
            amountDueKobo: m.amountDueKobo,
            ...(m.paymentRecord
              ? {
                  paymentRecord: {
                    invoiceAmountKobo: m.paymentRecord.invoiceAmountKobo,
                    payments: m.paymentRecord.payments.map((p) => ({
                      reference: p.reference,
                      amountKobo: p.amountKobo,
                    })),
                  },
                }
              : {}),
          },
        }
      : {}),
    formatting: { font: c.formatting.font, accent: c.formatting.accent },
  };
  const serialized = JSON.stringify({ title: input.title, content });
  if (!isDeepStrictEqual(JSON.parse(serialized), JSON.parse(JSON.stringify(input))))
    throw Error("UNSUPPORTED_REVISION_MODEL_VERSION");
  return serialized;
}
