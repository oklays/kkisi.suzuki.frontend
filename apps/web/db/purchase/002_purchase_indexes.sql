-- Review existing definitions and duplicate/blank codes before execution.
-- The company/date key may already exist with the primary key appended by InnoDB.
-- Record index ownership from a before/after inventory for any inverse (002_purchase_indexes_rollback.sql).
-- Repeatable: every key uses IF NOT EXISTS, so a rerun after a partial failure only adds what is missing.
SET SESSION lock_wait_timeout = 3;

ALTER TABLE db_purchase
  ADD UNIQUE KEY IF NOT EXISTS uq_purchase_company_code (company_id, purchase_code),
  ADD KEY IF NOT EXISTS idx_purchase_company_date (company_id, purchase_date, id),
  ADD KEY IF NOT EXISTS idx_purchase_supplier_status (company_id, supplier_id, purchase_status, id),
  ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitems ADD KEY IF NOT EXISTS idx_purchase_items_doc (purchase_id, item_id, id),
  ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchasepayments ADD KEY IF NOT EXISTS idx_purchase_payments_doc (purchase_id, id),
  ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchasereturn ADD KEY IF NOT EXISTS idx_purchase_returns_doc (purchase_id, id),
  ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitemsreturn ADD KEY IF NOT EXISTS idx_purchase_return_item (purchase_id, item_id),
  ALGORITHM=INPLACE, LOCK=NONE;
