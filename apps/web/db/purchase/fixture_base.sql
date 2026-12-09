-- Apply after audited SHOW CREATE definitions, inside a fresh synthetic schema.
CREATE TABLE db_paymenttypes (
  id int(11) NOT NULL AUTO_INCREMENT,
  payment_type varchar(100) NOT NULL,
  status int(11) NOT NULL,
  PRIMARY KEY (id) USING BTREE
) ENGINE=InnoDB AUTO_INCREMENT=6 DEFAULT CHARSET=latin1 COLLATE=latin1_swedish_ci ROW_FORMAT=COMPACT;

SET @purchase_fixture_original_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = '';
INSERT INTO db_company (id, company_name, status, purchase_init, purchase_return_init)
VALUES (1, 'Synthetic Branch 1', 1, 'POFIX-', 'PRFIX-'), (2, 'Synthetic Branch 2', 1, 'POFIX2-', 'PRFIX2-');
INSERT INTO db_roles (id, role_name, status) VALUES (1, 'Synthetic Purchase Operator', 1);
INSERT INTO db_users (id, username, fullname, role_id, company_id, akses_lokasi, status, created_date, updated_date)
VALUES (1, 'purchase_fixture_operator', 'Synthetic Operator', 1, 1, 1, 1, '2026-12-09', '2026-12-09');
INSERT INTO db_permissions (role_id, permissions)
VALUES (1, 'purchase_view'), (1, 'purchase_add'), (1, 'purchase_edit'), (1, 'purchase_delete'),
       (1, 'purchase_payment_view'), (1, 'purchase_payment_add'), (1, 'purchase_payment_delete'),
       (1, 'purchase_return_view'), (1, 'purchase_return_add'), (1, 'purchase_return_edit'),
       (1, 'purchase_return_payment_add'), (1, 'purchase_return_payment_delete');
INSERT INTO db_suppliers (id, supplier_name, supplier_code, created_date, status, company_id)
VALUES (1, 'Synthetic Supplier 1', 'SUP-FIX1', '2026-12-09', 1, 1), (2, 'Synthetic Supplier 2', 'SUP-FIX2', '2026-12-09', 1, 2);
INSERT INTO db_units (id, unit_name, status) VALUES (1, 'Pcs', 1);
INSERT INTO db_tax (id, tax_name, tax, status) VALUES (1, 'No tax', 0, 1);
INSERT INTO db_paymenttypes (id, payment_type, status)
VALUES (1,'Cash',1), (2,'Transfer',1), (4,'Kredit',1), (5,'Kasbon',1);
INSERT INTO db_items (id, item_code, custom_barcode, item_name, unit_id, created_date, type, unit_perpack, price, price_pack,
    purchase_price, purchase_price_pack, sales_price, sales_price_pack, stock, tax_type, tax_id, company_id, status)
VALUES (1, 'FIX-1', 'FIX-BC1', 'Synthetic Physical Item', 1, '2026-12-09', 'Produk Jadi', 5, 10, 50, 10, 50, 15, 75, 100, 'Exclusive', 1, 1, 1),
       (2, 'FIX-2', 'FIX-BC1', 'Synthetic Other Branch Item', 1, '2026-12-09', 'Produk Jadi', 5, 20, 100, 20, 100, 30, 150, 100, 'Exclusive', 1, 2, 1);
INSERT INTO db_stockentry (entry_date, item_id, qty, company_id, status, note)
VALUES ('2024-12-31 00:00:00', 1, 100, 1, 1, 'Stok Awal'), ('2024-12-31 00:00:00', 2, 100, 2, 1, 'Stok Awal');
INSERT INTO products (id, code, user_id, name, product_type, unit_price, purchase_price, current_stock, ppob, unit_perpack)
VALUES (1, 'FIX-BC1', 1, 'Synthetic Physical Item', 'physical', 15, 10, 100, 0, 5),
       (2, 'FIX-BC1', 2, 'Synthetic Other Branch Item', 'physical', 30, 20, 100, 0, 5);
SET SESSION sql_mode = @purchase_fixture_original_mode;
