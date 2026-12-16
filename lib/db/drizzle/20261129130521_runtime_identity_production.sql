-- A launched production's database says so (docs/architecture/launch-change.md, slice 2). Custom SQL: the
-- identity row is not in the Drizzle schema (0034_runtime_identity.sql).
--
-- The row's environment may now be 'production', with its private files' fingerprint as a rehearsal's and
-- staging's. Only the launch command writes it, on a build that carries the owner's approval of the launch,
-- to a rehearsal's database that holds no fixture, in the transaction that schedules the operational jobs a
-- launched production runs. Start-up on a launched build then requires 'production'; a build without the
-- approval still requires 'production-rehearsal', and so refuses a launched database.
--
-- The trigger keeps the row's story one way, whoever updates it: only a rehearsal's row becomes
-- production's, keeping its database id, its private files' fingerprint, its sign-in instance and its
-- payment mode, and a production row stays production's, with its database id. Its keys may still be
-- recorded again after a key changes. It runs with the rights of whoever updates the row: the migration's
-- own login, since the service role may only read it. A restored backup loads its rows before any trigger
-- exists, so it puts back what there was.
--
-- No row changes, and nothing is granted. A release before this one never writes 'production'.
ALTER TABLE valo_runtime_identity DROP CONSTRAINT valo_runtime_identity_environment_check;
--> statement-breakpoint
ALTER TABLE valo_runtime_identity ADD CONSTRAINT valo_runtime_identity_environment_check
  CHECK (environment IN ('development','production-rehearsal','staging','production'));
--> statement-breakpoint
ALTER TABLE valo_runtime_identity DROP CONSTRAINT valo_runtime_identity_check;
--> statement-breakpoint
ALTER TABLE valo_runtime_identity ADD CONSTRAINT valo_runtime_identity_check
  CHECK ((environment='development' AND storage_fingerprint IS NULL) OR
         (environment IN ('production-rehearsal','staging','production') AND storage_fingerprint IS NOT NULL));
--> statement-breakpoint
CREATE FUNCTION public.valo_runtime_identity_launch_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD.environment = 'production' THEN
    IF NEW.environment IS DISTINCT FROM 'production' OR NEW.instance_id IS DISTINCT FROM OLD.instance_id THEN
      RAISE EXCEPTION 'A launched database stays production''s, with its own id' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.environment = 'production' THEN
    IF OLD.environment IS DISTINCT FROM 'production-rehearsal'
       OR NEW.instance_id IS DISTINCT FROM OLD.instance_id
       OR NEW.storage_fingerprint IS DISTINCT FROM OLD.storage_fingerprint
       OR NEW.signin_instance IS DISTINCT FROM OLD.signin_instance
       OR NEW.payment_mode IS DISTINCT FROM OLD.payment_mode THEN
      RAISE EXCEPTION 'Only a rehearsal''s database, as it is, becomes production''s' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER valo_runtime_identity_launch_only BEFORE UPDATE ON public.valo_runtime_identity
  FOR EACH ROW EXECUTE FUNCTION public.valo_runtime_identity_launch_only();
