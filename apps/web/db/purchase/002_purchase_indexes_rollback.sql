-- Inverse of 002_purchase_indexes.sql for a rehearsal or a reviewed rollback. Drops only the keys 002 names.
-- 002 says idx_purchase_company_date may already have existed before the migration: compare with the before-inventory
-- (SHOW INDEX captured before 002 ran) and delete that line from this file if the key predates the migration.
-- uq_purchase_company_code also guards against duplicate document codes; dropping it reopens that risk.
SET SESSION lock_wait_timeout = 3;
ALTER TABLE db_purchase DROP INDEX IF EXISTS uq_purchase_company_code, DROP INDEX IF EXISTS idx_purchase_company_date,
  DROP INDEX IF EXISTS idx_purchase_supplier_status, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitems DROP INDEX IF EXISTS idx_purchase_items_doc, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchasepayments DROP INDEX IF EXISTS idx_purchase_payments_doc, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchasereturn DROP INDEX IF EXISTS idx_purchase_returns_doc, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitemsreturn DROP INDEX IF EXISTS idx_purchase_return_item, ALGORITHM=INPLACE, LOCK=NONE;
