-- Removes D-01 enforcement objects. This does not hand writes back to the legacy application by itself:
-- run it only after the cutover rollback runbook has frozen the purchase domain and verified reconciliation.
-- The fence, account and log tables are kept as audit evidence. Drop them separately after review.
-- Each trigger change needs an exclusive metadata lock on its table. Fail fast instead of queueing every POS query
-- behind a long open transaction; the script is repeatable, so rerun it once the table is quiet.
SET SESSION lock_wait_timeout = 3;
DROP TRIGGER IF EXISTS nx_fence_purchase_bi;
DROP TRIGGER IF EXISTS nx_fence_purchase_bu;
DROP TRIGGER IF EXISTS nx_fence_purchase_bd;
DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bi;
DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bu;
DROP TRIGGER IF EXISTS nx_fence_purchaseitems_bd;
DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bi;
DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bu;
DROP TRIGGER IF EXISTS nx_fence_purchasepayments_bd;
DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bi;
DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bu;
DROP TRIGGER IF EXISTS nx_fence_purchasereturn_bd;
DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bi;
DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bu;
DROP TRIGGER IF EXISTS nx_fence_purchaseitemsreturn_bd;
DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bi;
DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bu;
DROP TRIGGER IF EXISTS nx_fence_purchasepaymentsreturn_bd;
DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bi;
DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bu;
DROP TRIGGER IF EXISTS nx_fence_supplier_payments_bd;
DROP TRIGGER IF EXISTS nx_fence_items_bu;
DROP TRIGGER IF EXISTS nx_fence_stockentry_bi;
DROP TRIGGER IF EXISTS nx_fence_stockentry_bu;
DROP TRIGGER IF EXISTS nx_fence_stockentry_bd;
DROP TRIGGER IF EXISTS nx_fence_salesitems_bi;
DROP TRIGGER IF EXISTS nx_fence_salesitems_bu;
DROP TRIGGER IF EXISTS nx_fence_salesitems_bd;
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bi;
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bu;
DROP TRIGGER IF EXISTS nx_fence_salesitemsreturn_bd;
DROP TRIGGER IF EXISTS nx_fence_bi;
DROP TRIGGER IF EXISTS nx_fence_bu;
DROP TRIGGER IF EXISTS nx_fence_bd;
DROP TRIGGER IF EXISTS nx_fence_ai;
DROP TRIGGER IF EXISTS nx_fence_au;
DROP TRIGGER IF EXISTS nx_account_bi;
DROP TRIGGER IF EXISTS nx_account_bu;
DROP TRIGGER IF EXISTS nx_account_bd;
DROP PROCEDURE IF EXISTS nx_fence_assert;
DROP PROCEDURE IF EXISTS nx_fence_assert_projection;
DROP FUNCTION IF EXISTS nx_purchase_domain;
DROP FUNCTION IF EXISTS nx_writer_permitted;
DROP FUNCTION IF EXISTS nx_fence_admin;
