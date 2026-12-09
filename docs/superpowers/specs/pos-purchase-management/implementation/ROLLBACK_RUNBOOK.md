# Rollback runbook

**Not executed in production.** The database rollback scripts were rehearsed on the local clone (see [MIGRATION_REHEARSAL_REPORT.md](MIGRATION_REHEARSAL_REPORT.md)). Each production step needs the same authorization as the forward step.

Roll back in reverse stage order, and only as far as needed. Documents written by Next.js stay valid legacy rows after rollback: they use the legacy tables and columns, and legacy can read, pay and return them.

## Decision: which level

| Symptom | Roll back to |
|---|---|
| A Next.js write produced wrong stock or a wrong payable | Stage 3 (fence back to legacy for the company) |
| Fence triggers interfere with legacy flows that should be allowed | Stage 2 (remove the fence) |
| Index migration slows POS inserts | Stage 1 (remove 005, then 002 if needed) |
| The module itself shows wrong data | Stage 0 (module flag off) |

## Stage 4 → 3: give regular purchases back to legacy (pilot company)

1. Set `PURCHASE_WRITES_ENABLED` unset (or `0`) and restart. Next.js commands now answer `WRITE_NOT_CONFIGURED`.
2. Operator: move the company's `purchase` domain `nextjs → frozen`. This waits for any in-flight Next.js write.
3. Operator: move `frozen → legacy`. Legacy regular purchase saves work again.
4. Run the five-source check for the company's items and record the result. If there is drift, do not correct it automatically: record it and escalate; corrections need separate authorization.
5. Record every Next.js document number written during the pilot (`nx_purchase_document`) for finance.

Expected time: minutes. No data is removed.

## Stage 3 → 2: remove the fence

1. Make sure every company is `legacy` (or no rows exist) in `nx_writer_fence`.
2. Apply `004_writer_fence_rollback.sql` as the schema owner in a quiet window. It drops the 39 triggers and 5 routines and keeps the three fence tables with their history.
3. Verify: 0 `nx_%` triggers and 0 `nx_%` routines in the schema.
4. The `nx_purchase_*` metadata tables from 001 can stay. They are additive and nothing in legacy reads them. Drop them only if the owner asks, after exporting them for audit.

## Stage 2 → 1: remove indexes

1. `005_stock_source_indexes_rollback.sql` removes exactly the 7 `idx_nx_*` keys.
2. `002_purchase_indexes_rollback.sql` removes the 002 keys. Read its warning first: if `idx_purchase_company_date` existed before 002, do not drop it. Dropping `uq_purchase_company_code` removes the duplicate-code protection Next.js relies on, so do it only after Next.js writes are off.

## Stage 1 → 0: hide the module

Set `PURCHASE_MODULE_ENABLED=false` (or remove it) and restart. The menu disappears and every purchase page and API answers 404. No data changes.

## Partial-failure recovery

| Situation | Action |
|---|---|
| 004 stopped with ERROR 1205 partway | Either rerun 004 when the table is quiet, or run the 004 rollback. Partial triggers only enforce the default legacy ownership. |
| 002 stopped with ERROR 1062 | Nothing was added for that table. Do not delete duplicates without authorization. |
| A fence transition hangs | A long transaction on the company holds the shared lock. Find it in `information_schema.innodb_trx`; wait or ask its owner to finish. Do not kill legacy sessions without the store's agreement. |
| Application rollback to the previous release | The previous release does not know the module; the module's tables stay unused. |

## Never during rollback

- Delete or rewrite purchase, return or payment rows written by Next.js.
- Correct historical rows (H-05 or other anomalies).
- Move ownership straight from `nextjs` to `legacy`; the fence refuses it, and it must not be bypassed.
