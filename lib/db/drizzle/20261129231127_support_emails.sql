CREATE TABLE "valo_support_emails" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"case_id" uuid,
	"support_message_id" uuid,
	"recipient_identity_id" text,
	"day" date,
	"status" text DEFAULT 'queued' NOT NULL,
	"reason" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sender" text,
	"provider_message_id" text,
	"lease_token" uuid,
	"lease_until" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"first_attempt_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"accepted_at" timestamp with time zone,
	"delivery" text,
	"delivery_detail" text,
	"delivery_reported_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valo_support_emails_support_message_id_unique" UNIQUE("support_message_id"),
	CONSTRAINT "valo_support_email_shape" CHECK ((
          ("valo_support_emails"."kind" = 'access_reply' AND "valo_support_emails"."case_id" IS NOT NULL AND "valo_support_emails"."support_message_id" IS NOT NULL
            AND "valo_support_emails"."recipient_identity_id" IS NULL AND "valo_support_emails"."day" IS NULL)
          OR ("valo_support_emails"."kind" = 'support_digest' AND "valo_support_emails"."case_id" IS NULL AND "valo_support_emails"."support_message_id" IS NULL
            AND "valo_support_emails"."recipient_identity_id" IS NOT NULL
            AND length("valo_support_emails"."recipient_identity_id") BETWEEN 1 AND 200 AND "valo_support_emails"."day" IS NOT NULL)
        )
        AND "valo_support_emails"."status" IN ('queued', 'sending', 'held', 'accepted', 'failed', 'cancelled')
        AND ("valo_support_emails"."reason" IS NULL OR "valo_support_emails"."reason" ~ '^[A-Z][A-Z0-9_]{2,63}$')
        AND "valo_support_emails"."attempts" BETWEEN 0 AND 5
        AND ("valo_support_emails"."sender" IS NULL OR "valo_support_emails"."sender" ~ '^[a-z][a-z0-9-]{1,39}$')
        AND ("valo_support_emails"."provider_message_id" IS NULL OR length("valo_support_emails"."provider_message_id") BETWEEN 1 AND 200)
        AND ("valo_support_emails"."delivery" IS NULL OR "valo_support_emails"."delivery" IN ('delivered', 'delayed', 'bounced', 'complained', 'undelivered'))
        AND ("valo_support_emails"."delivery_detail" IS NULL OR "valo_support_emails"."delivery_detail" ~ '^[A-Z][A-Z0-9_]{2,63}$')),
	CONSTRAINT "valo_support_email_state" CHECK (("valo_support_emails"."status" = 'sending') = ("valo_support_emails"."lease_token" IS NOT NULL AND "valo_support_emails"."lease_until" IS NOT NULL)
        AND ("valo_support_emails"."status" <> 'sending' OR "valo_support_emails"."attempts" >= 1)
        AND ("valo_support_emails"."status" <> 'accepted' OR ("valo_support_emails"."sender" IS NOT NULL AND "valo_support_emails"."provider_message_id" IS NOT NULL
          AND "valo_support_emails"."accepted_at" IS NOT NULL))
        AND ("valo_support_emails"."accepted_at" IS NULL OR "valo_support_emails"."status" = 'accepted')
        AND ("valo_support_emails"."attempts" = 0) = ("valo_support_emails"."first_attempt_at" IS NULL)
        AND ("valo_support_emails"."attempts" = 0) = ("valo_support_emails"."last_attempt_at" IS NULL)
        AND ("valo_support_emails"."delivery" IS NULL) = ("valo_support_emails"."delivery_reported_at" IS NULL)
        AND ("valo_support_emails"."delivery" IS NULL OR "valo_support_emails"."status" = 'accepted')
        AND ("valo_support_emails"."delivery_detail" IS NULL OR "valo_support_emails"."delivery" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "valo_support_emails" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "valo_support_emails" ADD CONSTRAINT "valo_support_emails_case_id_valo_support_cases_id_fk" FOREIGN KEY ("case_id") REFERENCES "public"."valo_support_cases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "valo_support_emails" ADD CONSTRAINT "valo_support_emails_support_message_id_valo_support_messages_id_fk" FOREIGN KEY ("support_message_id") REFERENCES "public"."valo_support_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "valo_support_email_dispatch_idx" ON "valo_support_emails" USING btree ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "valo_support_email_case_idx" ON "valo_support_emails" USING btree ("case_id","created_at");--> statement-breakpoint
CREATE INDEX "valo_support_email_provider_idx" ON "valo_support_emails" USING btree ("provider_message_id");--> statement-breakpoint
CREATE UNIQUE INDEX "valo_support_email_digest_day" ON "valo_support_emails" USING btree ("recipient_identity_id","day") WHERE "valo_support_emails"."kind" = 'support_digest';--> statement-breakpoint
CREATE POLICY "valo_workspace_scope" ON "valo_support_emails" AS PERMISSIVE FOR ALL TO "valo_workspace_scope" USING (exists (select 1 from valo_support_cases c where c.id = "valo_support_emails"."case_id" and c.workspace_id = (select valo_scope_workspace()))) WITH CHECK (exists (select 1 from valo_support_cases c where c.id = "valo_support_emails"."case_id" and c.workspace_id = (select valo_scope_workspace())));--> statement-breakpoint
CREATE POLICY "valo_service" ON "valo_support_emails" AS PERMISSIVE FOR ALL TO "valo_service" USING (true) WITH CHECK (true);