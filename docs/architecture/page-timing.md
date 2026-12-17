# Page timing from real visits

Design for the finishing plan's Phase 8 row "Measurement", its last part, for NFR-002. It is a proposal
under the owner's delegation of 24 November.

The requirement, verbatim from the specification:
- NFR-002, "Public performance": "Mobile p75 LCP ≤2.5s, INP ≤200ms, CLS ≤0.1 on representative
  supported devices/connections." Verified by: "Pre-launch lab checks plus real-user measurements when a
  sufficient sample exists; disclose sample size."

The plan's row: "page timing from real visits".

## What there is

The lab check: the web job loads each public page five times on an emulated mid-range phone over slow
4G, takes the 75th percentile of each measure and compares it with the targets
(`scripts/public-page-performance.test.ts`). Nothing measures a real visit, and nothing could before
launch: production serves only the health check, and nobody visits staging.

## What a visit's browser sends

An island on every page the web server renders, `islands/page-timing.tsx`, which the public pages' layout
renders only when the setting `VALO_PAGE_TIMING` is `on` on the web server. With it off, the page holds no
such script and sends nothing.

- **What it watches.** The same three measures as the lab check, by the same definitions, with the
  browser's own performance entries: the largest contentful paint (LCP); the slowest response to a tap,
  click or key (INP: the longest duration of the first input and of any interaction from 16
  milliseconds); and the largest sum of layout shifts in a session window, gaps under one second and at
  most five seconds long (CLS). A browser that reports layout shifts and saw none has a CLS of nought.
- **For which page.** The page the visit opened on, the one whose load the browser timed. A move to
  another page inside the site is not timed again: browsers time only a page's own load.
- **When.** Once, when the page is hidden (the visitor switches away, closes it or goes to another
  site) or the visitor moves to another page in the site, whichever is first. Then it stops watching.
- **What the report holds.** Which page, by its place in the site's list: a server-rendered page by its
  path, and a released item's page as "a template's page", "a guide's page" or "an industry's page",
  never the item; whether the window is narrower than 768 pixels, "phone", or not, "computer"; and
  each measure the browser reported, LCP in milliseconds, INP in milliseconds where there was an
  interaction, CLS as a number. Nothing else: no identifier, no cookie, no query string, no referrer,
  no screen size, no time beyond the day the API counts it on.
- **What browsers report.** In Playwright's builds, Chromium reports all three; Firefox and WebKit
  report LCP and the event timings, and no layout shift, so their visits count for LCP and INP only.
  A measure a browser does not report is left out, and each measure is counted on its own.
- **How it is sent.** `fetch` with `keepalive`, which outlives the page, as Valo's own pages send a
  change: to the same origin, as JSON. A report that fails is not sent again. The values are rounded:
  milliseconds to whole ones, CLS to four places.

## What the API keeps

`POST /api/public/page-timing`, in the client contract (`lib/api-spec/src/operations.yaml`), in
`routes/valo-page-timing.ts`:

- **Refused** unless the profile has the capability `page-timings` and `VALO_PAGE_TIMING` is `on` on the
  API too: a page's own report is answered 404 and counted nowhere. Only development has the capability;
  staging and production get it with the launch change, as the launch profiles' table says each
  capability is given (`platform/profile-capabilities.ts`).
- **Sent as Valo's pages send a change**: the same-origin check (`sameOriginMutation`), and JSON. The
  check comes first, on or off, so another site's report is refused with 403 and counted as denied access,
  as on every change in the contract (SEC-003, `routes/valo-cross-site.integration.test.ts`). A
  report the contract's schema refuses, strictly, as one that names a page not in the list, holds a
  measure out of its range or anything a report does not hold, or one with no measure at all, is
  refused whole with 400.
- **Limited**: a visitor's keyed address may send 10 reports a minute, and all visitors together 1,000
  (buckets `page-timing` and `page-timing-all`, each a setting, as the other limits are). A report over
  either limit is answered 429 and counted nowhere.
- **Counted, not kept.** Each value is put in a bucket of fixed bounds, the targets among them, so that
  whether a 75th percentile meets its target can be read exactly from the buckets:
  - LCP: 1,000, 1,500, 2,000, 2,500, 3,000, 4,000, 6,000 and 10,000 milliseconds;
  - INP: 50, 100, 150, 200, 300, 500 and 1,000 milliseconds;
  - CLS: 0.01, 0.025, 0.05, 0.1, 0.15, 0.25 and 0.5;

  and one bucket for anything above the last bound. The process counts each visit in its memory, by
  the day in UTC, the page, the device, the measure and the bucket, and once a minute adds its counts to
  `valo_page_timings`, as the request counts are added to theirs (`modules/operations/page-timings.ts`):
  a count another process wrote is added to, never replaced. A write that fails keeps the counts for
  the next, at most two days of them, except that when the database's check refuses the write, each
  row is tried again on its own: a row the check refuses is dropped, and one that fails for another
  reason waits for the next write. Nothing about a single visit is kept: not its address,
  its time or its values. Only the limits' counters hold a keyed checksum of the address, as every limit's
  do, and they expire within minutes (the processing inventory's entry for keeping the service safe).

`valo_page_timings` (migration `20261129112831_page_timings`) holds one row for each day, page, device,
measure and bucket, with how many visits fell in it. It holds no personal data, and the processing
inventory lists it among the tables without any. The workspace scope has no access to it; the service
login writes it. Days older than 400 are removed, at most once an hour.

## The report

An operator command in the API image, `page-timing-report` (`scripts/page-timing-report.ts`), run with
the API's own login, prints as JSON for each page and device over the 28 days to yesterday, or the days
asked for with `--from` and `--to` (at most 400), how many visits reported each measure, the bucket its
75th percentile falls in, by nearest rank as the lab check's, and whether that bucket is within the
target. A measure with fewer visits than the minimum, 200 for a page and device, gets no verdict, and a
page and device with too few visits in every measure says so. It always prints the number of visits,
which NFR-002 asks to disclose. It changes nothing, and a refusal prints only its code.

## What it does not do

- It measures only what browsers report of a page's own load and the taps that follow, not the time a
  move inside the site takes.
- It cannot tell a person from a script that sends reports: the limits bound how much one address and
  all of them can add.
- It records nothing in production until the launch change gives production the capability and the
  owner turns the setting on.

## Slices

| Slice | What | State |
| --- | --- | --- |
| 1 | The island, the endpoint, the counts and their table, the report, with tests | Built |

## The owner's points

1. **Turning it on.** `VALO_PAGE_TIMING=on` on production's web server and API, with the launch change,
   which gives production the capability.
2. **The minimum sample**: 200 visits for a page and device in the period reported.
3. **How long the daily counts are kept**: 400 days.
4. **The privacy notice.** The counts hold no personal data, but each report is sent from a visitor's
   browser. A sentence in the notice saying so is proposed: "When you open one of Valo's public pages,
   your browser tells Valo how long the page took to show and to respond. Valo counts these timings by
   day and page, and keeps nothing that identifies you or your visit."
