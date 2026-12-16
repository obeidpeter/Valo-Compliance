# Web-only review and maintenance

Run these checks on an authorised operator host with the same release, runtime profile, restricted service binding and private storage settings as the web app. Never put credentials or a connection string on the command line. Use the expected instance UUID and release commit from the deployment record. The command checks the configured commit, the runtime binding, the database marker and the paused topology. It has no public route or schedule.

## Read the report first

From the built API directory, run

```sh
node dist/web-maintenance.mjs report <database-uuid> <40-digit-release-sha>
```

The JSON contains an observation time, release, environment, visible totals, manual editions, holds, deadlines and export counts. Review it privately. Exit 0 means the checks found nothing due, 1 means a refusal or incomplete run and 2 means an operator needs to review the output. A failure never means zero items. Only the inventory transaction uses one database snapshot. Public counts recheck eligibility separately, so repeat the report after any concurrent editorial action.

- Compare public counts with the current staging baseline of 82 articles, including 30 regulatory articles, and 40 templates. Compare the slugs with the intended import. Record changes and deliberate withdrawals in the private release log. Reviewed articles outside manual publishing count towards the total and follow their own review policy.
- The content lead should assign each upcoming review to an editor and record the candidate ID, version, reason, deadline and decision. Start at 14 days, escalate at seven days and check again one day before expiry. Run daily while the worker is paused. An article's public review date alone cannot establish the deadline.
- For a regulatory edition the report uses the earlier of the latest check plus 30 days and the first source expiry. Investigate changed evidence, missing dates, holds and failures in the owner panel. Other manual editions use the database review deadline. Keep holds until the original workflow clears them. Use the normal development review and promotion route for revisions. Recheck search, guide and industry lists, linked items and the detail URL after publication, a hold or a withdrawal.
- The export inventory shows overdue assets, the oldest deadline and cleanup work due, including work outside this command's scope. Investigate privacy holds privately. Missing retention dates need the separate retention inventory and approval process.

## Document export cleanup

Only after the target, report and recovery point have been checked and deletion is authorised, an operator can run a single bounded batch.

```sh
node dist/web-maintenance.mjs apply-expired-exports <database-uuid> <40-digit-release-sha>
```

This invokes the existing retention service for at most five due assets, then retries cleanup of the due files of at most 25 document export jobs, whatever left them for cleanup: an expiry, an interrupted export or a failed attempt. Existing privacy checks, event records, object scopes and backoff apply. A failure can follow partial progress. Record both output lines and the return code. Run the read-only report again, including after exit 0. Keep held objects for review. A file of a workspace that an erasure or a hold covers is counted as held and kept, and the erasure cleanup never runs here. Never use this command for premium originals, undated files or erasures.

## Verify a candidate release

1. Verify liveness at `/api/healthz` and the paused worker header. Check `/api/readyz` independently. A 429 indicates probe throttling, a 503 indicates an unavailable database check. Honour Retry-After. Check `/api/public/status` for closed checkout, disabled live payments and a paused processor.
2. Compare `/api/public/resource-summaries` with the released articles by slug. The general list should omit bodies and source arrays. Check a scoped industry page and return after one minute and after a tab switch. Confirm that held entries disappear.
3. Compare `/api/checker/questions` with the homepage and checker. With no eligible rules, start with browsing. Before promoting a rule, resolve the candidate scenarios and inspect current evidence for business names, personal information, company returns or product registration. Use decision 0020 for the exact version. Require a reviewed promotion path, expected rule ID, explanation, source and next step for a match, and explicit gap, expiry and withdrawal tests. A published guide does not authorise a rule.
4. Use test accounts to retrieve owned and free editions, deny non-owners and check the five eligible starters against the exact wording. Test changed terms with synthetic checkout. Leave real purchases closed.
5. On real Android and iOS devices, check a keyboard and screen reader, enlarged text, dark mode, account verification, interruptions while editing and downloads. Ask five business owners to try an invoice, a relevant guide and an owned file with fictional details. Record assistance and misconceptions without collecting their documents. Aim for four independent successes per task and no mistaken clearance.

## Before taking customer data

Production journal capture checks the production database marker against `VALO_PRODUCTION_DATABASE_ID`. Offline verification requires an independently trusted key, source fingerprint, snapshot cutoff, explicit production scope and database UUID. The nested inventory and every file path must match the scope. Existing restore tools remain restricted to their synthetic drills.

Keep a real launch gated on an approved off-host restore with separate private files and control records. Rehearse changed erasure, withdrawn access and held files before opening a restored app. Record elapsed recovery time and the last recoverable change. Confirm alert delivery, customer sign-in, privacy disclosures and the hosting budget. Resolve historical public drafts before selling protected content. Launch, payments, background jobs and external messaging have separate approval requirements.
