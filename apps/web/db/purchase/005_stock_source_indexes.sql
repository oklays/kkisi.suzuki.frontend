-- REVIEW-ONLY candidate (WS-14). Nothing in this repository executes it against staging or production.
-- Why: production has PRIMARY keys only on the stock-source tables (2026-10-30 refresh, GENESIS_DEV_DEPLOYMENT.md). Every
-- purchase receipt, return and cancellation re-derives stock from five sources keyed by item_id while it holds the
-- db_company row lock that POS checkout also takes. Without these keys that check scans all of db_salesitems.
-- Measured on a clone of the staging copy (PERFORMANCE_BENCHMARK.md, states S1 -> S2). Adds secondary indexes only.
-- Before running: SHOW INDEX on each table, keep any equivalent existing index, run outside shop hours after a backup,
-- and stop if metadata-lock waits exceed lock_wait_timeout. Idempotent: IF NOT EXISTS on every key.
-- The quantity column is part of each stock-source key so the check reads the index only: a non-covering (item_id, doc_id)
-- key made a 50-busy-item receipt slower than the full scan it replaced (PERFORMANCE_BENCHMARK.md, S2 vs S2c).
SET SESSION lock_wait_timeout = 3;

ALTER TABLE db_salesitems ADD KEY IF NOT EXISTS idx_nx_salesitems_item (item_id, sales_id, sales_qty), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitems ADD KEY IF NOT EXISTS idx_nx_purchaseitems_item (item_id, purchase_id, purchase_qty), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_stockentry ADD KEY IF NOT EXISTS idx_nx_stockentry_item (item_id, status, qty), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_salesitemsreturn ADD KEY IF NOT EXISTS idx_nx_salesitemsreturn_item (item_id, return_id, return_qty), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitemsreturn ADD KEY IF NOT EXISTS idx_nx_purchaseitemsreturn_item (item_id, return_id, return_qty), ALGORITHM=INPLACE, LOCK=NONE;
-- Barcode projection: products are looked up per company by code. The owners count compares a converted latin1 barcode,
-- so db_items(company_id) is the best key available without changing the collation semantics of that check.
ALTER TABLE products ADD KEY IF NOT EXISTS idx_nx_products_owner_code (user_id, code), ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_items ADD KEY IF NOT EXISTS idx_nx_items_company (company_id, status), ALGORITHM=INPLACE, LOCK=NONE;
