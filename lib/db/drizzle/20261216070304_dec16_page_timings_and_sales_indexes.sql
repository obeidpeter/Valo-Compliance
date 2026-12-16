ALTER TABLE "valo_page_timings" DROP CONSTRAINT "valo_page_timings_page_check";--> statement-breakpoint
CREATE INDEX "valo_business_records_workspace_kind_idx" ON "valo_business_records" USING btree ("workspace_id","kind");--> statement-breakpoint
CREATE INDEX "valo_business_records_workspace_id_idx" ON "valo_business_records" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "valo_business_records_workspace_stationery_uniq" ON "valo_business_records" USING btree ("workspace_id") WHERE "valo_business_records"."kind" = 'stationery';--> statement-breakpoint
ALTER TABLE "valo_page_timings" ADD CONSTRAINT "valo_page_timings_page_check" CHECK ("valo_page_timings"."page" ~ '^/[a-z0-9-]{0,60}(/[*])?$');