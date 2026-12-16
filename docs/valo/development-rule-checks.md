# Keeping the four development rules current

Use this only on the original development preview. The web API can compare the four
government PDFs the owner signed while the general worker and checkout stay off.
It checks for identical files. A person still reviews amendments, wording, exceptions,
dates and jurisdiction before the original review deadline.

## Scope

| Published version | Source in the register |
| --- | --- |
| `cac-business-name-814@1` | `SV-010` |
| `ndpa-27-collection-information@1` | `S04` |
| `ntaa-11-company-return@1` | `NASS-NTAA-2025` |
| `nafdac-f33-product-registration@1` | `NAFDAC-CAP-F33` |

Each watch must still point to a complete capture at its registered address and the
hash bound to the signed version. A different version, another release sharing the
watch, a failure, a stopped watch, an existing impact or a due human review excludes
that watch. The database must identify itself as development.

The only alternative address the owner approved is the
[Nigerian Communications Commission copy](https://www.ncc.gov.ng/media/1084/view)
of the Nigeria Data Protection Act. The API first tries the
[registered NDPC address](https://ndpc.gov.ng/wp-content/uploads/2024/03/Nigeria_Data_Protection_Act_2023.pdf).
Only an HTTP 403 there permits the second read. The PDF must be 658,393 bytes
and match both the bound SHA-256 and the pinned digest in `development-rule-pdfs.ts`.
The comparison receipt records the 403, address, outcome, original evidence and signed
release. It has no file keys. The original NDPC capture keeps its date and a new
privacy release needs fresh primary evidence. Other official-source readers keep
their existing address policy.

## Enable and stop

1. Check that `/api/public/status` reports paused background jobs, closed checkout and
   disabled live payments. Keep `NODE_ENV=development`, `VALO_WORKER_TOPOLOGY=replit-autoscale-web`
   and `VALO_WORKER_REPLICAS=0` in the development API.
2. Set `VALO_DEVELOPMENT_RULE_CHECKS=signed-v1` for that API alone and restart only the API.
   Verify health, the three flags above and the rules in use. The setting defaults to off.
   It has no effect on a deployed instance, staging or production.
3. To stop, unset that one setting and restart only the API. Recheck the flags. Leave
   the evidence, sign-offs, source history and any holds intact. A check already in
   flight can finish during graceful shutdown.

On startup and on its existing minute cycle the API considers at most one due PDF at
a time. While nothing is due it checks the schedule at most hourly. It aims for
23 hours 30 minutes from each success, giving time for retries before the 24-hour
freshness limit. Later operator deferrals still apply. The database lease also covers
manual checks. Missed checks catch up on the next start. Replit may sleep and the API
does not wake it. During a gap an overdue rule remains unavailable until confirmed.

## Read the result in Staff

The designated development owner can open **Staff → System → Requirements check**
and use **Refresh status** before selecting a prepared rule. Content editors see
the same **Daily source checks** in **Staff → Content**, refreshed with the existing
safety controls. Both views keep their existing access and verification checks.
Opening or refreshing a view reads the saved results without requesting another PDF.

Each rule shows the last match, next check or retry, source used and original
owner review deadline in Lagos time. On a phone, tap **Times and source** or
**Times and NCC backup** under any rule to see the details. A saved primary copy shows its retrieval
time. An NCC match shows both links and the NDPC 403. A failed attempt does
not renew the last match. **Overdue** means the rule has fallen out of the
checker. **Needs review** explains the hold or review deadline. Confirm the
official file and compare it with the signed evidence before acting.

## Verify a pass

The API logs the event `source_monitor.development_rule` with source ID and result.
For a read-only audit in the development database, run

```sql
SELECT w.source_id, w.checked_at, w.next_check_at, w.failure_code, w.stopped_at,
       j.status, j.attempts, j.result, j.lease_until, s.final_url,
       s.metadata->>'directStatus' AS primary_status,
       s.raw_checksum = w.last_raw_hash AS matches_retained
FROM valo_source_watches w
LEFT JOIN LATERAL (
  SELECT * FROM valo_source_check_jobs WHERE source_id = w.source_id
  ORDER BY day DESC, created_at DESC LIMIT 1
) j ON true
LEFT JOIN valo_source_snapshots s ON s.id = j.snapshot_id
WHERE w.source_id IN ('SV-010','S04','NASS-NTAA-2025','NAFDAC-CAP-F33')
ORDER BY w.source_id;
```

- `SOURCE_SAME_PDF` means a fresh full read matched the approved file. The job links
  to the original evidence. Use the watch's check time for the latest read.
- `SOURCE_NCC_MATCH_AFTER_NDPC_403` means the signed privacy version matched the approved
  copy after the refusal. Check the receipt for the exact address and primary response.
- A pending job can retry a temporary error after five and then ten minutes.
  `SOURCE_SCOPE_CHANGED` and a lost lease never refresh a source.
- A changed file or terminal failure does not advance the last successful time. The
  rule leaves use and the existing source correction process receives the issue.
  Inspect the official file and resolve it through Staff. Never change dates, sign-offs
  or flags in SQL to restore a rule. The paused worker does not dispatch notices.

The comparison reads public PDFs and writes small database records only. It uses no
new hosting, paid review provider, file uploads or external scheduler.
