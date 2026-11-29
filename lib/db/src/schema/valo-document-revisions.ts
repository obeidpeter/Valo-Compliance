import {
  pgTable,
  uuid,
  text,
  integer,
  jsonb,
  timestamp,
  uniqueIndex,
  index,
  foreignKey,
} from "drizzle-orm/pg-core";
import { workspaceRowPolicy, serviceRowPolicy } from "./valo-workspace-scope";
import { createInsertSchema } from "drizzle-zod";
import { valoDocuments } from "./valo-documents";
import { valoWorkspaces } from "./valo-workspaces";

export const valoDocumentRevisions = pgTable(
  "valo_document_revisions",
  {
    id: uuid("id").primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => valoWorkspaces.id),
    documentId: uuid("document_id")
      .notNull()
      .references(() => valoDocuments.id),
    revision: integer("revision").notNull(),
    title: text("title").notNull(),
    content: jsonb("content").notNull().$type<Record<string, unknown>>(),
    contentHash: text("content_hash").notNull(),
    actorId: text("actor_id").notNull(),
    origin: text("origin").notNull().default("manual"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("valo_document_revision_unique").on(t.documentId, t.revision),
    uniqueIndex("valo_revision_document_workspace_unique").on(t.id, t.documentId, t.workspaceId),
    foreignKey({
      columns: [t.documentId, t.workspaceId],
      foreignColumns: [valoDocuments.id, valoDocuments.workspaceId],
    }),
    index("valo_revisions_workspace_idx").on(t.workspaceId),
    workspaceRowPolicy(t.workspaceId),
    serviceRowPolicy(),
  ],
);
export const insertValoRevisionSchema = createInsertSchema(valoDocumentRevisions);
export type ValoDocumentRevision = typeof valoDocumentRevisions.$inferSelect;
