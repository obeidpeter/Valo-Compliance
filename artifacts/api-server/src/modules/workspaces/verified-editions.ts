import { sql } from "drizzle-orm";
import type { WorkspaceActor } from "./valo-workspaces";

/** Purchased editions backed by a verified payment and the order's recorded licence and terms. */
export function verifiedEditions(actor: WorkspaceActor) {
  return sql`select e.content_version_id as edition, bool_or(o.carries_to_later_editions is not false) as carries
    from public.valo_entitlements e
    join public.valo_orders o on o.id = e.order_id and o.workspace_id = e.workspace_id
    where e.workspace_id = ${actor.workspaceId}::uuid and e.status = 'active'
      and o.status = 'verified_success' and length(o.provider_transaction_id) > 0
      and public.valo_order_terms_hold(o.id, e.content_version_id)
    group by e.content_version_id`;
}
