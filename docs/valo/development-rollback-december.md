# Original development database rehearsal

On 1 December 2026 the original Replit checkout ran `8ea38ea49b9933b7d0db5b2eadd644257c404f89`. The development integration revision was `c81558198fe7e37bb5cca3b32dbc21ae8669b291`. PostgreSQL 16.10 had 78 public tables and zero migration ledger entries.

## Rehearsal outcome

1. A fresh, consistent custom-format database backup restored on the original host in a private PostgreSQL cluster reachable only over its local socket. The clean reference schema used a second cluster with its own roles.
2. The restored public schema and table grants matched the running checkout's first 48 journalled migrations. The single textual difference in the manual text constraint was equivalent grouping of two title-length conditions joined by AND. The standalone pg-boss SQL file is outside the application journal.
3. All 90 following migrations applied in sequence to the restored copy. The resulting definitions and grants matched an independent build of all 138 journalled migrations. Selected financial, entitlement and publication records retained their fingerprints. Comparing every original column of all 852 rows in the seven privacy tables found zero missing or changed records. The native ledger stayed empty.
4. With the normal privacy verification and development storage bindings, checkout revision `8ea38ea4` listed all 28 paid offers, saved a synthetic order and read it back on **both** the pre-upgrade restore and the upgraded copy.
5. On the upgraded copy, an in-memory payment provider completed 28 test checkouts. Every owner downloaded the exact bytes held for that edition. A separate workspace was refused each file. Five guided editions started the matching questions-only document. Their restored editions had no published form wording. The other 23 exposed download only.

## First-release rollback review

The previous-version smoke check covers the purchase journey. The full release gate also checks every migration for changes the previous application may rely on. Comparing from the known runnable checkout reports nine statements.

| Migration | Statements | What the release review must account for |
| --- | --- | --- |
| `20261125171850_source_watch_stops` | 5 | Stops watches for sources whose latest registered version is retired. Record the affected watches and verify their recovery. |
| `20261125174829_source_review_owners` | 9, 10 | Marks existing source-review work withdrawn or superseded and records completion or replacement. Reconcile both backfills against the pre-upgrade copy. |
| `20261125221340_staff_access_object` | 2 | Removes the default on the required staff-audit `object` field. The old application omits this field in its inserts. |
| `20261125230122_history_digest_triggers` | 8 | Installs triggers through dynamic SQL. Check the exact affected tables and their digest continuity. |
| `20261126032901_bundle_orders` | 1 | Removes the old single-order entitlement index. Check the older issuance and reversal paths. |
| `20261126151429_drafter_login` and `20261126160415_reviewer_login` | 1 each | Create or change roles through procedural SQL. Verify their grants and older drafting and review connections. |
| `20261126174600_history_digest_change_triggers` | 2 | Revokes public privileges on the history-digest change sequence. Exercise older history writes and confirm that the trigger owner can obtain sequence values. |

The earlier staff source-controls and editorial-record queries insert `id`, `assignment_id`, `actor_id`, `area` and `reason`. On the upgraded schema their omitted `object` column would violate its non-null constraint. A code-only rollback to this revision would break these staff operations. [Source-controls insert](https://github.com/obeidpeter/Valo-Compliance/blob/8ea38ea49b9933b7d0db5b2eadd644257c404f89/artifacts/api-server/src/modules/sources/valo-source-controls.ts#L68). [Editorial-record insert](https://github.com/obeidpeter/Valo-Compliance/blob/8ea38ea49b9933b7d0db5b2eadd644257c404f89/artifacts/api-server/src/lib/valo-editorial-record.ts#L36).

For an approved live upgrade, take a new backup and capture the current privacy controls under the established migration plan. Preserve the development checkout's local edits. The tested fallback is the recorded application revision with the pre-upgrade restore. Reconcile financial changes and replay authenticated erasures before switching traffic to any restored database. The original database received no migrations in this rehearsal.
