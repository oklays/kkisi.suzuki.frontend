# Migration rehearsal report (WS-13)

## Environment

| Item | Value |
|---|---|
| Target | `kkisi_purchase_perf`, an isolated clone of the local staging copy on MariaDB 11.4.13 |
| Data age | Purchases through 2026-09-29, sales through 2026-11-07 (about 33 days old on 10 December 2026); 5,543 purchase headers |
| Starting index state | Primary keys only on the purchase and stock-source tables, matching the 2026-10-30 production refresh recorded in `GENESIS_DEV_DEPLOYMENT.md` |
| Production refresh | Not done. No authorization in this directive. |
| Production | Not touched |

## Scripts

| Script | Kind | Rollback |
|---|---|---|
| `001_purchase_metadata.sql` | Additive `nx_purchase_*` tables | Drop the tables (Phase 2 rehearsal) |
| `002_purchase_indexes.sql` | 7 keys on purchase tables, including unique `(company_id, purchase_code)` | `002_purchase_indexes_rollback.sql` (new) |
| `004_writer_fence.sql` | Fence tables, 5 routines, 39 triggers | `004_writer_fence_rollback.sql` |
| `005_stock_source_indexes.sql` | 7 covering keys on stock-source tables. Review only, not proposed for release yet. | `005_stock_source_indexes_rollback.sql` |
| `003_purchase_staging_grants.sql.tpl` | Writer account grants | Revoke (not rehearsed here; done in the fixture) |

## Results

| Run | Outcome |
|---|---|
| 002 forward | 0.22 s; 7 keys |
| 002 repeat (original script) | **Failed**, ERROR 1061 duplicate key name. The script was not repeatable. |
| 002 repeat (fixed with `IF NOT EXISTS`) | Clean; no change |
| 002 rollback, then forward again | Clean |
| 002 partial failure: a duplicate purchase code planted on the clone | ERROR 1062 at the `db_purchase` ALTER. The ALTER is atomic: 0 of its keys were left behind and the client stopped. After the duplicate was removed, the rerun added all 7 keys. The planted row was reverted. |
| 004 forward | 0.75 s (first version) and 0.43 s (consignment version); 39 triggers and the routines created |
| 004 repeat | Clean |
| 004 rollback | 0 triggers, 0 routines left; the 3 fence tables are kept, with their history |
| 004 partial failure: a shared metadata lock held on `db_salesitems` by an open transaction | ERROR 1205 after 3.4 s with 30 of 36 fence triggers created. The rerun after the lock was released completed. No business table was changed. |
| Real consignment rows after 004 under default (legacy) ownership | Still writable by the legacy account |
| 005 forward | 1.6–1.7 s; repeat clean |
| 005 rollback | Removes exactly its 7 keys; repeat clean |

The clone is left with 001, 002 and 005 applied and 004 rolled back.

## Fixes made because of the rehearsal

1. `002_purchase_indexes.sql` now uses `ADD KEY IF NOT EXISTS` throughout, and a rollback script was added (commit `ec044d24`).
2. `004_writer_fence.sql` sets `lock_wait_timeout = 3`. The server default on the clone was 86,400 s. Without the cap, one long POS transaction would have made the script wait, and every POS query on that table would have queued behind it.
3. The 004 CHECK constraints are dropped and re-added idempotently, so the consignment domain could be added to an installed fence.

## Partial-failure behaviour to expect in production

- **002:** each ALTER is atomic; the script stops at the first error. Find duplicates with the query in the script's comment first. Duplicates are production data and must not be fixed without authorization.
- **004:** stops at the first trigger that cannot get its metadata lock within 3 s. Triggers already created stay and enforce the default legacy ownership, which matches today's behaviour. Rerun in a quieter moment, or run the rollback.
- Any partial 004 state still allows every legacy write, because no company is moved off `legacy` until the cutover runbook does it explicitly.

## Not rehearsed

- On a fresh production snapshot, with production grants and binary logging. Trigger and function creation may need `SUPER` or `log_bin_trust_function_creators` there.
- With the legacy PHP application running against the clone during 004.
- 003 grants on a production-like account inventory.
