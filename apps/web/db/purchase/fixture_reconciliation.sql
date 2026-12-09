-- Extend only a fresh fixture_base schema. IDs and values are synthetic.
SET @purchase_fixture_original_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = '';
INSERT INTO db_purchase (id, purchase_code, purchase_date, purchase_status, supplier_id, subtotal, grand_total, paid_amount,
  return_bit, company_id, created_date, status)
VALUES (60001, 'FIX-HIST', '2025-01-01', 'Received', 1, 101, -3, 0,'1', 1, '2025-01-01', 1),
       (60002, 'FIX-BEFORE', '2024-12-31', 'Received', 1, 100, 100, 0,'0', 1, '2024-12-31', 1),
       (60003, 'FIX-PENDING', '2025-01-01', 'Pending', 1, 20, 20, 0,'0', 1, '2025-01-01', 1),
       (60004, 'FIX-EMPTY', '2025-01-03', 'Received', 1, 40, 40, 0,'0', 1, '2025-01-03', 1);
INSERT INTO db_purchaseitems (id, purchase_id, purchase_status, item_id, purchase_qty, price_per_unit, total_cost,
  unit_perpack, purchase_price, company_id, status)
VALUES (61001, 60001, 'Ordered', 1, 10, 10, 100, 5, 10, 1, 0),
       (61002, 60001, 'Received', 999, 0, 10, NULL, 0, NULL, 1, 1),
       (61003, 60002, 'Received', 1, 500, 10, 100, 5, 10, 1, 1),
       (61004, 60003, 'Pending', 1, 200, 10, 20, 5, 10, 1, 1),
       (61005, 999999, 'Received', 1, 1, 10, NULL, 5, NULL, 1, 1);
INSERT INTO db_purchasepayments (id, purchase_id, payment_date, payment, created_date, company_id, status)
VALUES (62001, 60001, '2025-01-02', 5, '2025-01-02', 1, 1);
INSERT INTO db_purchasereturn (id, purchase_id, return_code, return_date, return_status, supplier_id, subtotal, grand_total,
  created_date, company_id, paid_amount)
VALUES (63001, 60001, 'FIX-RET', '2025-01-04', 'Pending', 1, 104, 104, '2025-01-04', 1, 0),
       (63002, 60002, 'FIX-RET-OLD', '2024-12-31', 'Received', 1, 1, 1, '2024-12-31', 1, 0);
INSERT INTO db_purchaseitemsreturn (id, return_id, purchase_id, return_date, item_id, return_qty, status, company_id)
VALUES (64001, 63001, 60001, '2024-12-31', 1, 11, 0, 1),
       (64002, 63002, 60002, '2025-01-01', 1, 100, 1, 1),
       (64003, 999999, 60001, '2025-01-01', 1, 100, 1, 1);
INSERT INTO db_sales (id, sales_date, sales_status, created_date, company_id, status)
VALUES (65001, '2025-01-01', 'Final', '2025-01-01', 1, 1),
       (65002, '2024-12-31', 'Final', '2024-12-31', 1, 1),
       (65003, '2025-01-01', 'Draft', '2025-01-01', 1, 1);
INSERT INTO db_salesitems (id, sales_id, item_id, sales_qty, company_id, status)
VALUES (66001, 65001, 1, 8, 1, 0), (66002, 65002, 1, 500, 1, 1), (66003, 65003, 1, 500, 1, 1);
INSERT INTO db_salesreturn (id, return_date, return_status, created_date, company_id, status)
VALUES (67001, '2025-01-01', 'Pending', '2025-01-01', 1, 0), (67002, '2024-12-31', 'Final', '2024-12-31', 1, 1);
INSERT INTO db_salesitemsreturn (id, return_id, return_date, return_qty, item_id, company_id, status)
VALUES (68001, 67001, '2024-12-31', 3, 1, 1, 0), (68002, 67002, '2025-01-01', 500, 1, 1, 1);
INSERT INTO db_stockentry (entry_date, item_id, qty, company_id, status, note)
VALUES ('2025-01-01', 1, -2, 1, 1, 'Penyesuaian'), ('2025-01-01', 1, 300, 1, 0, 'Stok Awal');
UPDATE db_items SET purchase_price = 9 WHERE id = 1;
UPDATE products SET current_stock = NULL WHERE id = 1;
SET SESSION sql_mode = @purchase_fixture_original_mode;
