-- A login for the API and the worker that owns nothing (docs/architecture/launch-profiles.md, slice 4;
-- OPS-003). Custom SQL: roles, grants and default privileges are hand-written.
--
-- Until now the API and the worker logged in as the schema's owner, so whatever held DATABASE_URL could
-- change the schema or switch a guard off. Outside development they log in as valo_service_login, a member
-- of valo_service and nothing else, which holds what they use and owns nothing: the rows of every table,
-- except the inference ledger's and the database's identity row, which it only reads; the sequences; and
-- the functions, as the owner could call them. Row security lets it see every row, as the owner does, by a
-- policy of its own beside each workspace policy (the next migration). Development keeps its owning login,
-- and this one has no password until an environment gives it one (lib/db/scripts/service-login.mjs).
--
-- Both roles are new: the migration stops if either exists already, as roles belong to the whole cluster
-- and one environment's service login must not be another's. Each grant names what it gives, so nothing
-- is granted and then taken back, and the previous release, which never names these roles, runs as before.
CREATE ROLE valo_service NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
--> statement-breakpoint
-- Created without login, and inheriting valo_service's privileges, so the API and the worker use them
-- without switching roles; each environment gives it a password and stores its connection string as
-- DATABASE_URL.
CREATE ROLE valo_service_login NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE INHERIT NOREPLICATION NOBYPASSRLS;
--> statement-breakpoint
GRANT valo_service TO valo_service_login;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO valo_service;
--> statement-breakpoint
GRANT SELECT ON ALL TABLES IN SCHEMA public TO valo_service;
--> statement-breakpoint
-- The rows of every table but three: the inference ledger's two, written only through its functions, which
-- run as their owner (decision 0008), and the database's identity row, written only by the empty-database
-- bootstrap on the migration's own login. Those three it only reads.
GRANT INSERT, UPDATE, DELETE ON TABLE
  public.valo_acceptance_reviews, public.valo_acceptance_runs, public.valo_access_support,
  public.valo_ai_drafts, public.valo_assessments, public.valo_bundle_changes, public.valo_bundles,
  public.valo_commerce_versions, public.valo_commercial_setting_changes, public.valo_commercial_settings,
  public.valo_concern_messages, public.valo_consent_changes, public.valo_content_versions,
  public.valo_correction_notices, public.valo_dispute_actions, public.valo_dispute_information,
  public.valo_dispute_transitions, public.valo_document_revisions, public.valo_documents,
  public.valo_drafting_attempts, public.valo_edition_notices, public.valo_editorial_runs,
  public.valo_email_events, public.valo_email_suppressions, public.valo_entitlements, public.valo_events,
  public.valo_export_jobs, public.valo_export_objects, public.valo_export_requests, public.valo_file_assets,
  public.valo_history_checks, public.valo_history_digest_changes, public.valo_history_digests,
  public.valo_inference_batches, public.valo_manual_changes, public.valo_manual_hold_lifts,
  public.valo_manual_holds, public.valo_manual_library, public.valo_manual_regulatory_checks,
  public.valo_manual_reviews, public.valo_manual_withdrawals, public.valo_memberships,
  public.valo_message_deliveries, public.valo_messages, public.valo_notice_digests,
  public.valo_operational_alerts, public.valo_orders, public.valo_payment_concern_events,
  public.valo_payment_concerns, public.valo_payment_disputes, public.valo_payment_event_settlements,
  public.valo_payment_events, public.valo_payment_lists, public.valo_payment_reconciliations,
  public.valo_prepared_candidates, public.valo_price_changes, public.valo_prices, public.valo_privacy_cases,
  public.valo_privacy_erasure_objects, public.valo_privacy_events, public.valo_privacy_holds,
  public.valo_privacy_key_versions, public.valo_privacy_messages, public.valo_privacy_redactions,
  public.valo_privacy_tombstones, public.valo_profile_versions, public.valo_publication_ai_attempts,
  public.valo_publication_audit, public.valo_publication_policies, public.valo_purchase_outbox,
  public.valo_rate_buckets, public.valo_refund_requests, public.valo_refund_transitions,
  public.valo_reminder_outbox, public.valo_reminder_preferences, public.valo_request_minutes,
  public.valo_reviewed_guide_checks, public.valo_rule_changes, public.valo_rule_notices,
  public.valo_rule_owner_signoffs, public.valo_rule_releases, public.valo_safety_control_audit,
  public.valo_safety_switches, public.valo_saved_templates, public.valo_scope_keys,
  public.valo_security_signals, public.valo_source_check_jobs, public.valo_source_dependency_jobs,
  public.valo_source_impacts, public.valo_source_register, public.valo_source_release_bindings,
  public.valo_source_review_notes, public.valo_source_review_preparations, public.valo_source_review_work,
  public.valo_source_snapshots, public.valo_source_watches, public.valo_staff_access_audit,
  public.valo_staff_assignments, public.valo_staff_role_changes, public.valo_support_actions,
  public.valo_support_cases, public.valo_support_escalations, public.valo_support_events,
  public.valo_support_messages, public.valo_support_tickets, public.valo_tasks,
  public.valo_workspace_export_attempts, public.valo_workspace_exports, public.valo_workspaces
  TO valo_service;
--> statement-breakpoint
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO valo_service;
--> statement-breakpoint
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO valo_service;
--> statement-breakpoint
-- valo_privacy_redactions is written only by raw SQL, so its policies are not in the Drizzle schema
-- (20261117125444_workspace_row_security.sql); its service policy, as the next migration gives the others,
-- is written here.
CREATE POLICY "valo_service" ON "valo_privacy_redactions" AS PERMISSIVE FOR ALL TO "valo_service" USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Tables, sequences and functions that later migrations create, as the role that runs this one, follow. A
-- later table that the service login may only read revokes its writes in the migration that creates it,
-- which the rollback check allows, as the table is that release's own.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO valo_service;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO valo_service;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO valo_service;
