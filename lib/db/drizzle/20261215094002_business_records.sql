CREATE TABLE "valo_business_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"revision" integer NOT NULL,
	"details" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valo_business_record_revision_positive" CHECK ("valo_business_records"."revision" > 0),
	CONSTRAINT "valo_business_record_kind" CHECK ("valo_business_records"."kind" IN ('contact','item','sale','payment','stationery')),
	CONSTRAINT "valo_business_record_detail" CHECK (jsonb_typeof("valo_business_records"."details") = 'object' AND octet_length("valo_business_records"."details"::text) <= 98304)
);
--> statement-breakpoint
ALTER TABLE "valo_business_records" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valo_business_records" ADD CONSTRAINT "valo_business_records_workspace_id_valo_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."valo_workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "valo_business_record_revision" ON "valo_business_records" USING btree ("workspace_id","revision");--> statement-breakpoint
CREATE POLICY "valo_workspace_scope" ON "valo_business_records" AS PERMISSIVE FOR ALL TO "valo_workspace_scope" USING ("valo_business_records"."workspace_id" = (select valo_scope_workspace())) WITH CHECK ("valo_business_records"."workspace_id" = (select valo_scope_workspace()));--> statement-breakpoint
CREATE POLICY "valo_service" ON "valo_business_records" AS PERMISSIVE FOR ALL TO "valo_service" USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON public.valo_business_records TO valo_workspace_scope;
