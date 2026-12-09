# Production cutover runbook

**This runbook has not been executed.** It is not an authorization. Every stage that touches production needs separate written authorization from the owner. Database changes are applied by hand, as reviewed SQL, by the DBA, following the project rule that production database changes are manual-only.

The cutover is staged so that each stage can stop safely, and so that the earlier stages change nothing for the legacy application.

| Stage | Changes | Effect on legacy | Needs |
|---|---|---|---|
| 0 | Nothing (checks only) | None | — |
| 1 | Application release with `PURCHASE_MODULE_ENABLED=true`; writes off | None | Release authorization |
| 2 | `002_purchase_indexes.sql` (and `005` only if the DBA approves it) | None; faster reads | DBA approval, quiet window |
| 3 | `001_purchase_metadata.sql`, `004_writer_fence.sql`, writer account grants | None while every company stays `legacy` | DBA approval, privilege decision |
| 4 | One pilot company: purchase domain to `nextjs`; `PURCHASE_WRITES_ENABLED=1` | Legacy regular purchase writes for that company stop; consignment continues in legacy | Owner and finance approval |
| 5 | Stock domain to `nextjs` for the pilot company | All legacy stock writes for that company stop (POS, returns, opname, item stock edits) | Separate decision P3-04 |

## Stage 0: go / no-go before anything

All must be true. Any "no" stops the cutover.

| # | Criterion | Evidence required | Status on 10 Dec 2026 |
|---|---|---|---|
| G1 | Finance approves `baseline-v1` (D-03) and the reversal rules (D-04), or writes stay without the policy flag | Signed decision | Not met |
| G2 | Finance decides the H-05 historical treatment, or explicitly accepts reporting only | Signed decision | Not met |
| G3 | Owner approves the print layout or accepts the gaps (P3-05) | Decision | Not met |
| G4 | Production role inventory for all purchase permissions reviewed | Read-only query result | Not met |
| G5 | Fence prerequisites on production: trigger and routine privilege, binlog setting, definer is the schema owner, legacy account not registered and not definer | DBA checklist | Not met |
| G6 | Inventory of every writer of the fenced tables, including stored procedures and external jobs (D-08) | DBA report | Not met |
| G7 | Rehearsal of stages 2–4 on a fresh production snapshot with the legacy application running | Rehearsal log | Not met; latest rehearsal used a copy about 33 days old, without legacy PHP |
| G8 | Hardware acceptance: scanner and printers at the store | UAT record | Not met |
| G9 | Store UAT on a production-like copy | UAT record | Not met |
| G10 | Backups: a fresh logical backup of the purchase, supplier, item and stock-source tables, restore-tested | Backup log | Not done |
| G11 | Rollback owner on call for the window | Named person | Not assigned |

## Stage 1: read-only release

1. Deploy the application with `PURCHASE_MODULE_ENABLED=true`. Leave `PURCHASE_WRITES_ENABLED` unset, `PURCHASE_STAGING_WRITES=0` and `PURCHASE_METADATA_READS=0`.
2. Check: Pembelian appears only for roles with purchase permissions; the list, detail, report, export and PDFs load; `POST /api/purchase/commands` answers `WRITE_NOT_CONFIGURED`.
3. Watch application errors for 1 business day.
4. **Go to stage 2** when there are no errors and the store confirms the history matches legacy for a sample of documents.

## Stage 2: indexes

1. Capture `SHOW INDEX` for the five tables 002 changes (the before-inventory the 002 rollback needs). Check for duplicate or blank codes, read-only: `SELECT company_id, purchase_code, COUNT(*) FROM db_purchase GROUP BY company_id, purchase_code HAVING COUNT(*) > 1 OR purchase_code IS NULL OR purchase_code = ''`. If it returns rows, **stop**: these are production data and need a separate decision.
2. In a quiet window, apply `002_purchase_indexes.sql`. Expect under a second at today's volume.
3. Verify the 7 keys exist (`information_schema.statistics`).
4. Apply `005_stock_source_indexes.sql` only with DBA approval after checking memory and POS insert load. It is not needed for read-only use.

## Stage 3: metadata and fence, all companies stay legacy

1. Apply `001_purchase_metadata.sql`.
2. Apply `004_writer_fence.sql` as the schema owner in a quiet window. It gives up after 3 s on a busy table. If so, rerun later; the script is repeatable.
3. Verify: 39 triggers (36 `nx_fence_*`, 3 `nx_account_*`), 5 routines, 3 fence tables; no rows in `nx_writer_fence` (everyone legacy).
4. Create the purchase writer account from `003_purchase_staging_grants.sql.tpl` adapted for production, and register it in `nx_writer_account` for domain `purchase` with the operator account. Never register the legacy account.
5. Check the legacy application still creates, receives, pays and returns a purchase and a consignment purchase (store test with a synthetic supplier, then reversed through legacy).
6. **Go to stage 4** only after 1 business day without fence errors in the legacy logs.

## Stage 4: pilot company, regular purchases to Next.js

1. Announce the window. Ask the store to finish open purchase edits in legacy.
2. Operator: move the pilot company's `purchase` domain `legacy → frozen`. This waits for in-flight legacy writes.
3. Verify for the pilot company: five-source check over all its items reports no drift; supplier balances recorded for later comparison.
4. Operator: move `frozen → nextjs`. Leave `consignment` and `stock` as `legacy`.
5. Enable `PURCHASE_WRITES_ENABLED=1`, `ALLOW_PRODUCTION_DB_WRITE=true`, `PURCHASE_WRITE_DATABASE=<legacy database name>`, `DATABASE_URL_PURCHASE_WRITE` and, if approved, `PURCHASE_FINANCIAL_POLICY=baseline-v1`. Restart.
6. Smoke test with the store: create Ordered, receive, pay part, return one unit. Check stock with the five-source query and the supplier payable by hand.
7. Confirm legacy regular-purchase saves for the pilot company now fail with `NX_WRITER_FENCED purchase`, and consignment saves still work.

**No-go during stage 4** (roll back with the [ROLLBACK_RUNBOOK.md](ROLLBACK_RUNBOOK.md)):

- any stock drift after a Next.js write;
- a supplier payable that differs from the hand calculation;
- fence errors in legacy flows other than regular purchases;
- POS latency complaints during the window.

## Stage 5: stock domain (not planned)

Moving `stock` to `nextjs` stops every legacy stock writer for the company. It needs every POS, return, opname and item-edit flow for that company to run in Next.js first. It is a separate decision (P3-04) and not part of this release.

## After cutover

- Daily for the first week: the five-source check for the pilot company, `nx_writer_fence_log` review, command errors by code.
- Weekly: H-05 query to confirm no new double-netted returns for the pilot company.
