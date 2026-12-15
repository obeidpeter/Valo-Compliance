import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { inArray } from "drizzle-orm";
import {
  db,
  pool,
  runInWorkspaceScope,
  valoWorkspaces,
  valoBusinessRecords,
  valoMemberships,
  valoEvents,
} from "@workspace/db";
import { resolveWorkspace, type WorkspaceActor } from "./valo-workspaces";
import { changeSalesBook, getSalesBook, getSalesSummary } from "./sales-book";

test(
  "Synthetic sales from quotation through receipt use the signed workspace, preserve snapshots and serialize simultaneous deposits",
  { skip: process.env.VALO_RUN_DB_TESTS !== "synthetic-development-only" },
  async () => {
    assert.notEqual(process.env.NODE_ENV, "production");
    assert.ok(!process.env.REPLIT_DEPLOYMENT);
    const a = await resolveWorkspace("synthetic-sales-a-" + randomUUID());
    const b = await resolveWorkspace("synthetic-sales-b-" + randomUUID());
    const ids = [a.workspaceId, b.workspaceId];
    const scoped = <T>(actor: WorkspaceActor, fn: () => Promise<T>) =>
      runInWorkspaceScope(actor.workspaceId, fn);
    const get = () => scoped(a, () => getSalesBook(a));
    const change = (data: object) => scoped(a, () => changeSalesBook(a, data));
    try {
      const first = await change({
        operation: "save_contact",
        expectedRevision: 0,
        name: "Synthetic shop",
        contactType: "customer",
      });
      const contactId = first.contacts[0]!.id;
      const second = await change({
        operation: "save_item",
        expectedRevision: 1,
        name: "Box",
        itemType: "product",
        unitPriceKobo: "20000",
      });
      const itemId = second.items[0]!.id;
      const inputs = {
        operation: "new_quote",
        contactId,
        issueDate: "2025-01-01",
        lines: [{ itemId, quantity: "2", description: "Box", unitPriceKobo: "20000" }],
      };
      await assert.rejects(
        scoped(b, () => changeSalesBook(b, { ...inputs, expectedRevision: 0 })),
        /not found/,
      );
      const quote = (await change({ ...inputs, expectedRevision: 2 })).sales[0]!;
      await change({ operation: "mark_sent", id: quote.id, expectedRevision: 3 });
      await change({ operation: "accept", id: quote.id, expectedRevision: 4 });
      const converted = await change({
        operation: "invoice_quote",
        id: quote.id,
        expectedRevision: 5,
        issueDate: "2025-01-02",
        dueDate: "2025-01-07",
      });
      assert.equal(converted.revision, 7);
      const sale = converted.sales.find((s) => s.kind === "invoice")!;
      assert.equal(sale.quoteId, quote.id);
      assert.equal(sale.totalKobo, "40000");
      await assert.rejects(
        change({ operation: "invoice_quote", id: quote.id, expectedRevision: 7, issueDate: "2025-01-02" }),
        /accepted/,
      );
      await change({ operation: "mark_sent", id: sale.id, expectedRevision: 7 });
      const pay = {
        operation: "payment",
        id: sale.id,
        expectedRevision: 8,
        amountKobo: "10000",
        reference: "synthetic-1",
        paidOn: "2025-01-03",
      };
      const both = await Promise.allSettled([change(pay), change(pay)]);
      assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
      assert.equal((await get()).payments.length, 1);
      assert.equal((await scoped(a, () => getSalesSummary(a))).outstandingKobo, "30000");
      const final = await change({
        ...pay,
        expectedRevision: 9,
        amountKobo: "30000",
        reference: "synthetic-2",
      });
      assert.equal(final.payments.length, 2);
      assert.notEqual(final.payments[0]!.receipt, final.payments[1]!.receipt);
      await change({
        operation: "save_contact",
        expectedRevision: 10,
        id: contactId,
        contactType: "both",
        name: "Renamed synthetic shop",
      });
      assert.equal((await get()).sales[0]!.customer, "Synthetic shop");
      assert.equal((await scoped(a, () => getSalesSummary(a))).outstandingKobo, "0");
      assert.equal((await scoped(b, () => getSalesBook(b))).revision, 0);
      // Drizzle queries are lazy. Start the query before leaving the signed scope.
      const readAll = (actor: WorkspaceActor) =>
        scoped(actor, () => db.select().from(valoBusinessRecords).execute());
      assert.equal((await readAll(a)).length, 6);
      assert.equal((await readAll(b)).length, 0);
    } finally {
      await db.delete(valoBusinessRecords).where(inArray(valoBusinessRecords.workspaceId, ids));
      await db.delete(valoEvents).where(inArray(valoEvents.workspaceId, ids));
      await db.delete(valoMemberships).where(inArray(valoMemberships.workspaceId, ids));
      await db.delete(valoWorkspaces).where(inArray(valoWorkspaces.id, ids));
      await pool.end();
    }
  },
);
