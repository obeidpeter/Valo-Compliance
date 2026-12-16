import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { serviceRowPolicy, workspaceRowPolicy } from "./valo-workspace-scope";
import { valoWorkspaces } from "./valo-workspaces";

/** Private customer bookkeeping. This is never a Valo checkout, merchant order or entitlement. */
export const valoBusinessRecords = pgTable(
  "valo_business_records",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => valoWorkspaces.id),
    kind: text("kind").notNull(),
    revision: integer("revision").notNull(),
    details: jsonb("details").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valo_business_record_revision").on(t.workspaceId, t.revision),
    index("valo_business_records_workspace_kind_idx").on(t.workspaceId, t.kind),
    index("valo_business_records_workspace_id_idx").on(t.workspaceId, t.id),
    uniqueIndex("valo_business_records_workspace_stationery_uniq")
      .on(t.workspaceId)
      .where(sql`${t.kind} = 'stationery'`),
    check("valo_business_record_revision_positive", sql`${t.revision} > 0`),
    check(
      "valo_business_record_kind",
      sql`${t.kind} IN ('contact','item','sale','payment','stationery','expense')`,
    ),
    check(
      "valo_business_record_detail",
      sql`jsonb_typeof(${t.details}) = 'object' AND octet_length(${t.details}::text) <= 98304`,
    ),
    workspaceRowPolicy(t.workspaceId),
    serviceRowPolicy(),
  ],
);
