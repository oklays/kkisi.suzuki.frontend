-- WS-12 fixture accounts for the other Next.js stock writers, on the disposable kkisi_purchase_staging container only.
-- Grants copy each module's own setup (scripts/setup-return-write.mjs, scripts/setup-product-write.mjs) and the documented
-- production inventory writer (SELECT, INSERT, UPDATE, DELETE on the schema). Never apply to staging or production.
CREATE USER IF NOT EXISTS 'purchase_fixture_return'@'%' IDENTIFIED BY '__RETURN_PW__';
CREATE USER IF NOT EXISTS 'purchase_fixture_inv'@'%' IDENTIFIED BY '__INVENTORY_PW__';
CREATE USER IF NOT EXISTS 'purchase_fixture_product'@'%' IDENTIFIED BY '__PRODUCT_PW__';
ALTER USER 'purchase_fixture_return'@'%' IDENTIFIED BY '__RETURN_PW__';
ALTER USER 'purchase_fixture_inv'@'%' IDENTIFIED BY '__INVENTORY_PW__';
ALTER USER 'purchase_fixture_product'@'%' IDENTIFIED BY '__PRODUCT_PW__';

GRANT SELECT ON kkisi_purchase_staging.db_company TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_users TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_roles TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_permissions TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_kasir TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_buka_kasir TO 'purchase_fixture_return'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_salesitems TO 'purchase_fixture_return'@'%';
GRANT SELECT, UPDATE (return_bit) ON kkisi_purchase_staging.db_sales TO 'purchase_fixture_return'@'%';
GRANT SELECT, UPDATE (stock) ON kkisi_purchase_staging.db_items TO 'purchase_fixture_return'@'%';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_salesreturn TO 'purchase_fixture_return'@'%';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_salesitemsreturn TO 'purchase_fixture_return'@'%';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_salespaymentsreturn TO 'purchase_fixture_return'@'%';

GRANT SELECT, INSERT, UPDATE, DELETE ON kkisi_purchase_staging.* TO 'purchase_fixture_inv'@'%';

GRANT SELECT ON kkisi_purchase_staging.db_items TO 'purchase_fixture_product'@'%';
GRANT UPDATE (item_code,sku,item_name,custom_barcode,custom_barcode_pack,description,category_id,brand_id,unit_id,unit_perpack,sales_price,purchase_price,discount,alert_qty,status,created_by,created_date,created_time,stock)
  ON kkisi_purchase_staging.db_items TO 'purchase_fixture_product'@'%';
GRANT SELECT, INSERT ON kkisi_purchase_staging.db_stockentry TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_company TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_users TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_roles TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_permissions TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_category TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_brands TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_units TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_tax TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_inventory_so TO 'purchase_fixture_product'@'%';
GRANT SELECT ON kkisi_purchase_staging.db_inventory_so_dtl TO 'purchase_fixture_product'@'%';

-- Registered as stock writers, as a cutover would do; the purchase domain stays with purchase_writer.
INSERT IGNORE INTO kkisi_purchase_staging.nx_writer_account (account, domain)
VALUES ('purchase_fixture_return','stock'), ('purchase_fixture_inv','stock'), ('purchase_fixture_product','stock');
