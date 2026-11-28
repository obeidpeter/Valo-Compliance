-- A staging database carries an identity row of its own (docs/architecture/launch-profiles.md, slice 1).
-- Custom SQL: valo_runtime_identity is read and written only by hand-written SQL.
--
-- The row's environment may now be 'staging' as well as 'development' and 'production-rehearsal', and a
-- staging row, as a rehearsal's, records the fingerprint of its own private files. Only the empty-database
-- bootstrap writes 'staging', so a release before this one, which never writes it, runs on the wider check.
ALTER TABLE valo_runtime_identity DROP CONSTRAINT valo_runtime_identity_environment_check;
--> statement-breakpoint
ALTER TABLE valo_runtime_identity ADD CONSTRAINT valo_runtime_identity_environment_check
  CHECK (environment IN ('development','production-rehearsal','staging'));
--> statement-breakpoint
ALTER TABLE valo_runtime_identity DROP CONSTRAINT valo_runtime_identity_check;
--> statement-breakpoint
ALTER TABLE valo_runtime_identity ADD CONSTRAINT valo_runtime_identity_check
  CHECK ((environment='development' AND storage_fingerprint IS NULL) OR
         (environment IN ('production-rehearsal','staging') AND storage_fingerprint IS NOT NULL));
