-- WS-12 cross-module fixture: synthetic data for kkisi_purchase_staging only, applied after fixture_command_scenarios.sql.
-- Dedicated items keep opname locks and closed periods away from the items other purchase suites use.
SET @purchase_fixture_original_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = '';
-- Structure only (SHOW CREATE TABLE of the local staging copy, no rows): the sales return and product writers read these.
CREATE TABLE IF NOT EXISTS `db_salespaymentsreturn` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `return_id` int(11) NOT NULL,
  `sales_id` int(11) NOT NULL,
  `payment_date` datetime NOT NULL,
  `payment_type` varchar(50) NOT NULL,
  `payment` double(18,2) NOT NULL,
  `payment_note` text NOT NULL,
  `created_date` date NOT NULL,
  `created_time` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  `created_by` varchar(100) NOT NULL,
  `system_ip` varchar(50) NOT NULL,
  `system_name` varchar(100) NOT NULL,
  `status` int(11) NOT NULL,
  `company_id` int(11) NOT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci ROW_FORMAT=COMPACT;
CREATE TABLE IF NOT EXISTS `db_category` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `category_code` varchar(50) NOT NULL,
  `category_name` varchar(100) NOT NULL,
  `description` text NOT NULL,
  `status` int(11) NOT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci ROW_FORMAT=COMPACT;
CREATE TABLE IF NOT EXISTS `db_brands` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `brand_name` varchar(100) NOT NULL,
  `brand_code` varchar(50) NOT NULL,
  `description` text NOT NULL,
  `status` int(11) NOT NULL,
  PRIMARY KEY (`id`) USING BTREE
) ENGINE=InnoDB DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci ROW_FORMAT=COMPACT;
INSERT IGNORE INTO db_items (id,item_code,custom_barcode,item_name,unit_id,created_date,type,unit_perpack,price,price_pack,
                      purchase_price,purchase_price_pack,sales_price,sales_price_pack,stock,tax_type,tax_id,company_id,status,status_so)
VALUES (11,'FIX-11','FIX-BC11','Synthetic Return Race Item',1,'2026-12-09','Produk Jadi',1,1000,1000,1000,1000,1500,1500,0,'Inclusive',1,1,1,0),
       (12,'FIX-12','FIX-BC12','Synthetic Opname Race Item',1,'2026-12-09','Produk Jadi',1,1000,1000,1000,1000,1500,1500,0,'Inclusive',1,1,1,0),
       (13,'FIX-13','FIX-BC13','Synthetic Adjustment Race Item',1,'2026-12-09','Produk Jadi',1,1000,1000,1000,1000,1500,1500,0,'Inclusive',1,1,1,0),
       (14,'FIX-14','FIX-BC14','Synthetic Legacy Recompute Item',1,'2026-12-09','Produk Jadi',1,1000,1000,1000,1000,1500,1500,0,'Inclusive',1,1,1,0);
-- Opening balances go through the ledger so every item starts with cache = five counted sources.
INSERT INTO db_stockentry (entry_date,item_id,qty,company_id,status,note)
SELECT '2024-12-31', i.id, 500, 1, 1, 'Stok Awal' FROM db_items i
WHERE i.id IN (11,12,13,14) AND NOT EXISTS (SELECT 1 FROM db_stockentry e WHERE e.item_id=i.id);
UPDATE db_items i SET stock=(SELECT COALESCE(SUM(e.qty),0) FROM db_stockentry e WHERE e.item_id=i.id AND e.status=1)
WHERE i.id IN (11,12,13,14) AND i.stock=0;
-- The fixture operator also counts stock and takes sales returns; product adjustments use the existing role 3 editor, because
-- purchase-db.test.mjs relies on role 1 lacking items_edit. The sales return writer needs a code prefix.
INSERT INTO db_permissions (role_id,permissions)
SELECT 1, p.permission FROM (SELECT 'sales_return_add' AS permission UNION ALL SELECT 'inventory_so') p
WHERE NOT EXISTS (SELECT 1 FROM db_permissions x WHERE x.role_id=1 AND x.permissions=p.permission);
UPDATE db_company SET sales_return_init='RJFX' WHERE id=1 AND COALESCE(sales_return_init,'')='';
SET SESSION sql_mode = @purchase_fixture_original_mode;
