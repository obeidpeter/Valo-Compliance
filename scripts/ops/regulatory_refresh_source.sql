-- Run against the original development database with psql -XqAt -v candidate=GUD-01.
-- Capture the single JSON field as UTF-8. Hash and send the identical text to the publisher.
-- Returning no row means this edition cannot be promoted.
\set ON_ERROR_STOP on
\getenv project_id REPL_ID
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public, pg_temp;
SET LOCAL TIME ZONE 'UTC';
WITH originals(candidate, id) AS (VALUES
  ('GUD-01','84a491f9-3a63-4275-b0b1-be1aa62d994f'::uuid),
  ('GUD-03','0d3002a7-83c1-4fa3-9e9b-320b14755228'::uuid),
  ('GUD-05','4e7acaa7-e068-4580-9b24-dff6f71c2067'::uuid),
  ('GUD-08','972cfd0a-3c41-43f8-be4c-9180254abc31'::uuid)
), source AS (
  SELECT 'dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e' AS project,
    'valo-development-source-principal-v1:dc200a8b-0d2e-4382-a3ce-ce39eb9eb54e:' AS namespace
)
SELECT jsonb_build_object(
  'format','valo-regulatory-refresh-v1','sourceProject',s.project,'observedAt',now(),
  'candidate',o.candidate,'originalEdition',o.id,
  'sourceEditorSha256',encode(sha256(convert_to(s.namespace || v.created_by,'UTF8')),'hex'),
  'sourceOwnerSha256',encode(sha256(convert_to(s.namespace || v.published_by,'UTF8')),'hex'),
  'revision',to_jsonb(v)-ARRAY['file_bytes','created_by','published_by','closed_by'],
  'signedCheck',to_jsonb(c),'changeNote',n.note,'changeRecordedAt',n.recorded_at
)::text
FROM originals o CROSS JOIN source s
JOIN public.valo_manual_library prior ON prior.id=o.id AND prior.version=1 AND prior.state='replaced'
JOIN public.valo_manual_library v ON v.item_id=prior.item_id AND v.slug=prior.slug AND v.version=2
JOIN public.valo_manual_regulatory_checks c ON c.id=v.regulatory_check_id AND c.candidate_id=o.candidate
JOIN public.valo_manual_changes n ON n.edition=v.id AND n.recorded_by=v.published_by
WHERE o.candidate=:'candidate' AND s.project=:'project_id'
  AND EXISTS (SELECT FROM public.valo_runtime_identity WHERE singleton AND environment='development')
  AND prior.kind='regulatory_article' AND v.kind='regulatory_article' AND v.state='published'
  AND v.closed_at IS NULL AND v.closed_by IS NULL AND v.created_by<>v.published_by
  AND public.valo_manual_regulatory_owner(v.published_by) AND length(trim(v.applies_to))>0
  AND c.title=v.title AND c.body_sha256=encode(sha256(convert_to(v.body,'UTF8')),'hex')
  AND c.words_sha256 IS NOT NULL AND cardinality(c.holds)=0 AND jsonb_array_length(c.sources)>0
  AND c.checked_at BETWEEN now()-interval '24 hours' AND v.published_at AND v.published_at<=now()
  AND NOT EXISTS (SELECT FROM jsonb_array_elements(c.sources) r
    WHERE ((r->>'retrievedAt')::timestamptz BETWEEN now()-interval '24 hours' AND now()) IS NOT TRUE
       OR ((r->>'validThrough')::timestamptz>now()) IS NOT TRUE)
  AND NOT EXISTS (SELECT FROM public.valo_manual_regulatory_checks newer WHERE newer.candidate_id=c.candidate_id
    AND (newer.checked_at,newer.id)>(c.checked_at,c.id))
  AND NOT EXISTS (SELECT FROM public.valo_manual_library newer WHERE newer.item_id=v.item_id AND newer.version>v.version)
  AND NOT EXISTS (SELECT FROM public.valo_manual_holds h LEFT JOIN public.valo_manual_hold_lifts l ON l.hold=h.id
    WHERE h.edition=v.id AND l.hold IS NULL);
COMMIT;
