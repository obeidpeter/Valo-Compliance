CREATE TABLE "valo_sale_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"policy" text NOT NULL,
	"version" text NOT NULL,
	"words" text NOT NULL,
	"words_sha256" text NOT NULL,
	"approval_reference" text NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"effective_to" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "valo_sale_policies_policy_check" CHECK ("valo_sale_policies"."policy" IN ('refunds')),
	CONSTRAINT "valo_sale_policies_version_check" CHECK ("valo_sale_policies"."version" ~ '^[a-z0-9][a-z0-9.-]{1,62}$' AND "valo_sale_policies"."version" !~ '^test-' AND "valo_sale_policies"."version" <> 'legacy-unconfirmed'),
	CONSTRAINT "valo_sale_policies_words_check" CHECK (length("valo_sale_policies"."words") BETWEEN 20 AND 20000),
	CONSTRAINT "valo_sale_policies_words_sha256_check" CHECK ("valo_sale_policies"."words_sha256" = encode(sha256(convert_to("valo_sale_policies"."words", 'UTF8')), 'hex')),
	CONSTRAINT "valo_sale_policies_approval_reference_check" CHECK (length("valo_sale_policies"."approval_reference") > 0),
	CONSTRAINT "valo_sale_policies_check" CHECK ("valo_sale_policies"."effective_to" IS NULL OR "valo_sale_policies"."effective_to" > "valo_sale_policies"."effective_from")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "valo_sale_policies_open_unique" ON "valo_sale_policies" USING btree ("policy") WHERE "valo_sale_policies"."effective_to" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "valo_sale_policies_version_unique" ON "valo_sale_policies" USING btree ("policy","version");