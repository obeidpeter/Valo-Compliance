CREATE TABLE "valo_drafting_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"attempt" smallint NOT NULL,
	"day" date NOT NULL,
	"input_bound" integer NOT NULL,
	"reserved_nano" bigint NOT NULL,
	"charged_nano" bigint,
	"status" text NOT NULL,
	"setting_id" uuid NOT NULL,
	"response_id" text,
	"model" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "valo_drafting_attempts_attempt_check" CHECK ("valo_drafting_attempts"."attempt" IN (1, 2)),
	CONSTRAINT "valo_drafting_attempts_status_check" CHECK ("valo_drafting_attempts"."status" IN ('dispatched', 'settled', 'unknown', 'exceeded')),
	CONSTRAINT "valo_drafting_attempts_input_bound_check" CHECK ("valo_drafting_attempts"."input_bound" BETWEEN 4096 AND 400000),
	CONSTRAINT "valo_drafting_attempts_reserved_check" CHECK ("valo_drafting_attempts"."reserved_nano" > 0),
	CONSTRAINT "valo_drafting_attempts_receipt_check" CHECK (("valo_drafting_attempts"."status" IN ('settled', 'exceeded')) = ("valo_drafting_attempts"."charged_nano" IS NOT NULL AND "valo_drafting_attempts"."response_id" IS NOT NULL AND "valo_drafting_attempts"."input_tokens" IS NOT NULL AND "valo_drafting_attempts"."output_tokens" IS NOT NULL AND "valo_drafting_attempts"."model" IS NOT NULL)),
	CONSTRAINT "valo_drafting_attempts_settled_check" CHECK ("valo_drafting_attempts"."status" <> 'settled' OR "valo_drafting_attempts"."charged_nano" <= "valo_drafting_attempts"."reserved_nano"),
	CONSTRAINT "valo_drafting_attempts_finished_check" CHECK (("valo_drafting_attempts"."status" = 'dispatched') = ("valo_drafting_attempts"."finished_at" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "valo_commercial_settings" DROP CONSTRAINT "valo_commercial_settings_value_check";--> statement-breakpoint
CREATE UNIQUE INDEX "valo_drafting_attempts_draft_attempt_unique" ON "valo_drafting_attempts" USING btree ("draft_id","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "valo_drafting_attempts_response_unique" ON "valo_drafting_attempts" USING btree ("response_id");--> statement-breakpoint
CREATE INDEX "valo_drafting_attempts_day_idx" ON "valo_drafting_attempts" USING btree ("day","status");--> statement-breakpoint
ALTER TABLE "valo_commercial_settings" ADD CONSTRAINT "valo_commercial_settings_value_check" CHECK (CASE WHEN "valo_commercial_settings"."key" IN ('drafting_workspace_daily', 'drafting_daily_in_all') AND jsonb_typeof("valo_commercial_settings"."value") = 'number' THEN ("valo_commercial_settings"."value")::numeric >= 0 AND ("valo_commercial_settings"."value")::numeric = trunc(("valo_commercial_settings"."value")::numeric) WHEN "valo_commercial_settings"."key" = 'drafting_daily_spend' AND jsonb_typeof("valo_commercial_settings"."value") = 'number' THEN ("valo_commercial_settings"."value")::numeric >= 0 AND ("valo_commercial_settings"."value")::numeric <= 2000 AND ("valo_commercial_settings"."value")::numeric = trunc(("valo_commercial_settings"."value")::numeric) WHEN "valo_commercial_settings"."key" = 'purchase_carries_to_later_editions' THEN jsonb_typeof("valo_commercial_settings"."value") = 'boolean' ELSE false END);