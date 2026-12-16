-- PRV-003 (docs/architecture/processing-inventory.md): an erased workspace's retained financial
-- order remains in the database, so replacing or withdrawing a bought template edition must not
-- write new valo_edition_notices rows for a tombstoned workspace (matching valo_rule_notices).
CREATE OR REPLACE FUNCTION public.valo_note_library_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE target public.valo_manual_library%ROWTYPE;
DECLARE change text;
DECLARE replacement integer;
DECLARE why text;
BEGIN
  IF NEW.kind NOT IN ('template', 'premium_template') THEN RETURN NULL; END IF;
  IF OLD.state = 'published' AND NEW.state = 'withdrawn' THEN
    target := NEW;
    change := 'withdrawn';
    SELECT w.reason INTO why FROM public.valo_manual_withdrawals w WHERE w.edition = NEW.id;
  ELSIF OLD.state = 'draft' AND NEW.state = 'published' THEN
    SELECT * INTO target FROM public.valo_manual_library m
     WHERE m.item_id = NEW.item_id AND m.version < NEW.version AND m.published_at IS NOT NULL
     ORDER BY m.version DESC LIMIT 1;
    IF NOT FOUND THEN RETURN NULL; END IF;
    change := 'replaced';
    replacement := NEW.version;
    SELECT c.note INTO why FROM public.valo_manual_changes c WHERE c.edition = NEW.id;
  ELSE
    RETURN NULL;
  END IF;
  INSERT INTO public.valo_edition_notices(workspace_id, route, edition, kind, title, version,
    replacement_version, reason, held, carries, documents)
  SELECT reach.workspace_id, 'library', target.id, change, target.title, target.version,
    replacement, why, reach.held,
    CASE WHEN change = 'replaced' AND reach.held THEN EXISTS (
      SELECT FROM public.valo_entitlements e
        JOIN public.valo_orders o ON o.id = e.order_id AND o.workspace_id = e.workspace_id
        JOIN public.valo_manual_library b ON b.id = e.content_version_id AND b.item_id = target.item_id
       WHERE e.workspace_id = reach.workspace_id AND e.status = 'active' AND o.status = 'verified_success'
         AND o.carries_to_later_editions IS NOT FALSE) END,
    reach.documents
  FROM public.valo_manual_edition_reach(target.id) reach
  WHERE NOT EXISTS (
    SELECT 1 FROM public.valo_privacy_tombstones p WHERE p.workspace_id = reach.workspace_id
  )
  ON CONFLICT (workspace_id, edition, kind) DO NOTHING;
  RETURN NULL;
END $$;--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.valo_note_reviewed_edition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE previous public.valo_content_versions%ROWTYPE;
DECLARE named text;
BEGIN
  IF NOT (NEW.status = 'published' AND OLD.status IS DISTINCT FROM 'published') THEN RETURN NULL; END IF;
  SELECT * INTO previous FROM public.valo_content_versions v
   WHERE v.template_id = NEW.template_id AND v.version < NEW.version AND v.published_at IS NOT NULL
   ORDER BY v.version DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  BEGIN
    named := ((previous.bundle->'candidate'->>'body')::jsonb)->>'title';
  EXCEPTION WHEN others THEN
    named := NULL;
  END;
  INSERT INTO public.valo_edition_notices(workspace_id, route, edition, kind, title, version,
    replacement_version, reason, held, carries, documents)
  SELECT affected.workspace_id, 'reviewed', previous.id, 'replaced',
    coalesce(nullif(named, ''), previous.template_id), previous.version, NEW.version, NULL,
    bool_or(affected.held), CASE WHEN bool_or(affected.held) THEN bool_or(affected.carries) END,
    sum(affected.documents)::integer
  FROM (
    SELECT e.workspace_id, true AS held, o.carries_to_later_editions IS NOT FALSE AS carries, 0 AS documents
      FROM public.valo_entitlements e
      JOIN public.valo_orders o ON o.id = e.order_id AND o.workspace_id = e.workspace_id
      JOIN public.valo_content_versions b ON b.id = e.content_version_id AND b.template_id = NEW.template_id
     WHERE e.status = 'active' AND o.status = 'verified_success'
       AND (b.id = previous.id OR o.carries_to_later_editions IS NOT FALSE)
    UNION ALL
    SELECT d.workspace_id, false, false, 1
      FROM public.valo_documents d
     WHERE d.template_version_id = previous.id
  ) affected
  WHERE NOT EXISTS (
    SELECT 1 FROM public.valo_privacy_tombstones p WHERE p.workspace_id = affected.workspace_id
  )
  GROUP BY affected.workspace_id
  ON CONFLICT (workspace_id, edition, kind) DO NOTHING;
  RETURN NULL;
END $$;
