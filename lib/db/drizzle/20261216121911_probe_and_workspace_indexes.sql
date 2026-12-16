CREATE INDEX "valo_security_signals_kind_window_idx" ON "valo_security_signals" USING btree ("kind","window_started_at");--> statement-breakpoint
CREATE INDEX "valo_task_workspace_due_idx" ON "valo_tasks" USING btree ("workspace_id","due_date","created_at");--> statement-breakpoint
CREATE INDEX "valo_orders_created_idx" ON "valo_orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "valo_refund_requests_created_idx" ON "valo_refund_requests" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "valo_refund_requests_authorised_idx" ON "valo_refund_requests" USING btree ("authorised_at");--> statement-breakpoint
CREATE INDEX "valo_workspace_exports_created_idx" ON "valo_workspace_exports" USING btree ("created_at");