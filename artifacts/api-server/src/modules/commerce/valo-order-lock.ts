import { and, eq } from "drizzle-orm";
import { valoOrders, type db } from "@workspace/db";
import { ValoProblem } from "../../platform/valo-problem";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The order, locked for update in the caller's transaction, and found only in the workspace when one is
 * given. Refunds and payment concerns lock an order through it: a customer's request with its workspace,
 * finance and the refund worker by the order's id alone.
 */
export async function orderLock(tx: Tx, id: string, workspaceId?: string) {
  const [row] = await tx
    .select()
    .from(valoOrders)
    .where(and(eq(valoOrders.id, id), ...(workspaceId ? [eq(valoOrders.workspaceId, workspaceId)] : [])))
    .for("update");
  if (!row) throw new ValoProblem(404, "Order not found.");
  return row;
}
