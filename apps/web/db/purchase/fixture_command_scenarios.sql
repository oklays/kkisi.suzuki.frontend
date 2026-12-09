-- Apply only to synthetic command fixtures after loading fixture_base.sql.
SET @purchase_fixture_original_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = '';
INSERT INTO db_items (id,item_code,custom_barcode,item_name,unit_id,created_date,type,unit_perpack,price,price_pack,
                      purchase_price,purchase_price_pack,sales_price,sales_price_pack,stock,tax_type,tax_id,company_id,status,status_so)
VALUES (3,'FIX-3','FIX-BC3','Synthetic SO Locked Item',1,'2026-12-09','Produk Jadi',5,10,50,10,50,15,75,100,'Exclusive',1,1,1,1),
       (4,'FIX-4','FIX-BC4','Synthetic Stock Cache Drift',1,'2026-12-09','Produk Jadi',5,10,50,10,50,15,75,101,'Exclusive',1,1,1,0),
       (5,'FIX-5','FIX-BC5','Synthetic Negative Stock Item',1,'2026-12-09','Produk Jadi',1,10,10,10,10,15,15,-10,'Exclusive',1,1,1,0),
       (6,'FIX-6','FIX-BC6','Synthetic Reversal Item',1,'2026-12-09','Produk Jadi',1,10,10,10,10,15,15,0,'Exclusive',1,1,1,0);
-- Item 5 reproduces a legacy oversell: its cache and five-source total are both -10.
INSERT INTO db_stockentry (entry_date,item_id,qty,company_id,status,note)
VALUES ('2024-12-31',3,100,1,1,'Stok Awal'), ('2024-12-31',4,100,1,1,'Stok Awal'), ('2025-06-01',5,-10,1,1,'Penyesuaian');
-- Role 3 may change selling prices during receipt (items_edit); role 1 may not.
INSERT INTO db_roles (id,role_name,status) VALUES (3,'Synthetic Price Editor',1);
INSERT INTO db_users (id,username,fullname,role_id,company_id,akses_lokasi,status,created_date,updated_date)
VALUES (3,'purchase_fixture_price_editor','Synthetic Price Editor',3,1,1,1,'2026-12-09','2026-12-09');
INSERT INTO db_permissions (role_id,permissions) VALUES (3,'purchase_view'),(3,'purchase_add'),(3,'purchase_edit'),(3,'items_edit');
SET SESSION sql_mode = @purchase_fixture_original_mode;

-- D-03 baseline fixtures: a synthetic 11% tax. The rate is a test value, not a statement of the applicable VAT rate.
INSERT IGNORE INTO db_tax (id, tax_name, tax, group_bit, subtax_ids, status) VALUES (2, 'Synthetic 11%', 11.00, NULL, 0, 1);
