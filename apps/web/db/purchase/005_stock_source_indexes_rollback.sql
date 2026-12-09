-- Inverse of 005_stock_source_indexes.sql. Drops only the keys that migration named; IF EXISTS keeps it repeatable.
SET SESSION lock_wait_timeout = 3;
ALTER TABLE db_salesitems DROP INDEX IF EXISTS idx_nx_salesitems_item, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitems DROP INDEX IF EXISTS idx_nx_purchaseitems_item, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_stockentry DROP INDEX IF EXISTS idx_nx_stockentry_item, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_salesitemsreturn DROP INDEX IF EXISTS idx_nx_salesitemsreturn_item, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_purchaseitemsreturn DROP INDEX IF EXISTS idx_nx_purchaseitemsreturn_item, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE products DROP INDEX IF EXISTS idx_nx_products_owner_code, ALGORITHM=INPLACE, LOCK=NONE;
ALTER TABLE db_items DROP INDEX IF EXISTS idx_nx_items_company, ALGORITHM=INPLACE, LOCK=NONE;
